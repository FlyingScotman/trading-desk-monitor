"""Write an EOD run into the desk store (slice S5; 04 §3, ADR-006).

The rows are ``tdm_run.run_content``, one format for both stores: ``run_position.fact`` is
``tdm_run.position_row`` (non-finite floats as null, which jsonb cannot hold), the run log has the
same lines. The run is inserted as ``loading`` and its rows, the hash-verified core results, the
model spreads, coverage and totals are written in one transaction with it, which ends with ``complete``; on
any error the run and its rows roll back and a run of the date is written ``failed`` with the error (a process
killed in the middle leaves nothing, TDM#697). A total PnL is null, not 0,
when no position of the book has a flash PnL. The run's ``position_set_ids`` (and lineage ``positions``)
are the source of truth to reproduce its inputs; ``positions_known_at`` is only the horizon they were read at.

Funding (B1, ``funding_run``): computed on the run's content before the run row is written; its block is the
``run_reference`` kind ``funding``, its summary lineage ``funding``, its lines in the run log, a position's
``fact.extra.funding`` and the ``funding`` component of its PnL (absent, not 0, when funding is not configured or the
position has a problem). The book totals' ``pnl.funding`` sums it and ``pnl.total`` is net of it.

FX liability (``fx_liability``, OQ-04, TDM#54): computed after funding on the same content; a foreign-currency bond's
``fx_delta`` is then net of its currency OCP liability (its dirty MV at the last OCP transfer, TDM#266), the liability
is ``fact.extra.fx_liability`` and the funding block's ``fx_liability``, its FX revaluation the ``fx_funding`` (and
``fx_funding_cbr``) of the position's PnL; the book totals' ``pnl.fx_funding`` sums it and ``pnl.total`` holds it.

OCP (B2, ``ocp_run``, TDM#59): computed after the FX liability on the same content (the bonds net of it); its block is the ``run_reference`` kind
``ocp`` (the derived OCP by component, the reconciliation with the reported ``ocp``, the transfers), its summary
lineage ``ocp``, its lines in the run log, a position's ``fact.extra.ocp`` (and ``extra.ocp_transfer``). Under
``report_base_plus_day`` (TDM#531) it reads the default run of the report's date (the bonds' MV and the derivatives'
PV on it), the trades since it and the bonds' coupons from their terms, and counts the report's age on the run's
calendar.

Funding, the FX liability and the OCP each compute in a savepoint of their own (TDM#215): an SQL error inside one
rolls back only its reads and leaves its block ``failed``; the run is still published, also inside a caller's
transaction.
"""

from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from datetime import date
from functools import partial
from typing import Any

import psycopg
from psycopg.types.json import Jsonb
from rub_fixed_income import __version__ as CORE_VERSION
from rub_fixed_income import portfolio_result_to_json

from .. import __version__ as BACKEND_VERSION
from .. import logic_version, store
from ..marketdata.adapter import MarketView
from ..orchestrator import EodContext, Outcome
from ..pnl.flash import _json_safe
from ..rules.ocp import OcpItemsByLine
from ..store import PNL_COMPONENTS, PositionInputs
from ..valuation.fallback import SPREAD_EPS_BP, CarriedSpread, used_model_spreads
from . import derivatives_parallel, funding_run, fx_liability, ocp_run
from .tdm_run import RunContent, git_sha, run_content

PNL_KEYS = (*PNL_COMPONENTS, "total")
"""Run totals per book: the components sum to ``total`` (a foreign-face bond's FX revaluation is in ``fx_gross``, the
FX revaluation of its currency funding liability in ``fx_funding``, the position's funding in ``funding``: ``total`` is
net of funding)."""


SECOND_ORDER_OFF = ("вторые производные (гамма) не посчитаны: быстрый первый проход истории; риск первого порядка, "
                    "стоимость и PnL — окончательные, гамму досчитает второй проход; оценка сценария линейная")
"""The run log line of a run valued without the second derivatives (TDM#627)."""


def _finite(x: Any) -> Any:
    if isinstance(x, float):
        return x if math.isfinite(x) else None
    if isinstance(x, dict):
        return {k: _finite(v) for k, v in x.items()}
    if isinstance(x, list | tuple):
        return [_finite(v) for v in x]
    return x


def _jsonb(x: Any) -> Jsonb:
    return Jsonb(_finite(x), dumps=partial(json.dumps, ensure_ascii=False, allow_nan=False, default=str))


def publish(con: psycopg.Connection, ctx: EodContext, positions: list[tuple[str, str, Outcome]], *,
            prev: MarketView | None, run_type: str = "EOD", inputs: PositionInputs,
            carried_from: dict[str, CarriedSpread] | None = None,
            pnl_basis: dict[str, Any] | None = None, core_results: list[Any] | None = None,
            business_date: date | None = None, cut_type: str | None = None,
            unlinked_rates: list[str] | None = None, off_report: dict[str, Any] | None = None,
            intraday_trades: dict[str, Any] | None = None, second_order: bool = True,
            manual_cds_revs: dict[str, dict[str, int | None]] | None = None) -> tuple[int, str, list[str]]:
    """positions: (position_id, book_id, outcome) of ``inputs`` (``store.positions_for``); ``carried_from``:
    the carried spreads the valuation got; ``pnl_basis``: what the flash PnL is measured against
    (``desk.dayrun.pnl_basis``, lineage ``pnl_basis``); ``core_results``: core results of the run besides those its
    outcomes carry (``BookPlan.core_result``, the v3 result of the derivatives: stored next to the bonds' v2 results
    even when core valued none of its positions). Returns (run_id, status, warnings). An INTRADAY run supersedes
    nothing: the older intraday runs of its date are deleted once it is complete (``store.prune_intraday``).
    ``business_date`` / ``cut_type``: the morning run (#21), the book of ``business_date`` on the earlier close of
    ``ctx`` as cut ``prev_close``; lineage ``market_close`` names that close. ``intraday_trades``: the day's trades an
    INTRADAY run added to the book (``desk.trades.apply_intraday``, TDM#557), lineage ``intraday_trades``.
    ``off_report``: the derivatives outside the positions report (``valuation.offreport.summary``, TDM#468), lineage
    ``positions.off_report``. ``second_order``: whether the run was valued with the second derivatives (the Hessian: the
    positions' ``gamma`` and the bonds' ``convexity``); False: the first pass of the history (TDM#627) left them out, the
    run says so (lineage ``second_order``, its log) and ``gamma`` is empty, not zero: the second pass of the backfill
    makes the date's run again with them."""
    outcomes = [o for _, _, o in positions]
    results = {r.result_sha256: r for r in [*(o.core_result for o in outcomes), *(core_results or ())] if r}
    bodies = {sha: portfolio_result_to_json(r).decode() for sha, r in results.items()}  # raises unless verified
    spreads = used_model_spreads(outcomes)
    # the spreads the model prices carried: per bond the date of the run they come from and their value (TDM#660: the
    # plan of the history compares them with what that date holds now; a run's id is no key, a replaced run of the same
    # date holds the same spread)
    sources = {s.secid: {"date": c.business_date.isoformat(), "z_bp": c.z_spread_bp}
               for s in sorted(spreads, key=lambda x: x.secid)
               if (c := (carried_from or {}).get(s.secid)) and abs(c.z_spread_bp - s.z_spread_bp) <= SPREAD_EPS_BP}
    carried = len(sources)
    bd = business_date or ctx.business_date
    swaps = _unlinked_swaps(unlinked_rates)
    block = ({k: v for k, v in off_report.items() if k != "gap_trades"}
             if off_report and (off_report["trades"] or off_report["matured"] or off_report["closed"]
                                or off_report["mode"] == "include") else None)
    lineage = {
        **ctx.lineage(), "backend_version": BACKEND_VERSION, "backend_git_sha": git_sha(),
        "core_version": CORE_VERSION, "logic_version": logic_version(),
        "prev_market_snapshot_id": prev.snapshot.id if prev else None,
        "positions": {"set_ids": inputs.set_ids, "valid_dates": {b: d.isoformat() for b, d in inputs.valid_dates.items()},
                      "carried_from": {b: d.isoformat() for b, d in inputs.valid_dates.items() if d < bd},
                      "known_at": inputs.known_at.isoformat(), "private_inputs_hash": inputs.private_inputs_hash,
                      "sources": inputs.sources,
                      **({"trade_terms": inputs.trade_terms_units} if inputs.trade_terms_units else {}),
                      **({"unlinked_swap_terms": swaps} if swaps else {}),
                      **({"off_report": block} if block else {})},
        "core_results": [{"result_sha256": sha, "schema": r.schema_version, "label": r.run_id.rsplit("-", 1)[-1]}
                         for sha, r in results.items()],
        "model_spreads": {"carried": carried, "new": len(spreads) - carried},
        "carried_spread_sources": sources,
        "cut_ts": ctx.market.snapshot.doc.get("cut_ts"),
        "market_business_date": ctx.market.snapshot.business_date,  # the header shows it when older (#22)
        "pnl_basis": pnl_basis,
        "second_order": second_order,
    }
    if intraday_trades is not None:
        lineage["intraday_trades"] = intraday_trades
    if manual_cds_revs:
        lineage["manual_cds"] = manual_cds_revs
    if bd != ctx.business_date:  # the morning run (#21): the close the book of ``bd`` is valued on
        lineage["market_close"] = {"date": ctx.business_date.isoformat(), "cut_type": ctx.market.snapshot.cut_type}
    content = run_content(ctx, positions, prev, lineage, inputs)
    if not second_order:
        content.log.append(("INFO", SECOND_ORDER_OFF))
    if block and block["mode"] == "include":
        if block["trades"]:
            content.log.append(("INFO", (f"деривативы вне отчёта позиций включены настройкой: сделок {block['trades']}, "
                                         f"включено {block['included']}, оценено {block['valued']}")))
    elif block and block["excluded"]:
        books = ", ".join(f"{b} ({n})" for b, n in block["books"].items())
        content.log.append(("WARN", (f"деривативы вне отчёта позиций исключены настройкой: сделок {block['excluded']}, "
                                     f"книги {books}; не входят в риск, PnL и ОВП (Настройки, Допущения расчёта)")))
    if block and block["suspect"]:
        content.log.append(("WARN", (f"возможно, уже в отчёте позиций: сделок {block['suspect']}; не включены, "
                                     "чтобы не посчитать дважды")))
    if swaps and block is None:  # with the block the swaps are in it (no second line for the same trades)
        content.log.append(("WARN", (
            f"условия свопов и РЕПО без строки позиций: сделок {swaps['trades']}, книги "
            + ", ".join(f"{b} ({n})" for b, n in swaps["books"].items())
            + "; не оцениваются, не входят в риск и PnL (сделка после среза отчёта позиций?)")))
    funding = funding_run.compute(con, bd, prev, ctx.market, content.rows, content.reference["books"], inputs,
                                  {pid: o.terms for pid, _, o in positions if o.terms is not None})
    funding.apply(content.rows, content.reference, content.log)
    by_pid = {pid: o for pid, _, o in positions}
    bond_terms = {pid: o.terms for pid, o in by_pid.items() if o.terms is not None}
    liab = fx_liability.compute(con, bd, prev, ctx.market, content.rows, content.reference["books"], inputs,
                                bond_terms, by_pid)
    liab.apply(content.rows, content.reference, content.log, by_pid)
    ocp_rows = [*content.rows, *({"position_id": pid, "book_id": book,
                                 "extra": {"ocp_unconfirmed": o.ocp_unconfirmed}}
                                for pid, book, o in positions if o.valuation is None and o.ocp_unconfirmed)]
    ocp = ocp_run.compute(con, bd, ctx.market, ocp_rows, content.reference, inputs, terms=bond_terms,
                          calendar=ctx.calendar, off_report=off_report, prev=prev)
    ocp.apply(content.rows, content.reference, content.log)
    try:  # a diagnostic: its failure is said in the run log, the run goes on without the block
        parallel = derivatives_parallel.compare(positions, inputs.extra, inputs.trade_terms)
        line = derivatives_parallel.log_line(parallel)
    except Exception as e:  # noqa: BLE001
        why = f"деривативы, ядро и отчёт параллельно: сравнение не построено ({type(e).__name__}: {e})"
        content.log.append(("WARN", why))
    else:
        content.reference[derivatives_parallel.KIND] = parallel
        if line:
            content.log.append(line)
    lineage["funding"] = funding.lineage()
    lineage["fx_liability"] = liab.lineage()
    lineage["ocp"] = ocp.lineage()
    insert = (
        "INSERT INTO run (run_type, business_date, prev_date, cut_type, supersedes_run_id, market_snapshot_id,"
        " static_snapshot_id, prev_market_snapshot_id, private_inputs_hash, position_set_ids, positions_known_at,"
        " core_version, backend_version, backend_git_sha, lineage, cut_ts, prev_cut_type)"
        " VALUES (%(type)s, %(bd)s, %(prev)s, %(cut)s,"
        " (SELECT max(run_id) FROM run WHERE business_date = %(bd)s AND run_type = %(type)s AND %(type)s <> 'INTRADAY'"
        "  AND (cut_type = %(cut)s OR %(cut)s = 'eod_final')"  # a final run supersedes the preliminary one (04 §3)
        "  AND status = 'complete'), %(m)s, %(s)s, %(pm)s, %(h)s, %(ids)s, %(known)s, %(core)s, %(be)s, %(sha)s,"
        " %(lineage)s, %(cut_ts)s, %(pcut)s) RETURNING run_id")
    args = {"type": run_type, "bd": bd, "prev": prev.business_date if prev else None,
            "cut_ts": lineage["cut_ts"], "pcut": prev.snapshot.cut_type if prev else None,
            "cut": cut_type or ctx.market.snapshot.cut_type, "m": ctx.market.snapshot.id, "s": ctx.static.snapshot.id,
            "pm": lineage["prev_market_snapshot_id"], "h": inputs.private_inputs_hash, "ids": inputs.set_ids,
            "known": inputs.known_at, "core": CORE_VERSION, "be": BACKEND_VERSION, "sha": lineage["backend_git_sha"],
            "lineage": _jsonb(lineage)}
    run_id = None
    try:
        # The run's row is written in the transaction of its rows, not before it (TDM#697): a process killed in the middle
        # of its publication (the pool's, when a process of it dies: ``desk.parallel``) leaves no ``loading`` run of the
        # date behind, which the store could neither complete nor delete (runs are immutable, ``desk_run_frozen``) and
        # the date run again would stand beside as a second run of it, for an hour until it is reaped as failed.
        with con.transaction(), con.cursor() as cur:
            run_id = cur.execute(insert, args).fetchone()[0]
            _write(cur, run_id, positions, inputs, content, bodies, results, spreads, funding.pnl_funding, ocp.items)
    except Exception as e:
        if run_id is None:  # the row itself was not written: nothing to mark
            raise
        # the rows and the run went back together: the failure is a run of its own (``failed``, with the error)
        with con.transaction():  # one step: a process killed between the three leaves no ``loading`` run either
            run_id = con.execute(insert, args).fetchone()[0]
            con.execute("UPDATE run SET status = 'failed', error = %s WHERE run_id = %s",
                        (f"{type(e).__name__}: {e}"[:4000], run_id))
            store.run_event(con, "run.failed", [run_id])
        raise
    return run_id, "complete", [m for level, m in content.log if level == "WARN"]


def _unlinked_swaps(keys: list[str] | None) -> dict[str, Any] | None:
    """``{"trades": n, "books": {book: n}}`` of the ``book|trade_id`` keys (TDM#468), None without."""
    if not keys:
        return None
    books = Counter(k.partition("|")[0] for k in set(keys))
    return {"trades": sum(books.values()), "books": dict(sorted(books.items()))}


def _write(cur: psycopg.Cursor, run_id: int, positions: list[tuple[str, str, Outcome]], inputs: PositionInputs,
           content: RunContent, bodies: dict[str, str], results: dict[str, Any], spreads: list[CarriedSpread],
           pnl_funding: dict[str, float], ocp_items: OcpItemsByLine) -> None:
    qty = {pid: q for pid, _, _, q in inputs.rows}
    facts = {r["position_id"]: _finite(r) for r in content.rows}
    coverage: dict[str, Counter[str]] = defaultdict(Counter)
    totals: dict[str, dict[str, Any]] = defaultdict(lambda: {"pv_rub": 0.0, "dv01_rub": 0.0, "cs01_rub": 0.0,
                                                             "pnl": dict.fromkeys(PNL_KEYS)})
    rows = []
    for i, (pid, book, o) in enumerate(positions):
        v, f = o.valuation, facts.get(pid)
        why = f"{o.reason}{': ' + o.detail if o.detail else ''}" if o.reason else None
        pv, dv01, cs01 = (f["mv_rub"], f["dv01"], f["cs01"]) if f else (None, None, None)
        # TDM#460: an impossible risk (extra.risk_problem, TDM#170) is in no book's DV01 or CS01; its MV and PnL are
        sums = (pv, None, None) if f and (f.get("extra") or {}).get("risk_problem") else (pv, dv01, cs01)
        fund = pnl_funding.get(pid) if o.pnl else None
        pnl = {**o.pnl.as_tdm(), **({"funding": fund} if fund is not None else {}), "extra": o.pnl.extra()} \
            if o.pnl else None
        q = v.quantity if v and o.terms else qty.get(pid)  # a bond given by face: the number of bonds valued
        rows.append((run_id, pid, i, book, o.secid, q, v.quality if v else None, why, pv, dv01, cs01,
                     _jsonb(f) if f else None, _jsonb(pnl) if pnl else None,
                     _jsonb({"reason": o.no_pnl.reason, "detail": o.no_pnl.detail,
                             **(_json_safe(o.trades) if o.trades else {})}) if o.no_pnl else None))
        for b in (book, "_total"):
            coverage[b][v.quality if v else "not_valued"] += 1
            coverage[b]["not_valued"] += 0
            t = totals[b]
            for k, x in zip(("pv_rub", "dv01_rub", "cs01_rub"), sums):
                t[k] += x or 0.0
            if o.pnl:
                for k in PNL_KEYS:
                    if k == "funding":
                        if fund is not None:
                            t["pnl"][k] = (t["pnl"][k] or 0.0) + fund
                        continue
                    v_k = getattr(o.pnl, k, None)
                    if v_k is None and k in ("carry", "rolldown", "yield_move"):
                        continue
                    # the total net of the position's funding and with its liability's FX revaluation
                    net = (fund or 0.0) + getattr(o.pnl, "fx_funding", 0.0) if k == "total" else 0.0
                    t["pnl"][k] = (t["pnl"][k] or 0.0) + (v_k or 0.0) + net
    cur.executemany("INSERT INTO run_position (run_id, position_id, ord, book_id, secid, quantity, quality, reason, pv_rub,"
                    " dv01_rub, cs01_rub, fact, pnl, no_pnl) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                    rows)
    cur.executemany("INSERT INTO run_reference (run_id, kind, data) VALUES (%s, %s, %s)",
                    [(run_id, k, _jsonb(v)) for k, v in content.reference.items()])  # REFERENCE_KINDS + funding
    ocp_rows = []
    for line_no, parts in ocp_items.items():
        for part, items in parts.items():
            for seq, item in enumerate(items):
                ref = item.get("position_id") or item.get("trade_id") or item.get("set_id") or item.get("key")
                ocp_rows.append((run_id, line_no, part, seq, str(ref) if ref is not None else None,
                                 item.get("book_id"), float(item["amount"]), _jsonb(item)))
    if ocp_rows:
        cur.executemany("INSERT INTO run_ocp_item (run_id, line_no, part, seq, ref, book_id, amount, item)"
                        " VALUES (%s, %s, %s, %s, %s, %s, %s, %s)", ocp_rows)
    cur.executemany("INSERT INTO run_log (run_id, seq, level, message) VALUES (%s, %s, %s, %s)",
                    [(run_id, i, level, m) for i, (level, m) in enumerate(content.log, 1)])
    cur.executemany("INSERT INTO run_core_result (run_id, result_sha256, label, body) VALUES (%s, %s, %s, %s)",
                    [(run_id, sha, r.run_id.rsplit("-", 1)[-1], bodies[sha]) for sha, r in results.items()])
    cur.executemany("INSERT INTO model_spread (run_id, secid, business_date, z_spread_bp, source) "
                    "VALUES (%s, %s, %s, %s, %s)",
                    [(run_id, s.secid, s.business_date, s.z_spread_bp, s.source) for s in spreads])
    cur.execute("UPDATE run SET status = 'complete', completed_at = now(), coverage = %s, totals = %s "
                "WHERE run_id = %s", (_jsonb(coverage), _jsonb(totals), run_id))
    store.run_event(cur, "run.published", [run_id])
