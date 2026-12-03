"""Explain changes between saved publications without revaluing a run's OCP."""

from __future__ import annotations

import json
import math
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from itertools import pairwise
from typing import Any

from psycopg.rows import tuple_row

from .. import store
from ..rules import ocp as O
from .ocp_history import history
from .ocp_line import ocp_line

MAX_DAYS = 92
ITEM_LIMIT = 50
ITEMS_ABSENT = "Поштучный состав сохраняется с прогонов после подключения таблицы вкладов."
DERIVED_ABSENT = "Сохранённые строки из позиций не покрывают всю опубликованную сумму."
DERIVED_ABSENCE_REASON = "derived_items_absent"

Row = dict[str, Any]
Positions = dict[tuple[int, str], Row]
Trades = dict[tuple[str, str], list[Row]]

# Keep the original by_book order: run_ocp_item.line_no is its zero-based index.
BLOCKS_SQL = """
    SELECT run_id, data->'inputs'->'base_days' AS bases, published,
           CASE WHEN has_derived THEN data->'lines' END AS derived
    FROM run_reference
    CROSS JOIN LATERAL (
        SELECT jsonb_agg(x - ARRAY['contributions', 'spot_future', 'derivative_share', 'derivative_types',
                                   'fx_future_nominals'] ORDER BY n) AS published,
               bool_or(x->>'source' IN ('derived', 'derived_stale_report')) AS has_derived
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(data->'published'->'by_book') = 'array'
                                   THEN data->'published'->'by_book' ELSE '[]' END)
             WITH ORDINALITY AS b(x, n)
    ) AS lines
    WHERE kind = 'ocp' AND run_id = ANY(%s)
"""
POSITIONS_SQL = """
    SELECT run_id, position_id, book_id, secid, quantity, fact->'name' AS name, fact->'isin' AS isin, fact->'ccy' AS ccy,
           fact->'price' AS price, fact->'mv' AS mv, fact->'maturity' AS maturity, fact->'instr_type' AS instr_type,
           jsonb_build_object('core', fact->'extra'->'core', 'reported', fact->'extra'->'reported') AS extra
    FROM run_position WHERE run_id = ANY(%s) AND position_id = ANY(%s)
"""
ITEMS_SQL = """
    SELECT run_id, line_no, part, item FROM run_ocp_item
    WHERE run_id = ANY(%s) ORDER BY run_id, line_no, part, seq
"""


def period(anchor: Row, start: date | None, end: date | None) -> tuple[date, date]:
    end = end or anchor["business_date"]
    if end > anchor["business_date"] or start is not None and start >= end:
        raise ValueError("Expected from < to <= selected run date")
    if start is not None and (end - start).days >= MAX_DAYS:
        raise ValueError(f"Period must not exceed {MAX_DAYS} calendar days inclusive")
    return end - timedelta(days=min(MAX_DAYS - 1, (end - date.min).days)), end


def _sum(*values: float) -> float:
    return math.fsum(values)


def _close(a: float, b: float, scale: float) -> bool:
    # Saved terms and amounts are independent IEEE 754 sums.
    return abs(a - b) <= 8 * math.ulp(scale)


def _line_key(row: Row, index: int = 0) -> str:
    fields = [row.get("entity"), row.get("book_id"), row["ccy"]]
    return json.dumps([*fields, index] if index else fields, ensure_ascii=False, separators=(",", ":"))


def _index(rows: list[Row], fields: tuple[str, ...]) -> dict[tuple, Row]:
    grouped: dict[tuple, list[Row]] = defaultdict(list)
    for row in rows:
        grouped[tuple(row.get(k) for k in fields)].append(row)
    return {k: {**v[-1], "amount": math.fsum(r["amount"] for r in v)} for k, v in grouped.items()}


def _position_kind(position: Row, component: str | None) -> str | None:
    if component not in O.DERIVATIVE_COMPONENTS:
        return None
    if position.get("instr_type") == "BOND":
        return None
    kind = O.derivative_kind(position, (), component=component) if position else None
    return kind or {"ndf": "ndf", "options": "fx_option", "futures": "fx_future"}.get(component)


@dataclass
class SavedLine:
    row: Row
    items: dict[str, list[Row]] = field(default_factory=dict)
    absent: str | None = None

    @property
    def amount(self) -> float:
        return self.row.get("amount", 0.0)

    @property
    def parts(self) -> Row:
        return self.row.get("parts") or {}

    @property
    def source(self) -> str | None:
        source = self.row.get("source")
        return O.DERIVED if source == O.DERIVED_STALE else source

    @property
    def excluded(self) -> list[Row]:
        return self.row.get("excluded") or []


@dataclass
class Day:
    info: Row
    lines: dict[str, SavedLine]
    bases: Row = field(default_factory=dict)

    @property
    def date(self) -> date:
        return self.info["date"]

    @property
    def run(self) -> int:
        return self.info["runId"]


@dataclass
class Change:
    factors: dict[str, list[float]] = field(default_factory=lambda: defaultdict(list))
    items: dict[str, list[Row]] = field(default_factory=lambda: defaultdict(list))
    kinds: dict[str, dict[str, list[float]]] = field(default_factory=lambda: defaultdict(lambda: defaultdict(list)))

    def add(self, factor: str, amount: float, item: Row | None = None, kind: str | None = None) -> None:
        if amount or item is not None:
            self.factors[factor].append(amount)
        if item is not None:
            self.items[factor].append({**item, "amount": amount})
        if kind:
            self.kinds[kind][factor].append(amount)

    def totals(self) -> dict[str, float]:
        return {key: math.fsum(v) for key, v in self.factors.items()}

    def derivatives(self) -> Row:
        return {k: {f: math.fsum(v) for f, v in fs.items()} for k, fs in self.kinds.items()}

    def merge(self, other: Change, dates: Row) -> None:
        for key, values in other.factors.items():
            self.factors[key].extend(values)
        for key, items in other.items.items():
            self.items[key].extend(item | dates for item in items)
        for kind, factors in other.kinds.items():
            for key, values in factors.items():
                self.kinds[kind][key].extend(values)


def _load_days(con, infos: list[Row]) -> tuple[list[Day], Positions, date | None]:
    ids = [d["runId"] for d in infos]
    blocks = {r["run_id"]: r for r in con.execute(BLOCKS_SQL, (ids,)).fetchall()}
    full: dict[tuple[int, int], dict[str, list[Row]]] = defaultdict(lambda: defaultdict(list))
    for r in con.execute(ITEMS_SQL, (ids,)).fetchall():
        full[r["run_id"], r["line_no"]][r["part"]].append(r["item"])

    base_ids, pids = set(ids), set()
    for block in blocks.values():
        base_ids.update(b["run_id"] for b in (block["bases"] or {}).values() if b.get("run_id") is not None)
        derived_keys = {(book, row["ccy"]) for row in block["published"] or []
                        if row["source"] in (O.DERIVED, O.DERIVED_STALE)
                        for book in _books_of(row)}
        pids.update(x["position_id"] for x in block["derived"] or []
                    if x.get("position_id") and (x["book_id"], x["ccy"]) in derived_keys)
    for parts in full.values():
        pids.update(x["position_id"] for part in ("derivatives", "bonds", "trades", "outside")
                    for x in parts.get(part, []) if x.get("kind") != "line" and x.get("position_id"))
    positions = {(r["run_id"], r["position_id"]): r
                 for r in con.execute(POSITIONS_SQL, (sorted(base_ids), sorted(pids))).fetchall()} if pids else {}

    days = []
    items_from = None
    for info in infos:
        rid = info["runId"]
        block = blocks[rid]
        by_book: dict[tuple[str, str], list[Row]] = defaultdict(list)
        for x in block["derived"] or []:
            by_book[x["book_id"], x["ccy"]].append(x)
        lines = {}
        for n, row in enumerate(block["published"] or []):
            key = _line_key(row)
            i = 0
            while key in lines:
                i += 1
                key = _line_key(row, i)
            items = full.get((rid, n), {})
            if items:
                items_from = items_from or info["date"]
            absent = None
            if row["source"] in (O.DERIVED, O.DERIVED_STALE):
                items = _derived_items(row, by_book, positions, rid)
                scale = max(abs(row["amount"]), math.fsum(abs(x["amount"]) for xs in items.values() for x in xs))
                if not _close(math.fsum(x["amount"] for xs in items.values() for x in xs), row["amount"], scale):
                    absent = DERIVED_ABSENT
            elif not items:
                absent = ITEMS_ABSENT
            lines[key] = SavedLine(row, items, absent)
        days.append(Day(info, lines, block["bases"] or {}))
    return days, positions, items_from


def _books_of(row: Row) -> list[str]:
    return [row["book_id"]] if row.get("book_id") else row.get("books") or []


def _derived_items(row: Row, by_book: dict[tuple[str, str], list[Row]], positions: Positions,
                   rid: int) -> dict[str, list[Row]]:
    out = defaultdict(list)
    for book in _books_of(row):
        for x in by_book.get((book, row["ccy"]), []):
            position = positions.get((rid, x.get("position_id")), {})
            kind = _position_kind(position, x["component"])
            if x["component"] == "bonds":
                part = "bonds"
            elif kind:
                part = "derivatives"
            else:
                part = "outside"
            out[part].append(x | {"kind": "position" if x.get("position_id") else "line",
                                  "derivative": kind, "last_flow": position.get("maturity")})
    return out


def _closing_trades(con, days: list[Day]) -> dict[int, Trades]:
    """The trade versions known to the later publications."""
    out = {}
    with con.cursor(row_factory=tuple_row) as cur:
        inputs = store.versioned_rows_for_runs(cur, "trades", [d.run for d in days[1:]])
    for rid, day in inputs.items():
        grouped: Trades = defaultdict(list)
        for trade in day.rows:
            if trade.get("position_id") and trade.get("status", "live") == "live":
                grouped[trade["book_id"], trade["position_id"]].append(trade)
        out[rid] = grouped
    return out


def _detail(item: Row) -> Row:
    return {k: item[k] for k in ("kind", "position_id", "book_id", "trade_id", "leg", "trade_date", "value_date",
                                "asset", "component", "basis", "key", "derivative", "note", "marker", "last_flow")
            if item.get(k) is not None}


def _stock(change: Change, factor: str, a: list[Row], b: list[Row], fields: tuple[str, ...],
           dates: tuple[Day, Day], positions: Positions) -> None:
    left, right = _index(a, fields), _index(b, fields)
    for key in left.keys() | right.keys():
        x, y = left.get(key, {}), right.get(key, {})
        item = y or x
        run = dates[1].run if y else dates[0].run
        p = positions.get((run, item.get("position_id")), {})
        amount = y.get("amount", 0) - x.get("amount", 0)
        if amount:
            change.add(factor, amount, _detail(item) | {"before": x.get("amount"), "after": y.get("amount"),
                                                        "name": p.get("name"), "isin": p.get("isin"),
                                                        "secid": p.get("secid"), "runId": run})


def _trade_detail(t: Row) -> Row:
    return {"kind": "trade", "trade_id": t["trade_id"], "book_id": t["book_id"], "asset": t.get("asset_class"),
            "trade_date": t.get("trade_date"), "value_date": t.get("settle_date"), "ccy": t.get("ccy"),
            "trade_amount": O._f(t.get("amount_ccy")), "position_id": t.get("position_id")}


@dataclass
class Step:
    left: Day
    right: Day
    positions: Positions
    trades: Trades

    @property
    def dates(self) -> tuple[Day, Day]:
        return self.left, self.right


def _bond_position(positions: Positions, ccy: str, run: int, pid: str) -> Row:
    p = positions.get((run, pid), {})
    return p if p.get("ccy") == ccy and p.get("instr_type") == "BOND" else {}


def _bonds(change: Change, a: list[Row], b: list[Row], step: Step, ccy: str, base_run: int | None,
           *, derived: bool = False) -> None:
    fields = ("book_id", "position_id")
    left, right = _index(a, fields), _index(b, fields)
    for key in left.keys() | right.keys():
        x, y = left.get(key, {}), right.get(key, {})
        pid = key[1]
        run = base_run or step.left.run
        p1 = _bond_position(step.positions, ccy, run, pid)
        p2 = _bond_position(step.positions, ccy, step.right.run, pid)
        paid = (y.get("paid") or 0) - (x.get("paid") or 0)
        amount = y.get("amount", 0) - x.get("amount", 0)
        # A missing snapshot of a known valued holding is a gap, even if its saved contribution carries MV.
        has1 = (run, pid) in step.positions or (base_run is not None and y.get("mv_base") is not None)
        has2 = (step.right.run, pid) in step.positions or y.get("mv_now") is not None
        v1 = p1.get("mv") if p1 else y.get("mv_base") if base_run else None
        v2 = p2.get("mv") if p2 else y.get("mv_now")
        q1, q2 = p1.get("quantity"), p2.get("quantity")
        # A missing run position can mean a new or sold-out holding. An existing unvalued row cannot stand for zero.
        unit1 = v1 / q1 if v1 is not None and q1 else None
        unit2 = v2 / q2 if v2 is not None and q2 else None
        q_from = q1 if has1 else 0
        q_to = q2 if has2 else 0
        price = quantity = None
        if unit1 is not None and unit2 is not None:
            price, quantity = q1 * (unit2 - unit1), (q2 - q1) * unit2
        elif (not has1 and unit2 is not None) or (not has2 and unit1 is not None):
            price, quantity = 0.0, (q_to - q_from) * (unit2 if not has1 else unit1)
        if derived and (v1 is None or x.get("amount", 0) != v1) and has1:
            price = quantity = None
        if derived and (v2 is None or y.get("amount", 0) != v2) and has2:
            price = quantity = None
        p = p2 or p1
        detail = _detail(y or x) | {"kind": "bond", "name": p.get("name"), "isin": p.get("isin"),
                                  "secid": p.get("secid"), "ccy": ccy,
                                    "q1": q_from, "q2": q_to, "price1": p1.get("price"), "price2": p2.get("price"),
                                    "mv1": v1 if has1 else 0, "mv2": v2 if has2 else 0, "paid": paid,
                                    "priceEffect": price, "quantityEffect": quantity,
                                    "priceRunId1": run, "priceRunId2": step.right.run,
                                    "runId": step.right.run if has2 else run}
        rest = _sum(amount, -paid, -(price or 0), -(quantity or 0))
        if _close(rest, 0, max(abs(amount), abs(v1 or 0), abs(v2 or 0))):
            rest = 0.0
        if base_run and base_run != step.left.run:
            detail["baseRunRevised"] = True
        for factor, value in (("reval_bonds_price", price), ("trades_bonds", quantity), ("reval_bonds_paid", paid),
                              ("bonds", rest)):
            if value:
                change.add(factor, value, detail)


def _transition(change: Change, detail: Row, amount: float, *, offset: str) -> float:
    """One move between saved terms, with both legs visible and zero net effect."""
    kind = detail.get("derivative")
    change.add("transitions", amount, detail | {"part": "derivatives"}, kind)
    change.add("transitions", -amount, detail | {"part": offset})
    return -amount if offset == "base" else 0.0


def _derivatives(change: Change, a: SavedLine, b: SavedLine, step: Step, mode: str,
                 trade_delta: dict[tuple, Row]) -> float:
    fields = ("book_id", "position_id", "derivative", "component", "kind")
    left, right = (_index(x.items.get("derivatives", []), fields) for x in (a, b))
    base = O._day(b.row.get("base_date"))
    rolled = mode == "rebased" and base is not None
    prior: dict[tuple, list[tuple[tuple, Row]]] = defaultdict(list)
    for key, t in _index(a.items.get("trades", []), ("book_id", "trade_id", "leg")).items():
        if t.get("leg") == "fx" and t.get("position_id"):
            prior[t["book_id"], t["position_id"]].append((key, t))
    expected = []
    consumed = set()
    for key in left.keys() | right.keys():
        x, y = left.get(key, {}), right.get(key, {})
        item = y or x
        pid, kind = item.get("position_id"), item.get("derivative")
        first = step.positions.get((step.left.run, pid), {})
        last = step.positions.get((step.right.run, pid), {})
        p = last or first
        detail = _detail(item) | {"pv1": x.get("amount"), "pv2": y.get("amount"),
                                  "basis1": x.get("basis") or (x.get("kind") if not pid else None),
                                  "basis2": y.get("basis") or (y.get("kind") if not pid else None),
                                  "name": p.get("name"), "isin": p.get("isin"), "secid": p.get("secid"),
                                  "runId": step.right.run if y else step.left.run}
        change_amount = y.get("amount", 0) - x.get("amount", 0)
        factor, status = "reval_derivatives", "revalued"
        deals = [t for t in step.trades.get((item.get("book_id"), pid), [])
                 if (td := O._day(t.get("trade_date"))) and step.left.date < td <= step.right.date]
        if pid and not y:
            maturity = O._day(x.get("last_flow"))
            if not last and deals:
                factor, status = "trades_closed_derivatives", "closed"
                detail["trades"] = [_trade_detail(t) for t in deals]
            elif rolled and maturity and maturity <= base:
                status = "settled"
            elif rolled and last and kind and kind not in (b.row.get("split_kinds") or []) and (
                    x.get("note") == "сделка после базы" or kind in (a.row.get("split_kinds") or [])):
                status = "in_report"
            else:
                status = "removed"
            if status in ("settled", "in_report"):
                expected.append(_transition(change, detail | {"status": status}, change_amount, offset="base"))
                continue
        elif pid and not x:
            nominal = []
            for tkey, t in prior.get((y["book_id"], pid), []):
                td, vd = O._day(t.get("trade_date")), O._day(t.get("value_date"))
                # The date and the stored forward marker exclude a spot leg. A carried flow must actually drop out.
                forward = "срочная сделка" in (t.get("note") or "") or (
                    kind == "fx_future" and (t.get("note", "").startswith("валютный фьючерс") or vd and td and vd > td))
                if not forward or tkey in consumed:
                    continue
                if rolled and td and td <= base and tkey not in trade_delta:
                    nominal.append((t, "base"))
                    consumed.add(tkey)
                elif mode == "same_base" and tkey in trade_delta and trade_delta[tkey]["after"] is None:
                    nominal.append((t, "trades"))
                    trade_delta.pop(tkey)
                    consumed.add(tkey)
            if nominal:
                status = "nominal_to_pv"
                change_amount = _sum(change_amount, *(-t["amount"] for t, _ in nominal))
                for t, offset in nominal:
                    expected.append(_transition(change, detail | {"status": status, "trade": _detail(t) |
                                                {"trade_amount": t["amount"]}}, t["amount"], offset=offset))
            elif not first:
                factor, status = "trades_new_derivatives", "new"
                if deals:
                    detail["trades"] = [_trade_detail(t) for t in deals]
            else:
                status = "added"
        if change_amount:
            change.add(factor, change_amount, detail | {"status": status}, kind)
    return math.fsum(expected)


def _outside(change: Change, a: SavedLine, b: SavedLine, step: Step) -> None:
    _stock(change, "reval_outside", a.items.get("outside", []), b.items.get("outside", []),
           ("book_id", "position_id", "component", "key"), step.dates, step.positions)


def _item_total(line: SavedLine, part: str) -> float:
    return math.fsum(x["amount"] for x in line.items.get(part, []))


def _part_rest(line: SavedLine, part: str) -> float:
    return line.parts.get(part, 0) - _item_total(line, part)


def _base_info(step: Step, a: SavedLine, b: SavedLine, mode: str, shift: float, expected: float) -> Row:
    b1, b2 = a.row.get("base_date"), b.row.get("base_date")
    estimate = {k: a.parts.get(k, 0) for k in ("base", "balances", "trades", "bonds")}
    before = step.left.bases.get(b1, {})
    after = step.right.bases.get(b2, {})
    hints = []
    if b2 and b2 < step.left.date.isoformat():
        hints.append("base_older")
    if b2 and b2 > step.left.date.isoformat():
        hints.append("intermediate_day_missing")
    if any(x and (x.get("trades") is None or x.get("trades_missing_dates")) for x in (before, after)):
        hints.append("trades_not_loaded")
    if a.row.get("set_id") != b.row.get("set_id") and b1 == b2:
        hints.append("report_set_changed")
    if b2 == step.left.date.isoformat() and after.get("run_id") not in (None, step.left.run):
        hints.append("base_run_revised")
    return {"from": step.left.date, "to": step.right.date, "base1": b1, "base2": b2, "mode": mode,
            "report": _sum(b.parts.get("base", 0), b.parts.get("balances", 0)),
            "estimate": estimate, "shift": shift, "expected": expected, "rest": _sum(shift, -expected),
            "setId1": a.row.get("set_id"), "setId2": b.row.get("set_id"),
            "baseRunId": after.get("run_id"), "hints": hints}


def _mode(a: SavedLine, b: SavedLine) -> str:
    if not a.row:
        return "added"
    if not b.row:
        return "removed"
    b1, b2 = O._day(a.row.get("base_date")), O._day(b.row.get("base_date"))
    if b1 == b2:
        return "same_base"
    return "base_back" if b1 and b2 and b2 < b1 else "rebased"


def _report_change(change: Change, a: SavedLine, b: SavedLine, step: Step, mode: str) -> Row:
    same = mode == "same_base"
    carry = same or mode == "removed"
    flow_items = not (carry and (a.absent or b.absent))
    b2 = b.row.get("base_date")
    base_run = step.right.bases.get(b2, {}).get("run_id") if b2 == step.left.date.isoformat() else None
    trade_fields = ("book_id", "trade_id", "leg")
    old, new = _index(a.items.get("trades", []) if carry else [], trade_fields), _index(
        b.items.get("trades", []), trade_fields)
    trade_delta = {}
    for key in old.keys() | new.keys():
        x, y = old.get(key, {}), new.get(key, {})
        trade_delta[key] = _detail(y or x) | {"amount": y.get("amount", 0) - x.get("amount", 0),
                                             "before": x.get("amount"), "after": y.get("amount")}
    expected = _derivatives(change, a, b, step, mode, trade_delta) if not (a.absent or b.absent) else 0.0
    for trade in trade_delta.values() if flow_items else ():
        if trade["amount"]:
            factor = "trades_bonds" if trade.get("asset") == "bond" else "trades_fx"
            change.add(factor, trade["amount"], trade | {"runId": step.right.run if trade["after"] is not None
                                                                  else step.left.run})
    # A missing item on an old date is unknown, not a new/closed position on the other date.
    if a.absent or b.absent:
        for kind in sorted({x["kind"] for row in (a, b) for x in row.excluded}):
            ka = next((x.get("added", 0) for x in a.excluded if x["kind"] == kind), 0)
            kb = next((x.get("added", 0) for x in b.excluded if x["kind"] == kind), 0)
            change.kinds[kind]["reval_derivatives"].append(kb - ka)
        change.add("reval_derivatives", b.parts.get("derivatives", 0) - a.parts.get("derivatives", 0))
    else:
        change.add("reval_derivatives", _part_rest(b, "derivatives") - _part_rest(a, "derivatives"))
    if flow_items:
        _bonds(change, a.items.get("bonds", []) if carry else [], b.items.get("bonds", []), step,
               (b.row or a.row)["ccy"], base_run)
        change.add("bonds", _part_rest(b, "bonds") - (_part_rest(a, "bonds") if carry else 0))
        change.add("trades", _part_rest(b, "trades") - (_part_rest(a, "trades") if carry else 0))
    else:
        change.add("bonds", b.parts.get("bonds", 0) - a.parts.get("bonds", 0))
        change.add("trades", b.parts.get("trades", 0) - a.parts.get("trades", 0))
    if not (a.absent or b.absent):
        _outside(change, a, b, step)
        change.add("reval_outside", _part_rest(b, "outside") - _part_rest(a, "outside"))
    else:
        change.add("reval_outside", b.parts.get("outside", 0) - a.parts.get("outside", 0))
    shift = _sum(b.parts.get("base", 0), b.parts.get("balances", 0), -a.parts.get("base", 0),
                 -a.parts.get("balances", 0), -(a.parts.get("bonds", 0) if not carry else 0),
                 -(a.parts.get("trades", 0) if not carry else 0))
    drift = _base_info(step, a, b, mode, shift, expected)
    change.add("base_drift_rest", drift["rest"])
    return drift


def _step_line(a: SavedLine, b: SavedLine, step: Step) -> tuple[Change, Row]:
    change = Change()
    delta = b.amount - a.amount
    mode = _mode(a, b)
    drift = []
    derived = False
    split = {a.row.get("base_kind"), b.row.get("base_kind")}
    if a.row and b.row and (a.source != b.source or (a.source == O.REPORT and (
            bool(a.parts) != bool(b.parts) or split == {O.BASE_SPLIT, O.BASE_WHOLE}))):
        mode = "source_switch"
        change.factors[mode].append(delta)
    elif a.parts or b.parts:
        drift = [_report_change(change, a, b, step, mode)]
    elif a.source == O.REPORT or b.source == O.REPORT:
        change.add("base_drift_rest", (b.row.get("reported") or 0) - (a.row.get("reported") or 0))
        for component in (a.row.get("outside") or {}).keys() | (b.row.get("outside") or {}).keys():
            amount = (b.row.get("outside") or {}).get(component, 0) - (a.row.get("outside") or {}).get(component, 0)
            if amount:
                change.add("reval_outside", amount, {"kind": "line", "component": component})
    else:
        derived = True
        if a.row and b.row:
            mode = "derived"
        _bonds(change, a.items.get("bonds", []), b.items.get("bonds", []), step, (b.row or a.row)["ccy"],
               None, derived=True)
        _derivatives(change, a, b, step, mode, {})
        _outside(change, a, b, step)
    factors = change.totals()
    sums_match = _sums_match(delta, factors, a.amount, b.amount)
    absence = list(dict.fromkeys(x.absent for x in (a, b) if x.absent))
    reason = None
    if not sums_match:
        change.add("unattributed", delta - math.fsum(factors.values()))
        if derived and DERIVED_ABSENT in absence:
            covered_delta = math.fsum(sign * item["amount"] for line, sign in ((a, -1), (b, 1))
                                      for items in line.items.values() for item in items)
            if _sums_match(covered_delta, factors, a.amount, b.amount):
                reason = DERIVED_ABSENCE_REASON
    return change, {"before": a.amount, "after": b.amount, "delta": delta, "mode": mode, "drift": drift,
                    "itemsAbsent": absence, "sumsMatch": sums_match, "unattributedReason": reason,
                    "excludedBefore": a.excluded, "excludedAfter": b.excluded}


def _sums_match(delta: float, factors: Row, *endpoints: float) -> bool:
    return _close(delta, math.fsum(factors.values()), max(*map(abs, endpoints), math.fsum(map(abs, factors.values()))))


def _items(change: Change, key: str) -> list[Row]:
    return sorted(change.items.get(key, []), key=lambda x: (-abs(x["amount"]), str(x["from"]),
                  str(x.get("position_id") or x.get("trade_id") or x.get("component"))))


def chain(days: list[Day], positions: Positions, trades: dict[int, Trades], *, selected: tuple[str, str] | None = None
          ) -> Row | None:
    """Build the bridge once. Step rows carry the arithmetic, range rows carry the full or bounded detail."""
    changes: dict[str, Change] = defaultdict(Change)
    drifts, reasons = defaultdict(list), defaultdict(list)
    failed_steps: dict[str, list[str | None]] = defaultdict(list)
    steps, all_keys = [], set()
    empty = SavedLine({})
    for left, right in pairwise(days):
        step = Step(left, right, positions, trades.get(right.run, {}))
        dates = {"from": left.date, "to": right.date}
        rows = []
        keys = left.lines.keys() | right.lines.keys()
        if selected:
            keys &= {selected[0]}
        for key in sorted(keys):
            a, b = left.lines.get(key, empty), right.lines.get(key, empty)
            change, line = _step_line(a, b, step)
            rows.append(line | {"key": key, "factors": change.totals()})
            if not line["sumsMatch"]:
                failed_steps[key].append(line["unattributedReason"])
            changes[key].merge(change, dates)
            drifts[key].extend(line["drift"])
            reasons[key].extend(line["itemsAbsent"])
        all_keys.update(keys)
        steps.append(dates | {"fromRunId": left.run, "toRunId": right.run, "lines": rows})
    if selected:
        key, factor = selected
        if key not in all_keys or factor not in changes[key].factors:
            return None
        return {"line": key, "factor": factor, "amount": changes[key].totals()[factor], "items": _items(changes[key], factor)}

    lines = []
    samples = {key: line.row for day in days for key, line in day.lines.items()}
    for key in sorted(all_keys):
        a, b = days[0].lines.get(key, empty), days[-1].lines.get(key, empty)
        change = changes[key]
        factors = change.totals()
        items = {f: _items(change, f) for f in factors}
        delta = b.amount - a.amount
        failed = failed_steps[key]
        explained = {f: v for f, v in factors.items() if f != "unattributed"}
        sums_match = not failed and _sums_match(delta, explained, a.amount, b.amount)
        reason = DERIVED_ABSENCE_REASON if failed and set(failed) == {DERIVED_ABSENCE_REASON} and (
            _sums_match(delta, factors, a.amount, b.amount)) else None
        x = samples[key]
        lines.append({"key": key, "entity": x.get("entity"), "book": x.get("book_id"), "books": x.get("books") or [],
                      "ccy": x["ccy"], "before": a.amount, "after": b.amount, "delta": delta, "factors": factors,
                      "items": {f: xs[:ITEM_LIMIT] for f, xs in items.items() if xs},
                      "rest": {f: {"count": len(xs) - ITEM_LIMIT,
                                   "amount": math.fsum(x["amount"] for x in xs[ITEM_LIMIT:])}
                               for f, xs in items.items() if len(xs) > ITEM_LIMIT},
                      "derivativesByKind": change.derivatives(), "drift": drifts[key],
                      "itemsAbsent": list(dict.fromkeys(reasons[key])),
                      "sumsMatch": sums_match, "unattributedReason": reason})
    return {"steps": steps, "lines": lines}


def bridge(con, anchor: Row, start: date | None, end: date | None,
           *, selected: tuple[str, str] | None = None) -> Row | None:
    lo, hi = period(anchor, start, end)
    h = history(con, anchor, lo, hi)
    infos = [d for d in h["days"] if d["basis"] and d["state"] not in ("failed", "not_computed")]
    if len(infos) < 2 or infos[-1]["date"] != hi:
        return None
    if start is None:
        infos = infos[-2:]
    else:
        first = next((i for i in range(len(infos) - 2, -1, -1) if infos[i]["date"] <= start), None)
        if first is None:
            return None
        infos = infos[first:]
    days, positions, items_from = _load_days(con, infos)
    trades = _closing_trades(con, days)
    out = chain(days, positions, trades, selected=selected)
    if out is None:
        return None
    out.update({"from": days[0].date, "to": days[-1].date, "anchorRunId": anchor["run_id"],
                "asOf": anchor["business_date"]})
    if selected:
        return out
    out["books"] = h["books"]
    out["days"] = [d.info | {"lines": [ocp_line(line.row) | {"key": key} for key, line in d.lines.items()]}
                   for d in days]
    out["check"] = {"lines": len(out["lines"]), "itemsFrom": items_from,
                    "sumsMatch": all(x["sumsMatch"] for x in out["lines"]) and
                    all(x["sumsMatch"] for s in out["steps"] for x in s["lines"])}
    return out
