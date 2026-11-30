"""The T2 scenario result: exact repricing of a stored run by core, beside the T1 Taylor (S6 §4).

``reprice_run`` (no DB) rebuilds the run's context from its own market snapshot and reprices its exact
and assumed positions through core ``value_portfolio`` scenarios, one ``value`` call per distinct own
spread shock (core takes one spread shift per scenario). A position is covered when its base PV
reproduces the run's within ``BASE_TOLERANCE_RUB`` and core repriced it; its residual is exact minus
the Taylor total the browser shows. Fallback rungs and rows without a bond (an FX forward, ``assumed``) have no
cashflows: they stay Taylor only, with ``code`` = their quality. ``blended`` = exact of the covered positions + Taylor of the rest.

Curves: ``RUB RUONIA`` and ``RUB KEY`` shift OIS and KRS quotes respectively. Core recalibrates the key-rate curve
on the shocked RUONIA, matching the Taylor factors. ``RUB OFZ`` is
the KBD's par yields. An OFZ on the KBD of a run in RUONIA + basis (``valuation.bonds.OFZ_SCHEME``, TDM#213) moves by
RUONIA's shift and by the basis ``RUB OFZ - RUB RUONIA`` (core's basis ID, ``OFZ_BASIS_ID``; core refuses a name of the
KBD for it): with RUONIA held that is the KBD's move itself, and a move of all rates alike moves RUONIA with the basis
held, as its published risk says (``bonds.ofz_levels``). The unnamed shock of ``RUB OFZ`` reaches only a bond on the KBD
without that scheme (a date without RUONIA, a run of 0.2.6). Every other curve of the run is named, by its published
curve's shifts or by zeros (TDM#220: core gives the unnamed shock to every curve not named, so a «RUB OFZ»-only
scenario moved a CNY bond's XCCY curve and the FX legs' foreign curves, which the Taylor does not move). A foreign
curve core values on (``curves.fx``: ``CNY FX``, ``CNY XCCY``, ``USD UST``; its core ID is its published name) moves by
its name: a foreign bond's discount curve, an FX derivative's foreign leg. A currency's curve without points (``USD``, a
duration proxy, ``bonds.ccy_curve``) has no core curve; only Taylor positions carry risk on it.

FX derivatives valued by core from their terms (``valuation.derivatives``) are repriced from the legs the run published
(``extra.legs``), with the curves, the FX moves (``fx``) and the FX basis shifts (``basis``: ``FXBASIS|<ccy>``, bp; the
Taylor has no basis factor, so its effect is all in the residual) on the run's market and the FX settings' defaults
(a run made with other FX settings may not reproduce its base PV: ``base_mismatch``, Taylor only).

FX is net of a foreign-currency bond's funding liability (TDM#249): the bond is repriced gross by core and its
liability (``extra.fx_liability``) moves by the same FX shock (``liability_pnl``), as the Taylor's net ``fx_delta``.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import replace
from typing import Any

from rub_fixed_income import RISK_BUCKETS, BondScenario, PortfolioScenario

from ..curves.fx import BOND_DISCOUNT_CURVES
from ..curves.rates import KEY_RATE_CURVE_ID, KEY_RATE_QUOTE_UNIT, RUONIA_OIS_CURVE_ID
from ..marketdata.bundle import SnapshotDir
from ..orchestrator import EodContext, foreign_bond_curves, prepare, value
from ..valuation import derivatives as dv
from ..valuation.bonds import OFZ_BASIS_ID, OFZ_CURVE, OFZ_SCHEME_P, RISK_CURVES, BondValuation
from .definition import DefinitionError, definition_hash, normalize, own_spread_shock
from .taylor import PARTS, risk_payload, run_taylor

METHOD = "desk-scenario-exact-v4"
"""v4: linked KRS quote shocks. v3 (TDM#213, #220): an OFZ on the KBD moves by RUONIA and the basis
``RUB OFZ - RUB RUONIA``, every curve of the run is
named (a foreign curve no longer takes the ``RUB OFZ`` shock); v2 (R8): each curve moves only by its own shifts; v1
moved a floater's projection curve with the KBD."""
BASE_TOLERANCE_RUB = 1.0
REPRICED = ("exact", "assumed")
CTX_CACHE_SIZE = 2
NAMED_CURVES = tuple((core, published) for core, published in RISK_CURVES.items() if published != OFZ_CURVE)
"""(core curve ID, published curve) moved by name; the KBD is the shock's own curve (a bond whose discount curve
is named moves it by its name)."""
KBD_SHORT_BUCKETS = ("1M", "3M", "6M")
"""The KBD's buckets without an instrument (``rub_ofz_kbd_v3``, par yields 1Y-20Y+): core 0.38 refuses a scenario whose
shift there is neither 0 nor the 1Y shift (``InvalidTerms``; 0.37 dropped it), so ``kbd_shock`` sets them to 0."""


def kbd_shock(shifts: tuple[float, ...]) -> tuple[float, ...]:
    """``RUB OFZ`` shifts as core takes them on the KBD: 1M-6M set to 0, 1Y and beyond as given. Below 1Y the KBD's
    par overlay follows the 1Y shift whatever they are, and the Taylor has no KBD risk there, so the scenario means the
    same."""
    return tuple(0.0 if b in KBD_SHORT_BUCKETS else x for b, x in zip(RISK_BUCKETS, shifts))


def core_scenario(name: str, norm: Mapping[str, Any], ds: float, core_curves: Iterable[str] = ()
                  ) -> PortfolioScenario:
    """The core scenario of a normalized definition for an own spread shock ``ds``: every curve core values with
    moves by its published curve's shifts only (0 when the definition has none); ``RUB OFZ`` (the KBD) without its
    1M-6M shifts (``kbd_shock``), as the unnamed shock; the OFZ basis (``OFZ_BASIS_ID``) by ``RUB OFZ - RUB RUONIA``
    (``kbd_shock``: the basis has no risk below 1Y either). ``core_curves``: the core curve IDs of the run's markets,
    each named (TDM#220), so the unnamed shock reaches the KBD alone."""
    curves, zero = norm.get("curves", {}), (0.0,) * len(RISK_BUCKETS)
    rub = {c for _, c in NAMED_CURVES} | {OFZ_CURVE}
    ofz, ruonia = tuple(curves.get(OFZ_CURVE, zero)), tuple(curves.get(RISK_CURVES[RUONIA_OIS_CURVE_ID], zero))
    named = {core: tuple(curves.get(c, zero)) for core, c in NAMED_CURVES}
    for core in core_curves:
        if core not in named and core not in RISK_CURVES:
            named[core] = tuple(curves.get(core, zero))
    # a foreign curve's core ID is its published name (curves.fx: CNY FX, CNY XCCY, USD UST); a currency's curve
    # without points (USD: a duration proxy) has no core curve, and core ignores a shift of a curve it does not have
    named.update((c, tuple(v)) for c, v in curves.items() if c not in rub)
    named[OFZ_BASIS_ID] = kbd_shock(tuple(o - r for o, r in zip(ofz, ruonia)))
    return PortfolioScenario(name=name, shock=BondScenario(kbd_shock(ofz), ds),
                             fx_shocks_pct=tuple(norm.get("fx", {}).items()),
                             curve_shifts_bp=tuple(named.items()),
                             basis_shifts_bp=tuple((f"FXBASIS|{c}", bp) for c, bp in norm.get("basis", {}).items()))


def liability_pnl(fact: Mapping[str, Any], norm: Mapping[str, Any]) -> float:
    """The FX shock's PnL on a foreign-currency bond's funding liability (``extra.fx_liability``, TDM#54, TDM#249): its
    amount in the currency (negative: the desk owes it) x the run's rate x the shock. Scenarios take FX net of the
    funding, as the OCP and the flash PnL (``fx_gross + fx_funding``): the Taylor's ``FX|ccy`` reads the row's
    ``fx_delta``, net of the liability since #248, so the exact repricing of the bond (gross: core values the bond
    alone) adds the liability's own move to match. 0 without a computed liability or a shock of its currency."""
    ex = fact.get("extra") or {}
    lb = ex.get("fx_liability") or {}
    shock = (norm.get("fx") or {}).get(lb.get("ccy"))
    rate = ex.get("fx_rate")
    if lb.get("state") != "computed" or not lb.get("amount_ccy") or not shock or not rate:
        return 0.0
    return lb["amount_ccy"] * rate * shock / 100.0


def run_curves(ctx: EodContext) -> tuple[str, ...]:
    """The core curve IDs of a run's markets (its bonds' and its FX products' and swaps'), sorted: what
    ``core_scenario`` names."""
    return tuple(sorted(c.curve_id for c in ctx.fx_risk_market.curves))


def require_curve_units(lineage: Mapping[str, Any] | None) -> None:
    units = (lineage or {}).get("curve_units") or {}
    if units.get(RISK_CURVES[KEY_RATE_CURVE_ID]) != KEY_RATE_QUOTE_UNIT:
        raise DefinitionError("Прогон сделан до перехода на котировки свопов КС (расчёт v43). "
                              "Пересчитайте прогон перед запуском точного сценария.")


def _context(snapshots: SnapshotDir, run: Mapping[str, Any], ctx_cache: dict | None,
             fixings: Any = None) -> EodContext:
    """The run's context on its own snapshot, with its risk in the unit the run's was (``quote_curve_risk`` of its
    lineage, issue #171: a curve the run took in its quotes is shifted in its quotes, as its Taylor factors) and its OFZ
    in the run's scheme (``ofz_scheme`` of its lineage: ``kbd_par``, a run of 0.2.6, on the KBD alone)."""
    if ctx_cache is not None and run["run_id"] in ctx_cache:
        return ctx_cache[run["run_id"]]
    # the run's cut with the stored fixings history, as the run had it (TDM#590): a floater or a swap whose period
    # began before the cut's window reprices on the same fixings
    ctx = prepare(snapshots, str(run["business_date"]), run["cut_type"], market_snapshot_id=run["market_snapshot_id"],
                  fixings=fixings)
    if run.get("quote_curve_risk"):
        ctx = replace(ctx, quote_curve_risk=True)
    if run.get("ofz_scheme") == OFZ_SCHEME_P:  # a run of 0.2.6: its OFZ on the KBD alone, as its Taylor (TDM#213)
        ctx = replace(ctx, ofz_basis=False)
    if ctx_cache is not None:
        # shortcut: at most CTX_CACHE_SIZE prepared runs, oldest out; upgrade to an LRU sized by memory when
        # the worker serves many runs at once.
        ctx_cache[run["run_id"]] = ctx
        while len(ctx_cache) > CTX_CACHE_SIZE:
            del ctx_cache[next(iter(ctx_cache))]
    return ctx


def reprice_run(snapshots: SnapshotDir, run: Mapping[str, Any], rows: list[Mapping[str, Any]],
                reference: Mapping[str, list], definition: Mapping[str, Any],
                ctx_cache: dict | None = None, fixings: Any = None) -> dict[str, Any]:
    """``run``: ``run_id``, ``business_date`` (a date), ``cut_type``, ``market_snapshot_id`` (and ``quote_curve_risk``,
    the run's lineage flag: absent is off; ``ofz_scheme``, its lineage's: absent is today's; ``lineage.curve_units``
    for the KRS quote unit); ``rows``:
    ``run_position`` dicts (``position_id``, ``book_id``, ``secid``, ``quantity``, ``quality``, ``pv_rub``,
    ``fact``); ``reference``: ``run_reference`` data by kind; ``fixings``: the stored fixings history
    (``marketdata.fixing_history``) the run's cut is filled from, as the run's. Raises ``DefinitionError`` on a bad definition,
    ``SnapshotError`` when the run's snapshots are not in ``snapshots``. Returns the result JSON."""
    require_curve_units(run.get("lineage"))
    payload = risk_payload(run, rows, reference)
    norm = normalize(definition, payload["curves"])
    h = definition_hash(norm)
    taylor = run_taylor(payload, norm)
    qty = {r["position_id"]: r["quantity"] for r in rows}
    exact: dict[str, float] = {}
    code: dict[str, str] = {}
    groups: dict[float, list[Mapping[str, Any]]] = {}
    facts = {r["position_id"]: r.get("fact") or {} for r in rows}
    fx_reqs: list[dv.Request] = []
    for p in payload["positions"]:
        ex = facts[p["position_id"]].get("extra") or {}
        if p["quality"] in REPRICED and p["secid"] is not None:  # an FX forward without terms has no bond
            groups.setdefault(own_spread_shock(norm, p), []).append(p)
        elif p["quality"] in REPRICED and ex.get("core") and (legs := dv.legs_from_fact(ex)):
            fx_reqs.append(dv.Request(p["position_id"], p["book_id"], {"ccy": facts[p["position_id"]].get("ccy")},
                                      legs))  # a derivative valued from its terms: repriced from its legs
        else:
            code[p["position_id"]] = p["quality"]
    if fx_reqs:
        ctx = _context(snapshots, run, ctx_cache, fixings)
        scenario = core_scenario(h[:12], norm, 0.0, run_curves(ctx))
        valued, result = dv.value(ctx, fx_reqs, options=ctx.fx_options, second_order=False, scenarios=(scenario,))
        pnl: dict[str, float | None] = {}
        for s in result.scenarios[0].positions if result is not None else ():
            pid = s.position_id.rsplit("#", 1)[0]
            pnl[pid] = None if s.pnl_rub is None or pnl.get(pid, 0.0) is None else pnl.get(pid, 0.0) + s.pnl_rub
        base = {p["position_id"]: p["pv_rub"] for p in payload["positions"]}
        for r in fx_reqs:
            pid, v = r.position_id, valued.get(r.position_id)
            if not isinstance(v, BondValuation):
                code[pid] = v.reason if v is not None else "not_valued"
            elif abs(v.pv_rub - base[pid]) > BASE_TOLERANCE_RUB:
                code[pid] = "base_mismatch"
            elif pnl.get(pid) is None:
                code[pid] = "core_failed"
            else:
                exact[pid] = pnl[pid]  # type: ignore[assignment]
    if groups:
        ctx = _context(snapshots, run, ctx_cache, fixings)
        for ds, ps in groups.items():  # shortcut: one core call per distinct ds; upgrade: a per-position spread shift in core
            pids = [p["position_id"] for p in ps]
            foreign = foreign_bond_curves(ctx)
            for pid in pids:
                ccy, cid = facts[pid].get("ccy"), facts[pid].get("spread_curve")
                if cid in BOND_DISCOUNT_CURVES.get(ccy, ()):
                    foreign[ccy] = (cid,)
            scenario = core_scenario(h[:12], norm, ds, run_curves(ctx))
            outs = value(ctx, [(p["secid"], qty[p["position_id"]]) for p in ps], position_ids=pids, fallback=False,
                         scenarios=(scenario,), foreign=foreign)
            for p, o in zip(ps, outs):
                pid = p["position_id"]
                if o.valuation is None or o.core_result is None:
                    code[pid] = o.reason or "not_valued"
                elif abs(o.valuation.pv_rub - p["pv_rub"]) > BASE_TOLERANCE_RUB:
                    code[pid] = "base_mismatch"
                else:
                    s = next(x for x in o.core_result.scenarios[0].positions if x.position_id == pid)
                    if s.pnl_rub is None:
                        code[pid] = f"core_{(s.code or 'failed').lower()}"
                    else:
                        exact[pid] = s.pnl_rub + liability_pnl(facts[pid], norm)
    positions, totals = [], {}
    for p, t in zip(payload["positions"], taylor["positions"]):
        pid = p["position_id"]
        e = exact.get(pid)
        res = None if e is None else e - t["total"]
        positions.append({"position_id": pid, "book_id": p["book_id"], "quality": p["quality"],
                          "taylor": {k: t[k] for k in PARTS}, "exact": e, "residual": res, "code": code.get(pid)})
        for b in ("_total", p["book_id"]):
            s = totals.setdefault(b, {"taylor": 0.0, "taylor_covered": 0.0, "exact": None, "residual": None,
                                      "blended": 0.0, "n_positions": 0, "n_exact": 0})
            s["taylor"] += t["total"]
            s["n_positions"] += 1
            if e is None:
                s["blended"] += t["total"]
                continue
            s["taylor_covered"] += t["total"]
            s["exact"] = (s["exact"] or 0.0) + e
            s["residual"] = (s["residual"] or 0.0) + res
            s["blended"] += e
            s["n_exact"] += 1
    totals.setdefault("_total", {"taylor": 0.0, "taylor_covered": 0.0, "exact": None, "residual": None,
                                 "blended": 0.0, "n_positions": 0, "n_exact": 0})
    missing = [{"position_id": x["position_id"], "reason": x["code"]} for x in positions if x["exact"] is None]
    return {"method": METHOD, "definition_hash": h,
            **({} if payload.get("second_order", True) else {"taylor_second_order": False}),  # TDM#627: no gamma yet
            "coverage": {"status": "partial" if missing else "complete", "n_positions": len(positions),
                         "n_exact": len(positions) - len(missing), "missing": missing},
            "totals": totals, "positions": positions}
