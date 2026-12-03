"""PnL for a period (TDM#407, docs/architecture/briefs/PNL_PERIOD.md): components by day, position and bucket, rates
by the position's curve (``period``); curve moves, DV01 and linear rates by curve and term (``curves``); one position's
days with their inputs of D and D-1 (``position``).

Runs, filters and the net total as ``pnl_history`` (``period_runs``, ``rows_query``, ``amounts``), compensated sums
(``Sum``). Missing is null, never 0; ``m`` counts the rows lacking a component. The carry split of TDM#406
(``carry_coupon``, ``carry_pull``, ``rates_linear_curves``, ``prev``) is read when saved, else null. Only the fact
fields used are projected, never the whole fact (cashflows, gamma); one server-cursor pass per request.
"""
from __future__ import annotations

import bisect
import math
from collections.abc import Iterable
from datetime import date, timedelta
from typing import Any

from psycopg.rows import dict_row
from rub_fixed_income import RISK_BUCKETS

from ..pnl.new_trades import price_provenance
from ..pnl.reasons import REPORTED_METHOD, UNRECORDED, no_pnl_reason_text
from ..publish.summary import kind_of
from ..store import DEFAULT_RUNS
from .pnl_history import (
    KEYS,
    OPTIONAL_COMPONENTS,
    Sum,
    amounts,
    catalogue_rows,
    market_dates,
    period_runs,
    rows_query,
    run_rows,
)
from .runs import run_slice

CARRY_SPLIT = ("carry_coupon", "carry_pull")
NOSPLIT = "carry_nosplit"
"""Carry of the rows with carry but without ``carry_coupon`` (flash simple / yield, undated recompute): attribution and
carry views split per row (TDM#432); never a missing component (``m`` stays 0), null when no such row."""
RATES_SPLIT = ("rates_linear", "rates_exact_lin")
"""``pnl.extra.rates_linear`` and the exact ``rates`` of the same rows, bonds in any currency (a foreign bond's linear
rates are in RUB at the D rate, as its ``rates``, from VALUATION_VERSION 25, TDM#418): «Ставки (линейно)» and
«Выпуклость (ставки)» = exact − linear (TDM#435)."""
EXTRA_KEYS = (*CARRY_SPLIT, NOSPLIT, *RATES_SPLIT)
COMPONENTS = (*KEYS, *EXTRA_KEYS)
ORDER = ("carry", "carry_coupon", "carry_pull", NOSPLIT, "rolldown", "funding", "rates", *RATES_SPLIT, "spread",
         "yield_move", "convexity", "fx_gross", "fx_funding", "new_trades", "other", "reported")
"""``keys``: the order shown; the extra keys only when a row of the slice has them."""
GRANS = ("day", "week", "month")
MONTHS = ("янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек")
DROP_EXTRA = "ARRAY['prev', 'rates_linear_curves', 'curve_moves_bp']"
"""Per-row extra the period does not use (TDM#406); ``position`` reads the whole PnL of its few rows."""

KIND_COLUMNS = """p.fact->>'instr_type' AS "instrType", p.fact->>'segment' AS segment,
 p.fact->>'coupon_type' AS "couponType", p.fact->>'spread_curve' AS curve,
 p.fact #>> '{extra,rating,grade}' AS rating, COALESCE(p.fact #>> '{extra,reported,x_product_group}',
 p.fact #>> '{extra,reported,x,x_product_group}') AS "productGroup", r.prev_date AS "runPrevDate\""""
TRIMMED_PNL = f"""jsonb_set(p.pnl, '{{extra}}', COALESCE((p.pnl->'extra') - {DROP_EXTRA}, 'null'::jsonb)) AS pnl"""
PRICE_SOURCE_COLUMNS = """p.quality, p.fact #>> '{extra,price_basis}' AS price_basis,
 CASE WHEN p.quality = 'stale_price' THEN p.fact #> '{extra,assumptions}' END AS assumptions"""
# Keep the price as text on the year scan. Only the positions' boundary marks need conversion.
PERIOD_COLUMNS = KIND_COLUMNS + f""", {TRIMMED_PNL}, p.pv_rub AS pv, p.quantity,
 p.fact->>'price' AS clean, {PRICE_SOURCE_COLUMNS}, p.fact #> '{{extra,funding,lines}}' AS "fundingLines\""""
CURVES_COLUMNS = """p.fact->>'spread_curve' AS curve, p.fact->'risk' AS risk, (p.pnl->>'rates')::float8 AS rates,
 (p.pnl->'extra'->>'rates_linear')::float8 AS "ratesLinear", p.pnl->'extra'->'rates_linear_curves' AS "linearCurves",
 (p.pnl->'extra'->>'rates_linear_ruonia')::float8 AS "linearRuonia",
 (p.pnl->'extra'->>'rates_linear_basis')::float8 AS "linearBasis",
 p.pnl->'extra'->'prev'->'ofz_ruonia_risk' AS "ruoniaRisk", p.pnl->'extra'->'curve_moves_bp' AS moves,
 p.fact->'extra'->'ofz_ruonia01' IS NOT NULL AS "ofzRuonia\""""
POSITION_COLUMNS = KIND_COLUMNS + f""", p.pnl, p.pv_rub AS pv, p.dv01_rub AS dv01, p.cs01_rub AS cs01,
 p.quantity, (p.fact->>'price')::float8 AS clean, {PRICE_SOURCE_COLUMNS},
 (p.fact->>'ytm')::float8 AS ytm, p.fact->>'maturity' AS maturity,
 p.fact->'extra'->>'offer_date' AS "offerDate", p.fact->'extra'->>'offer_kind' AS "offerKind\""""
ORDER_BY = ' ORDER BY d.date, d.book, d."positionId"'


def _num(v: Any) -> float | None:
    return float(v) if isinstance(v, int | float) and not isinstance(v, bool) else None


def _bond(r: dict[str, Any]) -> bool:
    """A bond as ``summary.kind_of`` reads it (``instr_type`` BOND or none), in any currency (TDM#418)."""
    return r.get("instrType") in ("BOND", None)


def components(pnl: dict[str, Any] | None, row: dict[str, Any] | None = None
               ) -> tuple[dict[str, Any], dict[str, float | None]]:
    """``amounts`` of a row and its components with the carry split of ``pnl.extra`` (null when not saved), the carry
    of a row without it (``NOSPLIT``) and, given the row, the linear rates of a bond (``RATES_SPLIT``; a
    ``position`` day has ``ratesLinear`` of its own)."""
    a = amounts(pnl)
    extra = (pnl or {}).get("extra") or {}
    comp = {**a["components"], **{k: _num(extra.get(k)) for k in CARRY_SPLIT}}
    carry = _num(comp["carry"])
    comp[NOSPLIT] = carry if carry is not None and comp["carry_coupon"] is None else None
    if row is not None:
        lin, rates = _num(extra.get("rates_linear")) if _bond(row) else None, _num(comp["rates"])
        comp.update(dict.fromkeys(RATES_SPLIT) if lin is None or rates is None else
                    {"rates_linear": lin, "rates_exact_lin": rates})
    return a, comp


def keys_of(seen: set[str]) -> list[str]:
    return [k for k in ORDER if k not in EXTRA_KEYS or k in seen]


class Agg:
    """``Agg`` of the contract: net total by ``amounts``, every component, rows lacking each (``m``)."""

    def __init__(self) -> None:
        self.total, self.gap = Sum(), Sum()
        self.c = {k: Sum() for k in COMPONENTS}
        self.m = dict.fromkeys(COMPONENTS, 0)
        self.rows = self.no_total = self.partial = 0

    def add(self, a: dict[str, Any], comp: dict[str, float | None]) -> None:
        self.rows += 1
        self.no_total += a["total"] is None
        self.partial += bool(a["missing"])
        self.total.add(a["total"])
        self.gap.add(a["grossCheck"])
        for k, v in comp.items():
            # as pnl_history.Aggregate: a reported row has no ``other`` and a flash row no ``reported`` by method
            applicable = (a["method"] == REPORTED_METHOD if k == "reported" else
                          a["method"] != REPORTED_METHOD if k == "other" else k != NOSPLIT and k not in OPTIONAL_COMPONENTS)
            self.c[k].add(v)
            self.m[k] += applicable and v is None

    def merge(self, other: Agg) -> None:
        self.total.merge(other.total)
        self.gap.merge(other.gap)
        self.rows += other.rows
        self.no_total += other.no_total
        self.partial += other.partial
        for k in COMPONENTS:
            self.c[k].merge(other.c[k])
            self.m[k] += other.m[k]

    def result(self) -> dict[str, Any]:
        return {"total": self.total.value(), "rows": self.rows, "noTotal": self.no_total,
                "partialRows": self.partial, "grossCheck": self.gap.value(), "grossCount": self.gap.n,
                "c": {k: s.value() for k, s in self.c.items()}, "m": dict(self.m)}


def buckets(start: date, end: date, gran: str) -> list[dict[str, Any]]:
    """Buckets covering [start, end]: days, weeks from Monday or calendar months, the edges clipped."""
    out, d = [], start
    while d <= end:
        if gran == "day":
            lo = hi = d
        elif gran == "week":
            lo = d - timedelta(days=d.weekday())
            hi = lo + timedelta(days=6)
        else:
            lo = d.replace(day=1)
            hi = date(lo.year + (lo.month == 12), lo.month % 12 + 1, 1) - timedelta(days=1)
        lo, hi = max(lo, start), min(hi, end)
        if gran == "day":
            key, label = lo.isoformat(), f"{lo:%d.%m.%Y}"
        elif gran == "week":
            y, w, _ = lo.isocalendar()
            key, label = f"{y}-W{w:02d}", f"{lo:%d.%m}–{hi:%d.%m.%Y}"
        else:
            key, label = f"{lo:%Y-%m}", f"{MONTHS[lo.month - 1]} {lo.year}"
        out.append({"key": key, "label": label, "from": lo, "to": hi})
        d = hi + timedelta(days=1)
    return out


def _date(v: Any) -> date | None:
    if isinstance(v, date):
        return v
    try:
        return date.fromisoformat(v) if isinstance(v, str) else None
    except ValueError:
        return None


def no_pnl_why(stored: dict[str, Any] | None) -> str:
    """The text of a stored ``run_position.no_pnl`` (``pnl.reasons.no_pnl_reason_text``: a change of discount curve
    with its curves, TDM#31), not its bare code."""
    code = (stored or {}).get("reason")
    return no_pnl_reason_text(str(code), (stored or {}).get("detail")) if code else "причина не указана"


def _kind_fact(r: dict[str, Any]) -> dict[str, Any]:
    """The fields ``summary.kind_of`` reads, from the projected row."""
    return {"instr_type": r.get("instrType"), "segment": r.get("segment"), "asset_class": r.get("assetClass"),
            "coupon_type": r.get("couponType"), "ccy": r.get("ccy"), "issuer": r.get("issuer"),
            "extra": {"reported": {"x_product_group": r.get("productGroup")}}}


def identity(r: dict[str, Any], gov: frozenset[str]) -> dict[str, Any]:
    group, kind = kind_of(_kind_fact(r), gov)
    return {"ref": f"{r['book']}|{r['positionId']}", "book": r["book"], "positionId": r["positionId"],
            "name": r["name"], "isin": r.get("isin"), "instrument": r["instrument"], "ccy": r["ccy"],
            "kind": kind, "group": group,
            "curve": r.get("curve"), "rating": r.get("rating"), "issuer": r.get("issuer")}


def _price_origin(row: dict[str, Any]) -> tuple[str | None, str | None]:
    return price_provenance({"price": row.get("clean"),
                             "extra": {k: row.get(k) for k in ("quality", "price_basis", "assumptions")}}, row["date"])


def _mark(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if row is None or not _bond(row) or row.get("clean") is None:
        return None
    origin, quoted = _price_origin(row)
    return {"price": float(row["clean"]), "date": row["date"], "origin": origin, "priceDate": quoted}


def _pnl_extra(row: dict[str, Any]) -> dict[str, Any]:
    return (row.get("pnl") or {}).get("extra") or {}


def _trades_on(extra: dict[str, Any], side: str) -> list[dict[str, Any]]:
    return [t for t in extra.get("trades") or () if t.get("side") == side]


def _trade_price(trades: Iterable[dict[str, Any]]) -> float | None:
    """Quantity-weighted clean execution price of the priced trades on that side."""
    priced = [(abs(q), p) for t in trades if (q := _num(t.get("quantity"))) and math.isfinite(q)
              and (p := _num(t.get("price_pct"))) is not None and math.isfinite(p)]
    return math.fsum(q * p for q, p in priced) / math.fsum(q for q, _ in priced) if priced else None


def _start_price(row: dict[str, Any], first_date: date, previous: dict[str, Any] | None,
                 has_previous_run: bool) -> dict[str, Any] | None:
    if not _bond(row):
        return None
    extra = _pnl_extra(row)
    if extra.get("start_quantity") != 0 and previous is not None and previous.get("quantity") != 0:
        return _mark(previous)
    if buys := _trades_on(extra, "buy"):
        price = _trade_price(buys)
        return {"price": price, "date": row["date"], "origin": "trade" if price is not None else None,
                "priceDate": None, "bought": True}
    if row.get("clean") is not None and (extra.get("start_quantity") == 0 or has_previous_run or row["date"] > first_date):
        return {"price": None, "date": row["date"], "origin": None, "priceDate": None, "entered": True}
    return None


def _end_price(row: dict[str, Any], last_date: date | None) -> dict[str, Any] | None:
    mark = _mark(row)
    disappeared = last_date is not None and row["date"] < last_date
    if mark is not None and (disappeared or row.get("quantity") == 0):
        if sells := _trades_on(_pnl_extra(row), "sell"):
            mark.update(sold=True, soldPrice=_trade_price(sells))
        elif disappeared:
            mark["closed"] = True
    return mark


class Position:
    def __init__(self, n_buckets: int, price_start: dict[str, Any] | None) -> None:
        self.agg = Agg()
        self.row: dict[str, Any] = {}
        self.first: date | None = None
        self.last: date | None = None
        self.price_start = price_start
        self.pv = Sum()
        self.cal_days: int | None = None
        self.rate, self.weight = Sum(), Sum()
        self.buckets: dict[int, Sum] = {}
        self.n = n_buckets
        self.methods: dict[str, None] = {}
        self.reasons: dict[str, None] = {}  # other_reason codes of the rows (TDM#442)
        self.no_pnl: dict[str, int] = {}

    def add(self, r: dict[str, Any], a: dict[str, Any], comp: dict[str, float | None], d: date, i: int) -> None:
        self.row = r  # latest metadata; identity always (book, position)
        self.first = self.first or d
        self.last = d
        self.agg.add(a, comp)
        if a["method"]:
            self.methods[a["method"]] = None
        unexplained = [v for v in (comp.get("other"), comp.get("reported")) if v]
        if code := (a["reason"] or {}).get("code") or (UNRECORDED if unexplained else None):
            self.reasons[str(code)] = None
        if r.get("noPnl"):
            why = str((r["noPnl"] or {}).get("reason") or "")
            self.no_pnl[why] = self.no_pnl.get(why, 0) + 1
        self.pv.add(r.get("pv"))
        if a["total"] is not None:
            prev = _date(a["prevDate"]) or r.get("runPrevDate")
            if prev is not None:
                self.cal_days = (self.cal_days or 0) + (d - prev).days
        for x in r.get("fundingLines") or []:
            rate, body, days = _num(x.get("rate_pct")), _num(x.get("body_ccy")), _num(x.get("days"))
            if rate is not None and body is not None and days:
                self.rate.add(rate * abs(body) * days)
                self.weight.add(abs(body) * days)
        if a["total"] is not None:
            self.buckets.setdefault(i, Sum()).add(a["total"])

    def result(self, gov: frozenset[str], last_run: date | None) -> dict[str, Any]:
        w = self.weight.value()
        return {**identity(self.row, gov), "firstDate": self.first, "lastDate": self.last,
                "closed": last_run is not None and self.last is not None and self.last < last_run,
                "priceStart": self.price_start, "priceEnd": _end_price(self.row, last_run),
                "pvAvg": self.pv.value() / self.pv.n if self.pv.n else None, "calDays": self.cal_days,
                "fundingRatePct": self.rate.value() / w if w else None,
                "buckets": [self.buckets[i].value() if i in self.buckets else None for i in range(self.n)],
                "methods": sorted(self.methods), "reasons": sorted(self.reasons), "noPnlReasons": dict(self.no_pnl),
                **self.agg.result()}


class Period:
    """One pass over the rows of a period: by day (run date), by position and bucket."""

    def __init__(self, start: date, end: date, gran: str, runs: list[dict[str, Any]],
                 prior: dict[date, dict[tuple[str, str], dict[str, Any]]]) -> None:
        self.buckets = buckets(start, end, gran)
        self.edges = [b["from"] for b in self.buckets]
        self.days: dict[date, tuple[dict[str, Any], Agg, dict[str, Sum]]] = {}
        self.positions: dict[tuple[str, str], Position] = {}
        self.first_date = runs[0]["business_date"] if runs else start
        self.previous = prior.get(runs[0]["prev_date"]) if runs else None
        self.seen: set[str] = set()
        self.factors: dict[Any, dict[str, Sum]] = {}  # ratesByFactor (TDM#437) by date and by (book, position)

    def add(self, r: dict[str, Any]) -> None:
        a, comp = components(r.get("pnl"), r)
        self.seen.update(k for k in EXTRA_KEYS if comp[k] is not None)
        d = r["date"]
        if d not in self.days:
            self.days[d] = ({"date": d, "prevDate": r.get("runPrevDate"), "runId": r["runId"]}, Agg(), {})
        _meta, agg, curves = self.days[d]
        agg.add(a, comp)
        curves.setdefault(r.get("curve") or "", Sum()).add(comp["rates"])
        key = (r["book"], r["positionId"])
        if key not in self.positions:
            previous = self.previous.get(key) if self.previous is not None and d == self.first_date else None
            start = _start_price(r, self.first_date, previous, self.previous is not None)
            self.positions[key] = Position(len(self.buckets), start)
        self.positions[key].add(r, a, comp, d, bisect.bisect_right(self.edges, d) - 1)
        self.add_factors((d, key), r, comp["rates"])

    def add_factors(self, keys: tuple[Any, ...], r: dict[str, Any], rates: float | None) -> None:
        extra = (r.get("pnl") or {}).get("extra") or {}
        split = exact_factors(r.get("curve"), rates, _num(extra.get("rates_linear_ruonia")),
                              _num(extra.get("rates_linear_basis")))
        for k in keys:
            for f, v in split.items():
                self.factors.setdefault(k, {}).setdefault(f, Sum()).add(v)

    def factors_of(self, key: Any) -> dict[str, float | None]:
        return {f: s.value() for f, s in self.factors.get(key, {}).items()}

    def result(self, gov: frozenset[str], last_run: date | None) -> dict[str, Any]:
        total = Agg()
        for p in self.positions.values():
            total.merge(p.agg)
        positions = sorted(({**p.result(gov, last_run), "ratesByFactor": self.factors_of(k)}
                            for k, p in self.positions.items()), key=lambda p: (p["book"], p["positionId"]))
        return {"keys": keys_of(self.seen), "buckets": self.buckets, "summary": total.result(),
                "days": [{**meta, "ratesByCurve": {c: s.value() for c, s in curves.items()},
                          "ratesByFactor": self.factors_of(d), **agg.result()}
                         for d, (meta, agg, curves) in sorted(self.days.items())],
                "positions": positions}


def gov_issuers(con, ids: list[int]) -> frozenset[str]:
    """The issuers flagged ``is_gov`` in the period's issuer references (``summary.is_minfin``)."""
    return frozenset(r["issuer"] for r in con.execute(
        "SELECT DISTINCT e->>'issuer' AS issuer FROM run_reference x, jsonb_array_elements(x.data) e"
        " WHERE x.run_id = ANY(%s) AND x.kind = 'issuers' AND jsonb_typeof(x.data) = 'array'"
        " AND e->>'is_gov' = 'true' AND e->>'issuer' IS NOT NULL", (ids,)))


def curve_names(con, ids: list[int]) -> dict[str, str]:
    """Curve id -> name of the latest run's curve reference that has it."""
    return {r["id"]: r["name"] or r["id"] for r in con.execute(
        "SELECT DISTINCT ON (e->>'curve_id') e->>'curve_id' AS id, e->>'name' AS name"
        " FROM run_reference x, jsonb_array_elements(x.data) e WHERE x.run_id = ANY(%s) AND x.kind = 'curves'"
        " AND jsonb_typeof(x.data) = 'array' AND e->>'curve_id' IS NOT NULL ORDER BY e->>'curve_id', x.run_id DESC",
        (ids,))}


def cbr_meetings(con, start: date, end: date) -> list[dict[str, Any]]:
    """Key-rate decisions in force within the period (``md_cbr_meeting``), for the carry charts' marks."""
    return [{"date": r["meeting_date"], "effectiveDate": r["effective_date"], "decision": r["decision"],
             "ratePct": r["decision_rate_pct"], "prevRatePct": r["prev_rate_pct"], "estimated": r["is_estimated"]}
            for r in con.execute("SELECT * FROM md_cbr_meeting WHERE COALESCE(effective_date, meeting_date)"
                                 " BETWEEN %s AND %s ORDER BY meeting_date", (start, end))]


def _scan(con, scope: dict[str, Any], filters: dict[str, Any], position: tuple[str, str] | None, columns: str,
          name: str) -> Iterable[dict[str, Any]]:
    sql, args = rows_query(filters, position, columns)
    args["ids"] = scope["ids"]
    # Server cursor bounds backend memory, as pnl_history.report.
    with con.transaction(), con.cursor(name=name, row_factory=dict_row) as cursor:
        cursor.execute(sql + ORDER_BY, args)
        yield from cursor


def _previous_rows(con, dates: set[date | None], position: tuple[str, str] | None = None
                   ) -> dict[date, dict[tuple[str, str], dict[str, Any]]]:
    """One lookup of the boundary runs, without the period's dimension joins or PnL."""
    if not (wanted := sorted(d for d in dates if d is not None)):
        return {}
    on = " AND p.book_id = %(book)s AND p.position_id = %(pid)s" if position else ""
    args: dict[str, Any] = {"dates": wanted}
    if position:
        args.update(book=position[0], pid=position[1])
    out: dict[date, dict[tuple[str, str], dict[str, Any]]] = {}
    for r in con.execute(
        f"""SELECT r.business_date AS date, p.book_id AS book, p.position_id AS "positionId", p.quantity,
          p.fact->>'instr_type' AS "instrType", (p.fact->>'price')::float8 AS clean, {PRICE_SOURCE_COLUMNS},
          (p.fact->>'ytm')::float8 AS ytm, p.dv01_rub AS dv01
          FROM run r LEFT JOIN run_position p ON p.run_id = r.run_id{on}
          WHERE r.business_date = ANY(%(dates)s) AND r.run_id IN ({DEFAULT_RUNS})""", args,
    ):
        rows = out.setdefault(r["date"], {})
        if r["positionId"] is not None:
            rows[(r["book"], r["positionId"])] = r
    return out


def period(con, anchor: dict[str, Any], start: date, end: date, gran: str, filters: dict[str, Any],
           catalogue: bool = True) -> dict[str, Any]:
    scope = period_runs(con, anchor, start, end)
    runs = scope["runs"][:-1] if scope["separate"] else scope["runs"]
    separate = [anchor] if scope["separate"] else []
    prior = _previous_rows(con, {rs[0]["prev_date"] for rs in (runs, separate) if rs})
    acc = Period(start, end, gran, runs, prior)
    apart = Period(anchor["business_date"], anchor["business_date"], "day", separate, prior)
    for r in _scan(con, scope, filters, None, PERIOD_COLUMNS, "pnl_period_rows"):
        (apart if scope["separate"] and r["runId"] == anchor["run_id"] else acc).add(r)
    gov = gov_issuers(con, scope["ids"])
    out = acc.result(gov, runs[-1]["business_date"] if runs else None)
    names = curve_names(con, scope["ids"])
    used = sorted({p["curve"] for p in out["positions"] if p["curve"]})
    body = {"from": start, "to": end, "gran": gran, "anchorRunId": anchor["run_id"], "currency": "RUB",
            "marketDates": market_dates(con, start, end), "runs": run_rows(scope, anchor),
            "intradayOnlyDates": scope["intradayOnly"], "keys": out.pop("keys"),
            "curves": [{"id": c, "name": names.get(c, c)} for c in used], **out,
            "cbrMeetings": cbr_meetings(con, start, end)}
    if catalogue:
        body["catalogue"] = catalogue_rows(con, scope["ids"])
    if scope["separate"]:
        sep = apart.result(gov, anchor["business_date"])
        body["separateAnchor"] = {"run": {"date": anchor["business_date"], "runId": anchor["run_id"],
                                          "prevDate": anchor["prev_date"], **run_slice(anchor)},
                                  "overlappingDates": scope["overlapping"], "summary": sep["summary"],
                                  "days": sep["days"], "positions": sep["positions"]}
    return body


def _points(con, run_id: int) -> dict[str, dict[str, dict[str, Any]]]:
    ref = con.execute("SELECT data FROM run_reference WHERE run_id = %s AND kind = 'curves'", (run_id,)).fetchone()
    out: dict[str, dict[str, dict[str, Any]]] = {}
    for c in (ref["data"] if ref and isinstance(ref["data"], list) else []):
        if isinstance(c, dict) and c.get("curve_id"):
            out[c["curve_id"]] = {p["bucket"]: p for p in c.get("points") or [] if isinstance(p, dict)
                                  and p.get("bucket")}
    return out


def curve_move(first: dict[str, dict[str, Any]], last: dict[str, dict[str, Any]], bucket: str) -> float | None:
    """bp between the first run's previous market day and the last run's: the last rate less the first's previous
    (its rate less its own move)."""
    a, b = first.get(bucket), last.get(bucket)
    if a is None or b is None or _num(a.get("rate")) is None or _num(b.get("rate")) is None \
            or _num(a.get("move_bp")) is None:
        return None
    return (b["rate"] - a["rate"]) * 100 + a["move_bp"]


OFZ_CURVE, RUONIA_CURVE = "RUB OFZ", "RUB RUONIA"
"""Published curves (``valuation.bonds.RISK_CURVES``): the KBD and the RUONIA OIS curve."""
F_RUONIA, F_BASIS, F_KBD = "ruonia", "basis", "kbd"
FACTOR_NAMES = {F_RUONIA: "RUONIA", F_BASIS: "Базис ОФЗ (КБД − RUONIA)", F_KBD: "КБД (нет RUONIA на дату)",
                "": "кривая не указана"}
"""Rate factors (TDM#437): RUONIA and the OFZ basis instead of the curves KBD and RUONIA. A row on the KBD without the
RUONIA + basis split (a date without RUONIA OIS, a run before TDM#213) is ``kbd``; another curve (``RUB KEY``, a
currency's) is a factor of its own, by its id; ``""`` — no curve."""
SPLIT_TOL_RUB = 1.0
"""RUONIA's terms by bucket must add up to the saved ``rates_linear_ruonia`` within this, else the row is not split
by term."""


def factor_of(curve: str | None) -> str:
    """The factor of a curve outside the RUONIA + basis split."""
    return F_RUONIA if curve == RUONIA_CURVE else F_KBD if curve == OFZ_CURVE else curve or ""


def factor_order(ids: Iterable[str]) -> list[str]:
    ids = set(ids)
    fixed = [F_RUONIA, F_BASIS, F_KBD]
    return [f for f in fixed if f in ids] + sorted(f for f in ids if f and f not in fixed) + [""] * ("" in ids)


def exact_factors(curve: str | None, rates: float | None, ruonia: float | None,
                  basis: float | None) -> dict[str, float | None]:
    """``rates`` of a row by factor, summing to it: an OFZ in RUONIA + basis (``rates_linear_ruonia``/``_basis``
    saved) — RUONIA its linear RUONIA term, the basis the rest (its basis term and the full repricing's second order);
    any other row whole on its curve's factor."""
    if ruonia is not None and basis is not None:
        return {F_RUONIA: None if rates is None else ruonia, F_BASIS: None if rates is None else rates - ruonia}
    return {factor_of(curve): rates}


def _add_terms(out: dict[str, dict[str, float]], factor: str, bs: Any) -> None:
    if isinstance(bs, dict):
        dest = out.setdefault(factor, {})
        for b, v in bs.items():
            if (x := _num(v)) is not None:
                dest[b] = dest.get(b, 0.0) + x


def linear_factors(curve: str | None, linear: float | None, terms: Any, ruonia: float | None, basis: float | None,
                   ruonia_risk: Any, moves: Any) -> tuple[dict[str, dict[str, float]] | None, dict[str, float]]:
    """``rates_linear`` of a row by factor: by term (``rates_linear_curves``) where it can be, else one sum per factor
    (the second value). An OFZ in RUONIA + basis: RUONIA's term per bucket is its D-1 RUONIA risk x RUONIA's OIS move
    (``prev.ofz_ruonia_risk``, ``curve_moves_bp``), the basis's the KBD's term (a KBD floater's: with its discounting on
    RUONIA, TDM#467) less it; without them, or when they do
    not add up to its ``rates_linear_ruonia``, ``rates_linear_ruonia`` and ``rates_linear_basis`` whole."""
    terms = terms if isinstance(terms, dict) else None
    if ruonia is not None and basis is not None:
        kbd = (terms or {}).get(OFZ_CURVE)
        disc = (terms or {}).get(RUONIA_CURVE)  # a KBD floater (TDM#467): its discounting on RUONIA, RUONIA less the basis
        if isinstance(kbd, dict) and isinstance(disc, dict):  # (the scenarios' coordinates): the KBD's term is B dK, the
            kbd = {b: (_num(kbd.get(b)) or 0.0) + (_num(disc.get(b)) or 0.0) for b in {*kbd, *disc}}  # row's first order
        d_ois = moves.get(RUONIA_CURVE) if isinstance(moves, dict) else None
        if isinstance(kbd, dict) and isinstance(ruonia_risk, dict) and isinstance(d_ois, dict):
            ruo = {b: x * m for b, v in ruonia_risk.items()
                   if (x := _num(v)) is not None and (m := _num(d_ois.get(b))) is not None}
            if abs(math.fsum(ruo.values()) - ruonia) <= SPLIT_TOL_RUB:
                out = {F_RUONIA: ruo, F_BASIS: {b: (_num(kbd.get(b)) or 0.0) - ruo.get(b, 0.0)
                                                for b in [*kbd, *(b for b in ruo if b not in kbd)]}}
                for c, bs in (terms or {}).items():
                    if c not in (OFZ_CURVE, RUONIA_CURVE):  # the KBD's term holds a floater's RUONIA discounting
                        _add_terms(out, factor_of(c), bs)
                return out, {}
        return None, {F_RUONIA: ruonia, F_BASIS: basis}
    if terms:
        out: dict[str, dict[str, float]] = {}
        for c, bs in terms.items():
            _add_terms(out, factor_of(c), bs)
        return out, {}
    return None, ({factor_of(curve): linear} if linear is not None else {})


def risk_factors(risk: Any, ofz_ruonia: bool) -> dict[str, dict[str, float]]:
    """``fact.risk`` by factor. A row of an OFZ in RUONIA + basis (``extra.ofz_ruonia01``) publishes it in the
    scenarios' coordinates (``RUB OFZ`` the basis risk, ``RUB RUONIA`` RUONIA's less it, ``publish.tdm_run``): RUONIA is
    the sum of both, the basis ``RUB OFZ``, as the pages' «RUONIA + базис». Another row by its curves' factors."""
    out: dict[str, dict[str, float]] = {}
    if not isinstance(risk, dict):
        return out
    split = ofz_ruonia and isinstance(risk.get(OFZ_CURVE), dict)
    for c, bs in risk.items():
        if split and c in (OFZ_CURVE, RUONIA_CURVE):
            _add_terms(out, F_RUONIA, bs)
            if c == OFZ_CURVE:
                _add_terms(out, F_BASIS, bs)
        else:
            _add_terms(out, factor_of(c), bs)
    return out


def factor_move(move: dict[str, dict[str, float | None]], factor: str, bucket: str) -> float | None:
    """A factor's move, bp: RUONIA's curve, the basis KBD − RUONIA, ``kbd`` the KBD, another its curve."""
    def at(c: str) -> float | None:
        return (move.get(c) or {}).get(bucket)
    if factor == F_BASIS:
        k, o = at(OFZ_CURVE), at(RUONIA_CURVE)
        return None if k is None or o is None else k - o
    return at(RUONIA_CURVE if factor == F_RUONIA else OFZ_CURVE if factor == F_KBD else factor)


class Factors:
    """``/curves`` by factor (TDM#437): linear rates by term and whole, exact rates, DV01, coverage."""

    def __init__(self) -> None:
        self.linear: dict[tuple[str, str], Sum] = {}
        self.rest: dict[str, Sum] = {}
        self.exact: dict[str, Sum] = {}
        self.dv01: dict[tuple[str, str], Sum] = {}
        self.cover: dict[str, dict[str, Any]] = {}

    def _cover(self, f: str) -> dict[str, Any]:
        return self.cover.setdefault(f, {"rows": 0, "linearRows": 0, "bucketRows": 0, "dates": set()})

    def add(self, r: dict[str, Any]) -> None:
        curve, ruo, bas = r.get("curve"), _num(r.get("linearRuonia")), _num(r.get("linearBasis"))
        by_term, whole = linear_factors(curve, _num(r.get("ratesLinear")), r.get("linearCurves"), ruo, bas,
                                        r.get("ruoniaRisk"), r.get("moves"))
        exact = exact_factors(curve, _num(r.get("rates")), ruo, bas)
        touched: set[str] = set()
        for f, v in exact.items():
            self.exact.setdefault(f, Sum()).add(v)
            if v is not None:
                touched.add(f)
        for f, bs in (by_term or {}).items():
            c = self._cover(f)
            c["bucketRows"] += 1
            c["linearRows"] += 1
            touched.add(f)
            for b, v in bs.items():
                self.linear.setdefault((f, b), Sum()).add(v)
        for f, v in whole.items():
            self.rest.setdefault(f, Sum()).add(v)
            if v is not None:
                self._cover(f)["linearRows"] += 1
                touched.add(f)
        for f in touched:
            c = self._cover(f)
            c["rows"] += 1
            c["dates"].add(r["date"])
        for f, bs in risk_factors(r.get("risk"), bool(r.get("ofzRuonia"))).items():
            for b, v in bs.items():
                self.dv01.setdefault((f, b), Sum()).add(v)

    def buckets(self) -> set[str]:
        return {b for _f, b in [*self.linear, *self.dv01]}

    def ids(self) -> list[str]:
        return factor_order({f for f, _b in self.linear} | set(self.rest) | {f for f, v in self.exact.items()
                                                                             if v.n} | {f for f, _b in self.dv01})

    def result(self, order: list[str], names: dict[str, str], move: dict[str, dict[str, float | None]],
               runs: int) -> dict[str, Any]:
        ids = self.ids()

        def grid(src: dict[tuple[str, str], Sum], scale: float = 1.0) -> dict[str, dict[str, float | None]]:
            return {f: {b: (v * scale if (v := src[(f, b)].value()) is not None else None) if (f, b) in src
                        else None for b in order} for f in ids}

        def total(f: str) -> float | None:
            s = Sum()
            for (g, _b), v in self.linear.items():
                if g == f:
                    s.merge(v)
            if f in self.rest:
                s.merge(self.rest[f])
            return s.value()

        return {"factors": [{"id": f, "name": FACTOR_NAMES.get(f) or names.get(f, f)} for f in ids],
                "factorMove": {f: {b: factor_move(move, f, b) for b in order} for f in ids},
                "factorDv01": grid(self.dv01, 1 / runs) if runs else {f: dict.fromkeys(order) for f in ids},
                "factorLinear": grid(self.linear),
                "factorLinearRest": {f: self.rest[f].value() if f in self.rest else None for f in ids},
                "factorLinearTotal": {f: total(f) for f in ids},
                "factorExact": {f: self.exact[f].value() if f in self.exact else None for f in ids},
                "factorCoverage": {f: {**self._cover(f), "dates": len(self._cover(f)["dates"])} for f in ids}}


def curves(con, anchor: dict[str, Any], start: date, end: date, filters: dict[str, Any]) -> dict[str, Any]:
    scope = period_runs(con, anchor, start, end)
    period_ids = {r["run_id"] for r in scope["runs"] if not scope["separate"] or r["run_id"] != anchor["run_id"]}
    dv01: dict[tuple[str, str], Sum] = {}
    linear: dict[tuple[str, str], Sum] = {}
    linear_total: dict[str, Sum] = {}
    exact: dict[str, Sum] = {}
    seen_curves: dict[str, None] = {}
    seen_buckets: dict[str, None] = {}
    runs_with_rows: set[int] = set()
    rows = linear_rows = bucket_rows = 0
    factors = Factors()
    for r in _scan(con, scope, filters, None, CURVES_COLUMNS, "pnl_curves_rows"):
        if r["runId"] not in period_ids:
            continue
        rows += 1
        factors.add(r)
        runs_with_rows.add(r["runId"])
        own = r.get("curve") or ""
        if own:
            seen_curves[own] = None
        exact.setdefault(own, Sum()).add(r["rates"])
        linear_total.setdefault(own, Sum()).add(r["ratesLinear"])
        linear_rows += r["ratesLinear"] is not None
        for c, bs in (r.get("risk") or {}).items():
            seen_curves[c] = None
            for b, v in (bs or {}).items():
                seen_buckets[b] = None
                dv01.setdefault((c, b), Sum()).add(_num(v))
        lc = r.get("linearCurves")
        if isinstance(lc, dict):
            bucket_rows += 1
            for c, bs in lc.items():
                seen_curves[c] = None
                for b, v in (bs or {}).items():
                    seen_buckets[b] = None
                    linear.setdefault((c, b), Sum()).add(_num(v))
    shown = [r for r in scope["runs"] if r["run_id"] in period_ids]
    first, last = (shown[0], shown[-1]) if shown else (None, None)
    p0, p1 = (_points(con, first["run_id"]), _points(con, last["run_id"])) if first and last else ({}, {})
    for c in seen_curves:  # a curve's move at every pillar it has, not only where the slice has risk
        seen_buckets.update(dict.fromkeys(p1.get(c, {})))
    seen_buckets.update(dict.fromkeys(sorted(factors.buckets() - set(seen_buckets))))
    order = [b for b in RISK_BUCKETS if b in seen_buckets] + [b for b in seen_buckets if b not in RISK_BUCKETS]
    names = curve_names(con, scope["ids"])
    ids = sorted(seen_curves)
    n = len(runs_with_rows)

    def grid(src: dict[tuple[str, str], Sum], scale: float = 1.0) -> dict[str, dict[str, float | None]]:
        return {c: {b: (v * scale if (v := src[(c, b)].value()) is not None else None) if (c, b) in src else None
                    for b in order} for c in ids}

    def run_ref(r: dict[str, Any] | None) -> dict[str, Any] | None:
        return {"date": r["business_date"], "runId": r["run_id"], "prevDate": r["prev_date"]} if r else None

    move = {c: {b: curve_move(p0.get(c, {}), p1.get(c, {}), b) for b in order} for c in {*ids, OFZ_CURVE, RUONIA_CURVE}}
    return {"from": start, "to": end, "firstRun": run_ref(first), "lastRun": run_ref(last), "buckets": order,
            "curves": [{"id": c, "name": names.get(c, c)} for c in ids],
            "move": {c: move[c] for c in ids},
            "dv01": grid(dv01, 1 / n) if n else {c: dict.fromkeys(order) for c in ids},
            "linear": grid(linear),
            "linearTotal": {c: s.value() for c, s in linear_total.items()},
            "exact": {c: s.value() for c, s in exact.items()},
            "coverage": {"rows": rows, "linearRows": linear_rows, "bucketRows": bucket_rows},
            **factors.result(order, names, move, n)}


def _fmt(d: date | None) -> str:
    return f"{d:%d.%m.%Y}" if d else "—"


def position_days(rows: Iterable[dict[str, Any]], run_dates: list[date], gov: frozenset[str] = frozenset(),
                  boundary: dict[str, Any] | None = None, has_previous_run: bool = False,
                  ) -> dict[str, Any]:
    """One position's rows, by run date, with the inputs of D and D-1 and its events; ``run_dates``: the period's
    runs in order (appearance, absence and the previous run's row)."""
    index = {d: i for i, d in enumerate(run_dates)}
    rows = list(rows)
    have = {r["date"] for r in rows}
    days, ident, prev_row = [], None, None
    for r in rows:
        d = r["date"]
        i = index.get(d)
        ident = identity(r, gov)
        a, comp = components(r.get("pnl"))
        extra = _pnl_extra(r)
        prev_date = _date(a["prevDate"]) or r.get("runPrevDate")
        previous = boundary if i == 0 else (
            prev_row if (prev_row is not None and i is not None and i > 0 and prev_row["date"] == run_dates[i - 1])
            else None)
        saved = extra.get("prev") if isinstance(extra.get("prev"), dict) else None
        if saved is not None:
            source, cp, yp, dp, qp = ("prev", _num(saved.get("clean_pct")), _num(saved.get("ytm_pct")),
                                      _num(saved.get("dv01_rub")), _num(saved.get("quantity")))
        elif previous is not None:
            same = previous["quantity"] == r["quantity"]
            source, qp = "previous_row", previous["quantity"]
            cp, yp, dp = previous["clean"], previous["ytm"], previous["dv01"] if same else None
        else:
            source = cp = yp = dp = qp = None
        clean = r.get("clean")
        origin = quoted = prev_origin = prev_quoted = None
        price_chg = None
        if _bond(r):
            origin, quoted = _price_origin(r)
            if cp is not None:
                # The saved inputs can be from a different valuation than the published row.
                if previous is not None and (saved is None or (
                    previous["date"] == prev_date and previous["clean"] is not None
                    and math.isclose(cp, previous["clean"], rel_tol=0, abs_tol=0.00005)
                    and extra.get("prev_price_basis") in (None, previous.get("price_basis"))
                )):
                    prev_origin, prev_quoted = _price_origin(previous)
                elif prev_date is not None:
                    prev_origin, prev_quoted = _price_origin(
                        {"date": prev_date, "clean": cp, "price_basis": extra.get("prev_price_basis")})
                if clean is not None:
                    price_chg = clean - cp
        events = []
        if i is not None and i > 0 and run_dates[i - 1] not in have:
            events.append("позиция появилась" if not days else f"позиция снова в прогоне после {_fmt(run_dates[i - 1])}")
        if previous is not None and previous["quantity"] != r["quantity"]:
            events.append("количество изменилось")
        if r.get("noPnl"):
            events.append("нет PnL: " + no_pnl_why(r["noPnl"]))
        for what, v in (("оферта", r.get("offerDate")), ("погашение", r.get("maturity"))):
            x = _date(v)
            if x is not None and prev_date is not None and prev_date < x <= d:
                events.append(f"{what} {_fmt(x)}")
        if i is not None and i + 1 < len(run_dates) and run_dates[i + 1] not in have:
            events.append(f"позиции нет в прогоне {_fmt(run_dates[i + 1])}")
        no_pnl = r.get("noPnl")
        days.append({"date": d, "prevDate": prev_date, "runId": r["runId"], "method": a["method"], "note": a["note"],
                     "reason": a["reason"],
                     "reportFrom": _date(extra.get("report_from")),  # D-1 carried an older report (TDM#440)
                     "noPnl": {"reason": no_pnl.get("reason"), "detail": no_pnl.get("detail"),
                               "text": no_pnl_why(no_pnl)} if no_pnl else None,
                     "total": a["total"], "c": comp, "ratesLinear": _num(extra.get("rates_linear")),
                     "grossCheck": a["grossCheck"], "priceChg": price_chg,
                     "inputs": {"source": source, "cleanPrev": cp, "clean": clean, "ytmPrev": yp,
                                "priceOrigin": origin, "priceDate": quoted,
                                "prevPriceOrigin": prev_origin, "prevPriceDate": prev_quoted,
                                "ytm": r.get("ytm"), "zPrev": _num(extra.get("z0_bp")), "z": _num(extra.get("z1_bp")),
                                "dv01Prev": dp, "dv01": r.get("dv01"), "cs01": r.get("cs01"), "quantityPrev": qp,
                                "quantity": r.get("quantity"), "pv": r.get("pv")},
                     **({"yieldInputs": y} if isinstance(y := extra.get("yield_inputs"), dict) else {}),
                     "events": events})
        prev_row = r
    if not rows:
        return {"position": ident, "days": days}
    first_date = run_dates[0] if run_dates else rows[0]["date"]
    return {"position": ident, "days": days,
            "priceStart": _start_price(rows[0], first_date, boundary if first_date == rows[0]["date"] else None,
                                       has_previous_run),
            "priceEnd": _end_price(rows[-1], run_dates[-1] if run_dates else None)}


def position(con, anchor: dict[str, Any], start: date, end: date, filters: dict[str, Any],
             book: str, position_id: str) -> dict[str, Any]:
    scope = period_runs(con, anchor, start, end)
    runs = scope["runs"][:-1] if scope["separate"] else scope["runs"]
    period_ids = {r["run_id"] for r in runs}
    rows = [r for r in _scan(con, scope, filters, (book, position_id), POSITION_COLUMNS, "pnl_position_rows")
            if r["runId"] in period_ids]
    previous_date = runs[0]["prev_date"] if rows else None
    prior = _previous_rows(con, {previous_date}, (book, position_id)).get(previous_date) if previous_date else None
    return position_days(rows, [r["business_date"] for r in runs], gov_issuers(con, scope["ids"]),
                         prior.get((book, position_id)) if prior is not None else None, prior is not None)
