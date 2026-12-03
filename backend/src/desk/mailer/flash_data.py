"""Assemble the Flash PnL email from the same published values as the desk pages."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime
from typing import Any

from .. import __version__
from ..api import concepts, pnl_mtd, pnl_period
from ..api.alias_routes import aliases_by_isin
from ..api.pnl_checks import QUALITY_TEXT
from ..api.pnl_history import Sum, rows_query
from ..api.runs import resolve_run, risk_notes, run_slice
from ..api.series_cache import SeriesCache
from ..pnl.reasons import RUN_NO_POSITION_PNL, RUN_NO_PREV_MARKET, no_pnl_text
from ..publish import funding_run, summary
from ..store import CUT_LABELS, MSK
from .flash_settings import from_doc, safe_public_url

Row = dict[str, Any]
FACTOR_LABELS = {
    "carry": "Кэрри", "funding": "Фондирование", "rates": "Ставки", "spread": "Спред",
    "yield_move": "Доходность (без кривой)", "fx": "FX (нетто ОВП)", "trading": "Сделки", "other": "Прочее",
}
BADGES = {"eod_final": "EOD FINAL", "eod_preliminary": "PRELIM", "intraday": "INTRADAY",
          "prev_close": "УТРЕННИЙ СРЕЗ"}
BUCKETS = ("1Y", "3Y", "5Y", "10Y")
CURRENCIES = ("USD", "EUR", "CNY")


def _aggregate(values) -> float | None:
    total = Sum()
    for value in values:
        total.add(value)
    return total.value()


def _run_info(run: Row, cut: Row) -> Row:
    return {"id": run["run_id"], "label": cut["slice"], "date": run["business_date"].isoformat()}


def _msk(ts: datetime | None) -> str | None:
    return ts.astimezone(MSK).isoformat(timespec="seconds") if ts else None


def _envelope(kind: str, day: date, cfg: Row) -> Row:
    return {"kind": kind, "date": day.isoformat(), "run": None, "warnings": [],
            "subject_prefix": cfg["subject_prefix"], "subject_include_pnl": cfg["subject_include_pnl"],
            "footer": {"version": __version__, "generated_at": _msk(datetime.now(MSK)),
                       "public_url": safe_public_url(cfg["public_url"])}}


def build_notice(con, report_date: date, reason: str, *, latest_run: Row | None = None, cfg: Row | None = None) -> Row:
    """No PnL run for the date. Give the latest run's context, without its PnL."""
    data = _envelope("notice", report_date, from_doc(cfg))
    latest = latest_run if latest_run is not None else resolve_run(con)
    data["reason"] = reason
    data["latest_run"] = None if latest is None else {
        **_run_info(latest, run_slice(latest)), "completed_at": _msk(latest.get("completed_at")),
    }
    return data


def _daily(positions: list[Row]) -> dict[str, Sum]:
    sums = {k: Sum() for k in (*summary.PNL, "total", "net_carry")}
    for row in positions:
        if (p := row["factors"]) is None:
            continue
        for key, value in p.items():
            sums[key].add(value)
        # As in run_summary.netCarry, include only positions that have both terms.
        if p["carry"] is not None and p["funding"] is not None:
            sums["net_carry"].add(p["carry"] + p["funding"])
    return sums


def _books(rows: list[Row], period: dict[tuple[str, str], pnl_mtd.Acc], refs: list[Row]) -> list[Row]:
    positions, history = defaultdict(list), defaultdict(list)
    meta = {r["book_id"]: (r.get("name"), r.get("entity")) for r in refs}
    for r in rows:
        positions[r["book"]].append(r)
        meta.setdefault(r["book"], (r["bookName"], r["entity"]))
    for (book, _), acc in period.items():
        if acc.mtd.n or acc.ytd.n:
            history[book].append(acc)
            meta.setdefault(book, (acc.row.get("bookName"), acc.row.get("entity")))
    books = []
    for book in positions.keys() | history.keys():
        name, entity = meta[book]
        book_rows = positions[book]
        daily = _daily(book_rows)
        books.append({"id": book, "name": name or book, "entity": entity or "—", "day": daily["total"].value(),
                      "mtd": _aggregate(x.mtd.value() for x in history[book]),
                      "ytd": _aggregate(x.ytd.value() for x in history[book]),
                      "factor_missing": {k: len(book_rows) - daily[k].n for k in ("carry", "funding")},
                      "factors": {k: s.value() for k, s in daily.items() if k in summary.PNL}})
    return sorted(books, key=lambda b: (b["day"] is None, -abs(b["day"] or 0), b["id"]))


def _rates(con, rid: int, rows: list[Row]) -> list[Row]:
    curves: dict[str, Sum] = defaultdict(Sum)
    convexity = Sum()
    for row in rows:
        if row["factors"] is None:
            continue
        q = row["pnl"]
        extra = q.get("extra") or {}
        for key, value in pnl_period.exact_factors(
            row["curve"], q.get("rates"), extra.get("rates_linear_ruonia"), extra.get("rates_linear_basis")
        ).items():
            if value is not None:
                curves[key].add(value)
        convexity.add(q.get("convexity"))
    names = pnl_period.curve_names(con, [rid]) if curves else {}
    out = [{"id": k, "label": pnl_period.FACTOR_NAMES.get(k, names.get(k, k)), "day": curves[k].value()}
           for k in pnl_period.factor_order(curves)]
    if convexity.value():
        out.append({"id": "convexity", "label": "Выпуклость", "day": convexity.value()})
    return out


def _funding(block: Row, selected: list[str]) -> Row:
    status = block.get("status", funding_run.NOT_COMPUTED)
    values = block.get("totals") or {}
    problems = block.get("problems") or []
    keys = ("total", "in_positions", "book_level")
    if selected:
        by_book = block.get("by_book") or {}
        values = {k: _aggregate(by_book[b].get(k) for b in selected if b in by_book) for k in keys}
        problems = [r for r in problems if r.get("book_id") in selected or not r.get("book_id")]
    return {"status": status, "text": funding_run.STATUS_TEXT.get(status, funding_run.STATUS_TEXT[funding_run.NOT_COMPUTED]),
            "totals": {k: values.get(k) if status == funding_run.COMPUTED else None for k in keys},
            "problems": len(problems)}


def _market(ref: Row) -> Row:
    curves = []
    for curve in ref.get("curves", []):
        cid = curve["curve_id"]
        if cid not in ("RUB OFZ", "RUB RUONIA", "RUB KEY", *CURRENCIES) and curve.get("ccy") not in CURRENCIES:
            continue
        moves = {point["bucket"]: point.get("move_bp") for point in curve["points"]}
        if any(moves.get(b) is not None for b in BUCKETS):
            curves.append({"id": cid, "label": curve.get("name") or cid, "moves": {b: moves.get(b) for b in BUCKETS}})
    fx = {r["ccy"]: r for r in ref.get("fx", []) if r.get("rate") is not None}
    indices = {r["index_name"]: r["value"] for r in ref.get("indices", []) if r.get("value") is not None}
    return {"curves": curves,
            "fx": [{k: fx[c].get(k) for k in ("ccy", "rate", "move_pct", "rate_source")} for c in CURRENCIES if c in fx],
            "indices": [{"label": k, "value": indices[k]} for k in ("КС", "RUONIA") if k in indices]}


def _top(con, run: Row, previous: Row | None, rows: list[Row], cfg: Row) -> Row:
    n = cfg["top_n"]
    out: Row = {"limit": n, "gainers": [], "losers": []}
    if not n:
        return out
    eligible = [r for r in rows if r["factors"] is not None and
                abs(r["factors"]["total"]) >= cfg["min_abs_pnl_rub"] and r["factors"]["total"] != 0]
    eligible.sort(key=lambda r: (-abs(r["factors"]["total"]), r["book"], r["positionId"]))
    leaders = [r for r in eligible if r["factors"]["total"] > 0][:n]
    losers = [r for r in eligible if r["factors"]["total"] < 0][:n]
    names = aliases_by_isin(con, [r.get("isin") for r in leaders + losers])
    out["eligible"] = len(eligible)
    cur, prev = {}, {}
    if previous is not None and previous["business_date"] == run["prev_date"] and (leaders or losers):
        rid, pid = run["run_id"], previous["run_id"]
        sums = concepts.summaries(con, [rid, pid], pids=[r["positionId"] for r in leaders + losers])
        cur, prev = sums[rid]["pos"], sums[pid]["pos"]

    def position(r: Row) -> Row:
        pos = r["positionId"]
        p = r["factors"]
        dominant = max((k for k in summary.PNL if p[k] is not None), key=lambda k: abs(p[k]))
        before, now = prev.get(pos), cur.get(pos)
        prices = [before[6], now[6]] if before and now and before[6] is not None and now[6] is not None else None
        spread = now[7] - before[7] if before and now and before[7] is not None and now[7] is not None else None
        return {"id": pos, "instrument": r["instrument"], "name": names.get(r.get("isin")) or r["name"],
                "issuer": r["issuer"],
                "book": r["book"], "book_name": r["bookName"] or r["book"], "day": p["total"],
                "factor": dominant, "factor_label": FACTOR_LABELS[dominant], "factor_day": p[dominant],
                "prices": prices, "spread_change_bp": spread}

    out["gainers"] = [position(r) for r in leaders]
    out["losers"] = [position(r) for r in losers]
    return out


def _warnings(run: Row, data: Row, selected: list[str], known: set[str]) -> list[str]:
    out = []
    if data["cut_type"] in ("intraday", "eod_preliminary", "prev_close"):
        out.append(data["run"]["label"])
    if data["pnl_basis"]["label"]:
        out.append(data["pnl_basis"]["label"])
    n, m = data["coverage"]["with_pnl"], data["coverage"]["positions"]
    if n < m:
        out.append(f"PnL есть у {n} из {m} позиций.")
    coverage = run.get("coverage") or {}
    counts = Counter(coverage.get("_total") or {}) if not selected else Counter()
    for book in selected:
        counts.update(coverage.get(book) or {})
    for k in ("stale_price", "model_price", "par_proxy", "reported_value", "not_valued"):
        if counts[k]:
            label = QUALITY_TEXT.get(k, "не оценено")
            out.append(f"{label}: {counts[k]}")
    out.extend(n["text"] for n in risk_notes(run))
    funding = data["funding"]
    if funding["status"] != funding_run.COMPUTED:
        out.append(funding["text"])
    elif funding["problems"]:
        out.append(f'Проблемы с фондированием: {funding["problems"]}.')
    if data["coverage"]["fx_partial"]:
        out.append(f'FX неполный: {data["coverage"]["fx_partial"]} поз. с одной частью FX.')
    for period, separate in data["period_separate"].items():
        if separate:
            out.append(f"Срез показан отдельно и не вошёл в {period.upper()}: его интервал PnL пересекается с закрытием.")
    if selected:
        out.append("В письме книги: " + ", ".join(selected))
        if unknown := [b for b in selected if b not in known]:
            out.append("Не найдены в прогоне: " + ", ".join(unknown))
    return out


def build(con, run: Row, cfg: Row, cache: SeriesCache | None = None) -> Row:
    """Build a JSON-compatible report for a complete run. The store connection is read-only."""
    rid, day = run["run_id"], run["business_date"]
    cut = run_slice(run)
    ctype = cut["cutType"]
    badge = BADGES.get(ctype, CUT_LABELS.get(ctype, "Срез"))
    if ctype == "intraday" and run["cut_ts"]:
        badge += f' {run["cut_ts"].astimezone(MSK):%H:%M} МСК'
    ref = {r["kind"]: r["data"] for r in con.execute(
        "SELECT kind, data FROM run_reference WHERE run_id = %s AND kind = ANY(%s)",
        (rid, ["books", "curves", "fx", "indices", "funding"]))}
    selected = list(dict.fromkeys(cfg["books"]))
    sql, args = rows_query({"books": selected}, None, "p.pnl, p.fact->>'spread_curve' AS curve")
    rows = con.execute(sql + ' ORDER BY "positionId"', args | {"ids": [rid]}).fetchall()
    for r in rows:
        r["factors"] = summary.pnl_factors(r["pnl"]) if run["prev_date"] and ctype != "prev_close" else None
    daily = _daily(rows)
    total = daily["total"].value()

    acc = pnl_mtd.totals(con, run, day, cache.period if cache is not None else None)
    period = {k: x for k, x in acc["positions"].items() if not selected or k[0] in selected}
    runs = concepts._runs(con, run)
    periods, period_warnings = concepts._periods(con, day, [r["business_date"].isoformat() for r in runs])
    funding = _funding(ref.get("funding") or {}, selected)
    reason = None
    if ctype == "prev_close":
        reason = "Утренний прогон на закрытии предыдущего дня."
    elif run["prev_date"] is None:
        reason = no_pnl_text(RUN_NO_PREV_MARKET)
    elif total is None:
        reason = no_pnl_text(RUN_NO_POSITION_PNL)

    factors = {}
    for key, label in FACTOR_LABELS.items():
        s = daily[key]
        value = s.value()
        factors[key] = {"label": label, "day": value, "share_pct": value / abs(total) * 100 if value is not None
                        and total else None, "missing": len(rows) - s.n, "positions": len(rows),
                        "mtd": _aggregate(p.parts[key].value() for p in period.values()),
                        "reason": (funding["text"] if key == "funding" and funding["status"] != funding_run.COMPUTED
                                   else reason or "не посчитано") if value is None else None}
    data = _envelope("report", day, cfg)
    data.update(run=_run_info(run, cut), cut_type=ctype, badge=badge, cut=cut,
                cut_label=cut["slice"].split(" · ", 1)[-1],
                completed_at=_msk(run.get("completed_at")),
                pnl_basis={"label": cut["pnlBasis"], "prev_date": run["prev_date"].isoformat() if run["prev_date"]
                           else None, "prev_cut_type": cut["prevCutType"]},
                reason=reason, selected_books=selected, periods=periods, period_separate=acc["separate"],
                totals={"day": total, "mtd": _aggregate(x.mtd.value() for x in period.values()),
                        "ytd": _aggregate(x.ytd.value() for x in period.values()),
                        "net_carry": daily["net_carry"].value(), "net_carry_missing": len(rows) - daily["net_carry"].n},
                coverage={"positions": len(rows), "with_pnl": daily["total"].n,
                          "fx_partial": sum(summary.fx_partial(r["pnl"]) for r in rows if r["factors"] is not None)},
                factors=factors, show_yield_move=any(r["factors"] and r["factors"]["yield_move"] not in (0, None)
                                                    for r in rows) or factors["yield_move"]["mtd"] not in (0, None),
                carry_parts={k: _aggregate(r["pnl"].get(k) for r in rows if r["factors"] is not None)
                             for k in summary.PNL["carry"]},
                rates=_rates(con, rid, rows), funding=funding, books=_books(rows, period, ref.get("books", [])),
                top=_top(con, run, runs[-2] if len(runs) > 1 else None, rows, cfg), market=_market(ref))
    known = {b["book_id"] for b in ref.get("books", [])} | {r["book"] for r in rows}
    data["warnings"] = _warnings(run, data, selected, known) + period_warnings
    return data
