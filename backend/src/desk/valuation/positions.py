"""Positions of the private contract v1 (slice S7a; 08 §6.1, §10 ``positions``) into a valuation plan and back.

``plan`` splits a run's ``PositionInputs``: a bond with a known instrument and a number of bonds becomes a
request for ``orchestrator.value`` (core, then the fallback ladder); everything else is valued here, without
core (``direct``). ``merge`` puts the two back in the inputs' order for ``desk_run.publish``.

- Instrument: the row's secid, else re-resolved from ``moex_secid``, ``isin``, ``regnum`` against the static
  snapshot of the run (08 §6.1: a matured bond is not in a later static); a key that names two bonds is not used.
- Number of bonds: ``quantity``, else ``face_amount_ccy`` / initial face, else ``face_outstanding_ccy`` / the face
  outstanding on the business date (``bonds.face_on``). Two figures more than half a bond apart: the quantity wins,
  with a ``quantity_face_mismatch`` note in the published assumptions.
- Unmapped bond (no instrument, or no number of bonds): rung ``reported_value``, the bank's own figure: ``mv_rub``,
  else ``mark_price_pct`` x face (+ ``accrued_ccy``) at the CBR rate; the report's risk (``reported_risk``) when it
  gives one, else none (DV01 and CS01 0). Nothing at all: not valued, reason ``unmapped_instrument``.
- FX or OTC row with its trade's terms (private/1.2 ``trade_terms``: an FX forward, NDF, FX swap or cross; since 1.4
  an IRS / OIS on RUONIA or the key rate, a REPO; a CCS RUB against a foreign currency, TDM#555), or a FORTS FX future
  matched by pair, expiry and lot: valued by core ``value_portfolio`` v3 (``valuation.derivatives``): PV, rates risk per curve
  (``RUB RUONIA``, the foreign curve, ``RUB KEY``), FX delta per currency (core's spot equivalent), basis, fixing
  status. When core cannot (no curve, no spot, a fixing missing, a basis swap), the row keeps the rule below with the reason
  first in its assumptions.
- Trades off the report (TDM#468, ``valuation.offreport``): a forward, swap, CCS or REPO of ``trade_terms`` no row names
  (also of a book without a positions set). Setting ``off_report_derivatives`` = ``include``: each is a row of its own
  ``book|trade_id`` (``off_report`` in its row), valued by core as the linked ones; ``exclude`` (default): not valued,
  listed in ``BookPlan.off_report``. A trade that looks like one the report has is never included.
- A row without ``asset_class`` but with a ``deal_id`` is linked like an OTC row (TDM#501): with its trade's terms it
  is valued here (or, when core rejects them, by the OTC rule with the reason); without, it is a bond as before.
- FX row without terms: its FX delta is the amount in currency (``tdm_run.direct_row``), no rates risk. Spot or cash
  (no ``value_date``, or one not after the business date): PV = ``amount_ccy`` x the rate of the business date
  (``fallback.fx_rate``; RUB at 1), quality ``market_value``. A forward (``value_date`` after the business date: an
  NDF, an FX future, an unsettled leg): PV = the report's ``mv_rub`` (``reported_value``), else 0 (``assumed``, said
  in the assumptions), flagged ``no_trade_terms`` (the notional as FX delta, undiscounted); its amount counts in the
  open currency position, never in MV. An NDF among them (the report's product group ``fx_ndf``) says why it has no
  rates risk (``extra.risk_missing`` ``ndf_no_terms``, TDM#616); a row whose trade names a currency without a curve or
  a spot in the run, «нет данных: нет кривой <ccy>» (``no_curve``, ``no_spot``).
- OTC and other rows (and any asset class this module does not know): rung ``reported_value`` at the report's
  ``mv_rub``, with its risk (``reported_risk``): ``risk_dv01_rub`` in the rates bucket of ``RISK_BUCKETS`` whose pillar
  is nearest ``maturity_date`` (no maturity, or one already past: the shortest bucket, said in the assumptions), on
  the curve of the row's currency (``RUB RUONIA`` for RUB, else ``USD`` and so on), ``risk_cs01_rub`` as CS01.
  Without ``mv_rub``: not valued, reason ``no_reported_value`` (in coverage, no fact).
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, field, replace
from datetime import date
from typing import Any

from rub_fixed_income import RISK_BUCKETS, RISK_PILLARS, CalendarRangeError
from rub_fixed_income.cds import CdsCurveCache

from ..curves import fx as fxcurves
from ..inbox.schema import load_schema, norm_ccy
from ..marketdata import manual_cds
from ..marketdata.adapter import bond_currency, ccy_code
from ..orchestrator import EodContext, Outcome
from ..rules.ocp import FUTURE_GAP_TEXT, FX_FUTURE_GROUP, PERPETUAL_FUTURE_NOTE, is_ndf, product_group
from ..store import PositionInputs
from . import derivatives as dv
from . import offreport
from .bonds import BondValuation, ccy_curve, face_on
from .fallback import BROKEN_SCHEDULE_TEXT, fx_rate, fx_rate_cbr
from .fx_cross import report_field
from .offreport import OffReportTrade, off_report_trades

MISMATCH_BONDS = 0.5
RESOLVE_KEYS = (("moex_secid", "secid"), ("isin", "isin"), ("regnum", "regnumber"))
"""(field of the row, field of the static instrument), in the order tried."""


@dataclass
class BookPlan:
    requests: list[tuple[str, float]]
    """(secid, number of bonds) for ``orchestrator.value``."""
    position_ids: list[str]
    """Aligned with ``requests``."""
    direct: dict[str, Outcome]
    """position_id -> outcome of a row valued without core (fx, unmapped bonds, otc/other)."""
    order: list[tuple[str, str]]
    """(position_id, book_id) of every input row, in ``inputs.rows`` order."""
    notes: dict[str, list[str]] = field(default_factory=dict)
    """position_id -> notes of a request (resolution, face, mismatch), added to its assumptions by ``merge``."""
    core_result: Any = None
    """The core result (v3) of the derivatives valued from their terms (``valuation.derivatives``), None without."""
    unlinked_terms: list[str] = field(default_factory=list)
    """``book|trade_id`` of the trade_terms trades no positions row names (FX only; the switch ``off_report_derivatives`` decides whether they are valued: ``off_report``)."""
    unlinked_rates: list[str] = field(default_factory=list)
    """``book|trade_id`` of the swap (irs, ois, ccs) trade_terms trades no positions row names: not valued, counted in
    the run's log and lineage (TDM#468)."""
    ambiguous_terms: list[str] = field(default_factory=list)
    """``position_id: trade_id`` of the rows whose trade's legs another row took as well: valued in none
    (``terms_ambiguous``)."""
    ocp_amounts: dict[str, dict[str, float]] = field(default_factory=dict)
    """position_id -> the foreign legs' notional of its CCS trades, of the rows core did not value."""
    added: list[str] = field(default_factory=list)
    """Position IDs of the trades added with ``off_report_derivatives`` = ``include`` (rows of their own, in ``order``
    and ``direct``)."""
    off_report: list[OffReportTrade] = field(default_factory=list)
    """TDM#468: every trade off the positions report with its state (``valuation.offreport``), in either mode."""
    off_report_matured: int = 0
    """Trades off the report left out because they matured more than ``FLOW_DAYS`` ago."""
    cds_curve_revs: dict[str, int | None] = field(default_factory=dict)
    """By C22 name key. Also record absent curves so a new entry can make a position priceable."""
    futures: dict[str, dv.FutureTerms] = field(default_factory=dict)
    """Matched FORTS contracts. Their marks are usable for PnL even when core cannot calculate risk."""


def _index(ctx: EodContext) -> dict[str, dict[str, str | None]]:
    """Per resolve key, value -> secid (None when two instruments share the value)."""
    out: dict[str, dict[str, str | None]] = defaultdict(dict)
    for i in ctx.static.snapshot.data["instruments"]:
        for _, k in RESOLVE_KEYS:
            if v := i.get(k):
                out[k][v] = i["secid"] if out[k].get(v, i["secid"]) == i["secid"] else None
    return out


def _resolve(ctx: EodContext, index: dict, x: dict[str, Any]) -> tuple[str, str] | None:
    for f, k in RESOLVE_KEYS:
        if (v := x.get(f)) and (secid := index[k].get(v)):
            return secid, f"instrument resolved by {f} {v} on {ctx.static.snapshot.business_date}"
    return None


def _bonds(ctx: EodContext, secid: str, qty: float | None, x: dict[str, Any]) -> tuple[float | None, list[str]]:
    """The number of bonds of the row and the notes on how it was derived."""
    t = ctx.static.bonds[secid]
    figures: list[tuple[str, float]] = [("quantity", qty)] if qty is not None else []
    notes = []
    unit = bond_currency(t)
    if x.get("ccy") and ccy_code(x["ccy"]) != unit and (x.get("face_amount_ccy") is not None
                                              or x.get("face_outstanding_ccy") is not None):
        notes.append(f"face amounts in {x['ccy']}, the bond's face is in {unit}: not used")
    else:
        initial, when_initial = t.initial_face_value, "initial"
        if initial is None and x.get("face_amount_ccy") is not None:
            # Without the static field: today's face plus the redemptions, indexed for an OFZ-IN, so said.
            initial, when_initial = face_on(t, date.min), "initial (from the redemptions, no initial_face_value)"
        for f, face, when in (("face_amount_ccy", initial, when_initial),
                              ("face_outstanding_ccy", face_on(t, ctx.business_date), f"on {ctx.business_date}")):
            if x.get(f) is not None and face:
                figures.append((f, x[f] / float(face)))
                if qty is None and len(figures) == 1:
                    notes.append(f"number of bonds {figures[0][1]:g} = {f} {x[f]:g} / {when} face {face}")
    if not figures:
        return None, notes
    n = figures[0][1]
    notes += [f"quantity_face_mismatch: {figures[0][0]} gives {n:g} bonds, {f} {m:g}; {figures[0][0]} kept"
              for f, m in figures[1:] if abs(m - n) > MISMATCH_BONDS]
    return n, notes


def reported_risk(ctx: EodContext, x: dict[str, Any]) -> tuple[dict[str, dict[str, float]], float, list[str]]:
    """The report's own risk of a row valued without core: (bucket DV01 by curve, CS01, notes). ``risk_dv01_rub``
    goes whole into the bucket whose pillar is nearest the years to ``maturity_date`` (no maturity or a past one:
    the shortest bucket), on the curve of the row's currency (``bonds.ccy_curve``: RUONIA for RUB, else ``USD``
    and so on). Both are the bank's figures (approximate), so said in the notes."""
    buckets, notes = dict.fromkeys(RISK_BUCKETS, 0.0), []
    dv01, cs01 = x.get("risk_dv01_rub"), x.get("risk_cs01_rub")
    curve = ccy_curve(x.get("ccy") or "RUB")
    if dv01:
        mat = x.get("maturity_date")
        t = (mat - ctx.business_date).days / 365.25 if mat else None
        i = 0 if t is None or t <= 0 else min(range(len(RISK_PILLARS)), key=lambda k: abs(RISK_PILLARS[k] - t))
        buckets[RISK_BUCKETS[i]] = dv01
        where = (f"maturity {mat}" if t is not None and t > 0 else
                 f"maturity {mat} not after {ctx.business_date}: shortest bucket" if mat else
                 "no maturity_date: shortest bucket")
        notes.append(f"reported_risk: DV01 {dv01:g} RUB/bp of the report in bucket {RISK_BUCKETS[i]} of {curve} "
                     f"({where}), approximate")
    if cs01:
        notes.append(f"reported_risk: CS01 {cs01:g} RUB/bp of the report")
    return ({curve: buckets} if dv01 else {}), cs01 or 0.0, notes


def _valuation(ctx: EodContext, kind: str, qty: float, pv: float, quality: str, why: list[str], *,
               price: float = math.nan, accrued: float = 0.0, face: float = math.nan,
               horizon: date | None = None, risk: dict[str, dict[str, float]] | None = None,
               cs01: float = 0.0) -> BondValuation:
    """A valuation without core: PV, and only the risk given (``reported_risk``, bucket DV01 by curve)."""
    bd = ctx.business_date
    buckets = {b: math.fsum(bs[b] for bs in (risk or {}).values()) for b in RISK_BUCKETS}
    return BondValuation(
        secid="", quantity=qty, valuation_date=bd, settlement=bd, horizon_date=horizon or bd,
        horizon_kind="value_date" if horizon else "unknown", price_basis=kind, clean_pct=price, accrued_rub=accrued,
        face_rub=face, current_coupon_pct=None, dirty_rub=pv / qty if qty else math.nan, pv_rub=pv, ytm_pct=math.nan,
        macaulay_years=math.nan, modified_duration=math.nan, z_spread_bp=math.nan,
        spread_kind="credit" if cs01 else kind, dv01_rub=math.fsum(buckets.values()), buckets=buckets,
        spread01_rub=cs01, calculation_id=f"desk-{kind}:{bd}", curve_buckets=dict(risk or {}),
        quality=quality, assumptions=tuple(why))


def _source_id(x: dict[str, Any]) -> str:
    return next((str(x[k]) for k in ("source_instrument_id", "isin", "regnum", "moex_secid", "source_instrument_name")
                 if x.get(k)), "?")


def _reported(ctx: EodContext, qty: float | None, x: dict[str, Any], reason: str, why: list[str]) -> Outcome:
    """Rung ``reported_value``: the bank's figure for a bond we cannot value ourselves. A row without a number of bonds is
    valued as one bond, said in ``valuation.extra["qty_stub"]`` (the trades' PnL does not take a face per bond from it)."""
    o = _reported_row(ctx, qty, x, reason, why)
    if o.valuation is not None and qty is None:
        o.valuation.extra["qty_stub"] = True
    return o


def _reported_row(ctx: EodContext, qty: float | None, x: dict[str, Any], reason: str, why: list[str]) -> Outcome:
    o = Outcome(None, None, None, reason=reason)  # type: ignore[arg-type]
    q = qty if qty is not None else 1.0
    by_curve, cs01, risk = reported_risk(ctx, x)
    if x.get("mv_rub") is not None:
        o.valuation = _valuation(ctx, "reported", q, x["mv_rub"], "reported_value",
                                 [*why, "reported_value: PV = the report's mv_rub" + ("" if risk else ", no risk"),
                                  *risk], price=x.get("mark_price_pct") or math.nan, risk=by_curve, cs01=cs01)
        return o
    f = next((f for f in ("face_outstanding_ccy", "face_amount_ccy") if x.get(f) is not None), None)
    ccy = x.get("ccy") or "RUB"
    if x.get("mark_price_pct") is not None and f is not None:
        if (fx := fx_rate(ctx, ccy)) is None:
            o.reason, o.detail = "no_fx_rate", f"{ccy} on {ctx.business_date}"
            return o
        face = x[f]
        if f == "face_amount_ccy":
            why.append("face_amount_ccy is the initial face: an amortization is not known")
        acc = x.get("accrued_ccy")
        why += [f"reported_value: PV = mark {x['mark_price_pct']:g}% x face {face:g} {ccy}"
                + (f" + accrued {acc:g}" if acc is not None else ", accrued unknown: 0")
                + (f", x {fx[1]} {fx[0]:g}" if ccy != "RUB" else "") + ("" if risk else ", no risk"), *risk]
        pv = (x["mark_price_pct"] / 100 * face + (acc or 0.0)) * fx[0]
        o.valuation = _valuation(ctx, "reported", q, pv, "reported_value", why, price=x["mark_price_pct"],
                                 accrued=(acc or 0.0) * fx[0], face=face * fx[0], risk=by_curve, cs01=cs01)
        return o
    o.reason, o.detail = reason.split(":")[0], f"{_source_id(x)}: no mv_rub, no mark price with a face"
    return o


def _fx(ctx: EodContext, x: dict[str, Any]) -> Outcome:
    o = Outcome(None, None, None)  # type: ignore[arg-type]
    ccy, amount, vd = (x.get("ccy") or "").upper(), x.get("amount_ccy"), x.get("value_date")
    group = product_group(x)
    future = group == FX_FUTURE_GROUP
    if future:
        vd = dv.future_expiry(x)
    if not ccy or (amount is None and not future):
        o.reason = "fx_row_without_ccy_or_amount"
        return o
    fx = fx_rate(ctx, ccy)
    if future:
        qty = amount if amount is not None else math.nan
        rate = fx[0] if fx else math.nan
        if vd is None:
            o.valuation = _valuation(ctx, "fx", qty, 0.0, "assumed", [PERPETUAL_FUTURE_NOTE], face=rate)
            o.valuation.extra["fx_future_state"] = "perpetual"
            return o
        if vd <= ctx.business_date:
            o.valuation = _valuation(ctx, "fx", qty, 0.0, "assumed",
                                     [f"фьючерс истёк {vd:%d.%m.%Y}. Результат в остатках по счетам"],
                                     face=rate, horizon=vd)
            o.valuation.extra["fx_future_state"] = "expired"
            return o
        if not math.isfinite(qty):
            pv = x.get("mv_rub")
            o.valuation = _valuation(
                ctx, "fx", qty, pv if pv is not None else 0.0, "reported_value" if pv is not None else "assumed",
                ["стоимость из отчёта" if pv is not None else "фьючерс с ежедневной маржой: PV принят за 0"],
                face=rate, horizon=vd)
            return o
    if fx is None:
        o.reason, o.detail = "no_fx_rate", f"{ccy} on {ctx.business_date}"
        return o
    leg = f"{amount:g} {ccy}" + (f" x {fx[1]} {fx[0]:g}" if ccy != "RUB" else "")
    got = None
    if vd is not None and vd > ctx.business_date:
        # A forward (NDF, FX future, an unsettled leg): the amount is an exposure, not a value. PV is the report's
        # mv_rub, else 0; the amount goes only into the FX delta (OCP) through ``tdm_run.direct_row``.
        # TDM#591 converts the report's foreign PV for forwards and swaps. A future is margined daily.
        got = _npv_ccy(ctx, x, f"forward to {vd}") if x.get("mv_rub") is None and "future" not in group else None
        if x.get("mv_rub") is not None:
            pv, quality = x["mv_rub"], "reported_value"
            why = [f"forward to {vd}: PV = the report's mv_rub; the amount {leg} is FX exposure only"]
        elif isinstance(got, tuple):  # TDM#591: the report's value in its currency at the CBR rate
            pv, quality = got[0], "reported_value"
            why = [f"{got[2]}; the amount {leg} is FX exposure only"]
        else:
            pv, quality = 0.0, "assumed"
            why = [f"forward to {vd}: no mv_rub in the report, PV assumed 0;"
                   + f" the amount {leg} is FX exposure only, not in MV"]
    else:
        pv, quality = amount * fx[0], "market_value"
        why = [leg] if ccy != "RUB" else []
    o.valuation = _valuation(ctx, "fx", amount, pv, quality, why, face=fx[0], horizon=vd)
    if isinstance(got, tuple):
        o.valuation.extra["reported_ccy"] = got[1]
    return o


def report_npv_ccy(x: dict[str, Any]) -> tuple[float, str] | None:
    """The report's value of a row in its own currency when the adapter gives no ``mv_rub`` for it (TDM#591: report
    risk «в валюте строки», a non-RUB row): ``x_npv_ccy_value`` and ``x_npv_ccy`` (under ``x`` or flat), else None."""
    xx = x.get("x") if isinstance(x.get("x"), dict) else {}
    v, c = xx.get("x_npv_ccy_value", x.get("x_npv_ccy_value")), xx.get("x_npv_ccy", x.get("x_npv_ccy"))
    try:
        f = float(v) if v is not None and not isinstance(v, bool) else None
    except (TypeError, ValueError):
        return None
    if f is None or not math.isfinite(f) or not isinstance(c, str) or not c.strip():
        return None
    return f, norm_ccy(c.strip())


NPV_CCY_NOTE = "стоимость из отчёта в {ccy}, по курсу ЦБ"
"""TDM#591: the mark of a row valued at the report's value in its currency x the CBR rate of the run's date."""


def _npv_ccy(ctx: EodContext, x: dict[str, Any], what: str) -> tuple[float, dict[str, Any], str] | Outcome | None:
    """(PV in RUB, ``extra.reported_ccy``, the assumption) of a row at ``report_npv_ccy`` x the CBR rate of the
    business date; an Outcome ``no_fx_rate`` without that rate; None when the report gives no such value."""
    npv = report_npv_ccy(x)
    if npv is None:
        return None
    v, ccy = npv
    if (r := fx_rate_cbr(ctx, ccy)) is None:
        return Outcome(None, None, None, reason="no_fx_rate",  # type: ignore[arg-type]
                       detail=f"{ccy} on {ctx.business_date} (CBR): the report's value {v:g} {ccy} not converted")
    info = {"ccy": ccy, "value": v, "rate": r[0], "rate_source": "CBR", "text": NPV_CCY_NOTE.format(ccy=ccy)}
    return v * r[0], info, (f"{what}: PV = the report's value {v:g} {ccy} x CBR {r[0]:g} on {ctx.business_date} "
                            f"({info['text']}), no risk reported")


def _otc(ctx: EodContext, qty: float | None, x: dict[str, Any], kind: str) -> Outcome:
    """An otc/other row: the report's mv_rub and risk (rung ``reported_value``); without mv_rub the report's value in
    the row's currency at the CBR rate (``_npv_ccy``, TDM#591), else not valued."""
    if x.get("mv_rub") is None:
        got = _npv_ccy(ctx, x, kind)
        if isinstance(got, Outcome):
            return got
        if got is None:
            return Outcome(None, None, None, reason="no_reported_value",  # type: ignore[arg-type]
                           detail=f"{kind} {_source_id(x)}: no mv_rub")
        pv, info, note = got
        o = Outcome(None, None, None)  # type: ignore[arg-type]
        o.valuation = _valuation(ctx, "reported", qty if qty is not None else 1.0, pv, "reported_value", [note])
        o.valuation.extra["reported_ccy"] = info
        return o
    o = Outcome(None, None, None)  # type: ignore[arg-type]
    by_curve, cs01, risk = reported_risk(ctx, x)
    o.valuation = _valuation(ctx, "reported", qty if qty is not None else 1.0, x["mv_rub"], "reported_value",
                             [f"{kind}: PV = the report's mv_rub" + ("" if risk else ", no risk reported"), *risk],
                             risk=by_curve, cs01=cs01)
    return o


_PROPS = load_schema("positions")["properties"]  # type: ignore[index]
NUMERIC = tuple(k for k, v in _PROPS.items() if v.get("$ref") == "#/$defs/amount")
DATES = tuple(k for k, v in _PROPS.items() if v.get("$ref") == "#/$defs/date")


def normalised(x: dict[str, Any]) -> dict[str, Any]:
    """The row's fields as this module computes with them: amounts as float (a Decimal or a decimal string),
    dates as date, the currency upper case (``RUR`` is ``RUB``). Idempotent."""
    out = dict(x)
    for k in NUMERIC:
        if out.get(k) is not None:
            out[k] = float(out[k])
    for k in DATES:
        if isinstance(out.get(k), str):
            out[k] = date.fromisoformat(out[k])
    if isinstance(out.get("ccy"), str):
        out["ccy"] = norm_ccy(out["ccy"])
    return out


NO_TERMS = "no_trade_terms"
"""Reason of an FX forward row without its trade's terms: the report's value (or 0) and the notional as FX delta."""
RISK_MISSING = {
    "no_curve": "нет данных: нет кривой {ccy}",
    "no_spot": "нет данных: нет спот-курса {ccy} (нет календаря расчётов)",
    "no_curve_spot": "нет данных: нет кривой и курса {ccy}",
    "ndf_no_terms": ("NDF без условий сделки: процентный риск не считается — нужны условия сделки (валюта расчёта, "
                     "дата фиксинга)"),
    "ndf_unsupported": ("NDF: такой вид ядро пока не оценивает — валюта расчёта не из пары сделки; процентный риск не "
                        "считается"),
    **BROKEN_SCHEDULE_TEXT,
}
"""TDM#616: why a derivative row valued without core has no rates risk, when it is not «the report gave none»: a
currency of its trade without a curve or a spot in the run (``no_curve``, ``no_spot``, ``no_curve_spot``: «нет
данных», the owner's
default, never a zero), an NDF without its trade's terms (``ndf_no_terms``), an NDF core does not value
(``ndf_unsupported``), and a bond valued at its price with no yield, duration or risk (``fallback.BROKEN_SCHEDULE_TEXT``,
TDM#764): its redemption schedule does not add up to its face (``bond_redemptions_label``, ``bond_redemptions_rounded``,
``bond_redemptions_incomplete``) or the hub says its source's yield and duration are computed on a wrong schedule
(``bond_source_analytics_unreliable``). Only on a row without risk of its own (the report's DV01 is kept and not contradicted). Published as ``extra.risk_missing``
``{reason, ccy, text}`` (``risk_missing``); the risk table (``api.concepts.risk_table``) and the pages
(``lib/instr.js``) show it in place of «оценена по отчёту, риска в отчёте нет»."""
MISSING_CODES = {"curve": "no_curve", "spot": "no_spot", "curve_spot": "no_curve_spot"}
"""What of a currency the run lacks (``NotValued.missing`` of ``no_foreign_curve`` / ``no_fx_spot``, with
``NotValued.ccy``) -> ``RISK_MISSING`` code."""


def risk_missing(reason: str, ccy: str | None = None) -> dict[str, Any]:
    """``extra.risk_missing`` of ``RISK_MISSING``'s ``reason`` (with the currency it names)."""
    return {"reason": reason, **({"ccy": ccy} if ccy else {}), "text": RISK_MISSING[reason].format(ccy=ccy or "")}


def is_ndf_row(x: dict[str, Any], terms: list[dict[str, Any]] | None = None) -> bool:
    """A positions row the report calls an NDF (its product group, under ``x`` or flat, has the word ``ndf``) or whose
    trade terms say ``ndf``: ``rules.ocp.is_ndf``, the rule of ``derivative_kind`` (``classify``'s OCP component
    ``ndf`` takes the group ``fx_ndf`` only)."""
    return is_ndf("", product_group(x), terms or ())


def _derivatives(ctx: EodContext, inputs: PositionInputs, p: BookPlan, second_order: bool,
                 horizon: date | None, cds_curves: dict[str, manual_cds.Curve]) -> dict[str, BondValuation | dv.NotValued]:
    """Value FX and OTC rows with trade terms, matching FORTS FX futures, and included off-report trades (TDM#468).
    Returns per position ID the valuation or why core did not value it."""
    opts = ctx.fx_options
    rows = []
    cds_trades = [t for t in inputs.trade_terms if t.get("product_kind") == "cds"]
    cds_keys = {(str(t["book_id"]), str(k)) for t in cds_trades
                for k in (t.get("position_id"), t.get("trade_id")) if k}
    for pid, book, _, _ in inputs.rows:
        x = inputs.extra.get(pid)
        if x is None:
            continue
        if ((x.get("asset_class") or "bond").lower() != "bond" or product_group(x) in {"cds", FX_FUTURE_GROUP}
                or (book, pid) in cds_keys or (book, str(x.get("deal_id"))) in cds_keys):
            rows.append((pid, book, normalised(x)))
        elif not x.get("asset_class") and x.get("deal_id"):
            # TDM#501: a row without asset_class but with a deal: its trade's terms link it, else it is a bond as before
            rows.append((pid, book, normalised(x)))
    linked, unlinked, ambiguous = dv.link(rows, inputs.trade_terms)
    p.ambiguous_terms = sorted(f"{pid}: {', '.join(ts)}" for pid, ts in ambiguous.items())
    p.unlinked_terms = sorted({f"{t.get('book_id')}|{t.get('trade_id')}" for t in unlinked})
    p.unlinked_rates = dv.unlinked_rates(rows, inputs.trade_terms, ctx.business_date)
    reqs, out = [], {}
    credit_cache = CdsCurveCache()
    for pid, book, x in rows:
        terms = linked.get(pid, [])
        cds = [t for t in terms if t.get("product_kind") == "cds"]
        ambiguous_cds = any((book, tid) in cds_keys for tid in ambiguous.get(pid, ()))
        if cds or ambiguous_cds or product_group(x) == "cds":
            names = [dv.cds_reference(x, t) for t in cds] if cds else [dv.cds_reference(x)]
            for name in names:
                if key := manual_cds.name_key(name):
                    curve = cds_curves.get(key)
                    p.cds_curve_revs[key] = curve.rev_id if curve else None
            try:
                if pid in ambiguous:
                    raise dv.cds_gap("одни условия сделки (trade_terms) привязаны к нескольким позициям")
                out[pid] = dv.value_cds_position(ctx, pid, x, terms, cds_curves, credit_cache,
                                                 second_order=second_order, horizon=horizon)
            except dv.NotValued as e:
                out[pid] = e
        elif product_group(x) == FX_FUTURE_GROUP:
            expiry = dv.future_expiry(x)
            ccy, quote = x.get("ccy"), dv.future_quote_currency(x)
            base = norm_ccy(str(report_field(x, "x_prim_cur") or "").strip())
            amount = x.get("amount_ccy")
            if expiry is not None and expiry <= ctx.business_date and amount is not None and math.isfinite(amount):
                continue
            if not ccy or not quote or ccy == quote or (base and base != ccy):
                out[pid] = dv.NotValued("no_future_pair", "в отчёте не подтверждена валютная пара фьючерса")
                continue
            try:
                amount = _future_notional(x)
                if expiry is None:
                    quantity = report_field(x, "x_quantity")
                    contracts = None if quantity is None else _future_quantity(quantity)
                    if contracts is not None and not math.isfinite(contracts):
                        raise dv.NotValued("no_quantity", "число контрактов фьючерса в отчёте некорректно (x_quantity)")
                    _check_future_sign(ccy, amount, contracts)
                elif dv.rouble_future(x):
                    f = _future_terms(ctx, x, expiry, amount)
                    p.futures[pid] = f
                    reqs.append(dv.Request(pid, book, x, future=f))
            except dv.NotValued as e:
                out[pid] = e
        elif pid in ambiguous:
            out[pid] = dv.NotValued("terms_ambiguous", f"trade {', '.join(ambiguous[pid])} is the terms of several "
                                                       "positions rows (one deal_id on several rows)")
        elif pid in linked:
            try:
                reqs.append(dv.request_of(pid, book, x, linked[pid], ctx.business_date))
            except dv.NotValued as e:
                out[pid] = e
    # TDM#468: the trades off the positions report; with the switch ``include`` each is a row of its own
    p.off_report, p.off_report_matured = off_report_trades(inputs, ctx.business_date, opts.off_report)
    for t in p.off_report:
        if t.state != "included":
            continue
        pid = t.key
        if pid in inputs.extra and not inputs.extra[pid].get("off_report"):
            pid += "|off"  # the position id is taken: keep both
        x = offreport.row_of(t)
        try:
            req = dv.request_of(pid, t.book, x, list(t.terms), ctx.business_date)  # a matured trade: left out (TDM#589)
        except dv.NotValued:  # selected as readable: kept for safety
            continue
        inputs.extra[pid] = x
        p.order.append((pid, t.book))
        reqs.append(req)
        p.added.append(pid)
        if t.other_book:
            if t.book in inputs.other_books:
                inputs.books.setdefault(t.book, inputs.other_books[t.book])
            for u in inputs.other_book_units:
                if str((u.get("scope") or {}).get("book_id")) == t.book and u not in inputs.trade_terms_units:
                    inputs.trade_terms_units.append(u)
    valued, result = dv.value(ctx, reqs, options=opts, second_order=second_order, horizon=horizon)
    p.core_result = result
    got = {**out, **valued}
    for pid, e in got.items():
        if isinstance(e, dv.NotValued) and (amt := dv.ccs_ocp_amount(linked.get(pid, []), ctx.business_date)):
            p.ocp_amounts[pid] = amt
    return got


def _future_quantity(quantity: Any) -> float:
    try:
        return float(quantity) if quantity is not None and not isinstance(quantity, bool) else math.nan
    except (TypeError, ValueError, OverflowError):
        return math.nan


def _future_notional(x: dict[str, Any]) -> float:
    amount = x.get("amount_ccy")
    if amount is None or not math.isfinite(amount):
        raise dv.NotValued("no_future_notional", "номинал валютного фьючерса не подтверждён")
    return amount


def _check_future_sign(ccy: str, amount: float, contracts: float | None) -> None:
    if contracts is not None and ((amount > 0 > contracts) or (amount < 0 < contracts)):
        raise dv.NotValued("sign_mismatch",
                           f"разные знаки номинала ({amount:g} {ccy}) и числа контрактов ({contracts:g})")


def _future_terms(ctx: EodContext, x: dict[str, Any], expiry: date, amount: float) -> dv.FutureTerms:
    ccy = x["ccy"]
    contracts = _future_quantity(report_field(x, "x_quantity"))
    if not math.isfinite(contracts) or contracts == 0:
        raise dv.NotValued("no_quantity", "нет ненулевого числа контрактов в отчёте (x_quantity)")
    _check_future_sign(ccy, amount, contracts)
    lot = abs(amount / contracts)
    quotes = ctx.market.fx_future_quotes(ccy, all_contracts=True)
    day = expiry.isoformat()
    dated = [r for r in (*quotes.rows, *quotes.unpriced) if r["last_del_date"] == day]
    pair = f"{ccy}/RUB на {expiry:%d.%m.%Y}"
    if not dated:
        raise dv.NotValued("no_future_quote", f"нет котировки FORTS {pair}")
    lots = []
    for row in dated:
        try:
            lot_volume = float(row.get("lot_volume"))
        except (TypeError, ValueError, OverflowError):
            continue
        if math.isfinite(lot_volume) and lot_volume > 0:
            lots.append((row, lot_volume))
    matches = [r for r, v in lots if math.isclose(lot, v, rel_tol=1e-4)]
    if not matches:
        listed = ", ".join(f"{v:g}" for v in sorted({v for _, v in lots})) or "нет данных"
        raise dv.NotValued("lot_mismatch", f"FORTS {pair}: лот в отчёте {lot:g}, лоты FORTS {listed}")
    if len(matches) != 1:
        tickers = ", ".join(sorted(r["secid"] for r in matches))
        raise dv.NotValued("ambiguous_future_quote", f"FORTS {pair}: лоту {lot:g} соответствуют {tickers}")
    quote = matches[0]
    if "price" not in quote:
        raise dv.NotValued("no_future_quote", f"нет котировки FORTS {pair} для {quote['secid']} (лот {lot:g})")
    cal = ctx.fx.calendars.get(ccy)
    ltd = quote.get("last_trade_date")
    try:
        vd = fxcurves.future_value_date(date.fromisoformat(ltd), cal) if ltd and cal is not None else None
    except (CalendarRangeError, ValueError):
        vd = None
    # The matched mark still pays variation margin even when risk cannot be priced on a TOM date.
    return dv.FutureTerms(quote["secid"], ccy, expiry, lot, contracts, quote["price"], vd)


def _core_outcome(v: BondValuation, result: Any) -> Outcome:
    o = Outcome(None, None, None, valuation=v)  # type: ignore[arg-type]
    o.core_result = result
    return o


def _future_refused(o: Outcome, x: dict[str, Any], e: dv.NotValued) -> Outcome:
    o.reason, o.detail = e.reason, e.detail
    o.core_not_valued = (e.reason, e.detail)
    if e.reason in FUTURE_GAP_TEXT:
        ccy, quote = x.get("ccy"), dv.future_quote_currency(x)
        text = f"{e.detail}: в ОВП не включён"
        o.ocp_unconfirmed = {"kind": FX_FUTURE_GROUP, "reason": e.reason, "text": text,
                             "ccy": ccy, "quote_ccy": quote,
                             **({"pair": f"{ccy}/{quote}"} if ccy and quote else {})}
    else:
        text = f"Валютный фьючерс: {e.detail}. Для ОВП используется номинал позиции"
    if o.valuation is not None:
        assumptions = o.valuation.assumptions
        if o.ocp_unconfirmed and o.valuation.extra.get("fx_future_state") == "perpetual":
            assumptions = ("бессрочный валютный фьючерс: PV = 0",)
        o.valuation = replace(o.valuation, assumptions=(text, *assumptions))
        if e.ccy and e.missing in MISSING_CODES:
            o.valuation.extra["risk_missing"] = risk_missing(MISSING_CODES[e.missing], e.ccy)
    return o


def _not_by_core(o: Outcome, e: dv.NotValued) -> Outcome:
    """A row core did not value from its terms: its earlier rule, the reason said. When that rule finds no value
    either (``no_reported_value``: no mv_rub), the row's reason is core's (``basis_swap_unsupported``, ``repo_open``, ...):
    the terms are there, so «waiting for the terms» would be wrong (``api.coverage``); the report's gap goes in the
    detail."""
    note = f"trade terms not valued by core ({e.reason}{': ' + e.detail if e.detail else ''}): the report's rule"
    if o.valuation is not None:
        o.valuation = replace(o.valuation, assumptions=(note, *o.valuation.assumptions))
    if o.valuation is None and o.reason == "no_reported_value":
        o.reason, o.detail = e.reason, "; ".join(x for x in (e.detail, o.detail) if x)
    o.reason = o.reason or e.reason
    o.detail = o.detail or e.detail
    o.core_not_valued = (e.reason, e.detail)
    if o.valuation is not None and not o.valuation.curve_buckets:  # TDM#616: why no rates risk (none reported)
        if e.ccy and e.missing in MISSING_CODES:  # «нет данных: нет кривой <ccy>»
            o.valuation.extra["risk_missing"] = risk_missing(MISSING_CODES[e.missing], e.ccy)
        elif e.reason == "ndf_unsupported":
            o.valuation.extra["risk_missing"] = risk_missing("ndf_unsupported")
    return o


def plan(ctx: EodContext, inputs: PositionInputs, *, second_order: bool = True, horizon: date | None = None,
         cds_curves: dict[str, manual_cds.Curve] | None = None) -> BookPlan:
    """Requests for core and the outcomes of the rows valued here, in ``inputs.rows`` order (then the trades added
    with ``off_report_derivatives``). The FX and OTC rows with trade terms (or a matching FORTS FX future) are valued by core
    (``valuation.derivatives``); the others, and those core rejects, keep the rule of the module docstring.
    ``horizon``: the plan of D-1 asked for the date the PnL goes to (``dayrun``): its swaps and REPOs carry core's carry
    and rolldown to it (``dv.value``)."""
    p = BookPlan([], [], {}, [(pid, book) for pid, book, _, _ in inputs.rows])
    index = None
    by_core = _derivatives(ctx, inputs, p, second_order, horizon, cds_curves or {})
    for pid in p.added:
        v = by_core.get(pid)
        if isinstance(v, BondValuation):
            p.direct[pid] = _core_outcome(v, p.core_result)
        else:
            p.direct[pid] = Outcome(None, None, None, reason=v.reason if v else "not_valued",  # type: ignore[arg-type]
                                    detail=v.detail if v else "",
                                    core_not_valued=(v.reason, v.detail) if v else ("not_valued", ""))
    for pid, _, secid, qty in inputs.rows:
        x = inputs.extra.get(pid)
        if x is None:  # a legacy row: a bond with secid and quantity
            p.requests.append((secid, qty))  # type: ignore[arg-type]
            p.position_ids.append(pid)
            continue
        x = normalised(x)
        qty = None if qty is None else float(qty)
        core = by_core.get(pid)
        # TDM#501: a row without asset_class that core did not value from its linked terms is a derivative, not a bond
        kind = (x.get("asset_class") or ("otc" if core is not None else "bond")).lower()
        if isinstance(core, BondValuation):
            p.direct[pid] = _core_outcome(core, None if core.extra.get("cds") else p.core_result)
            continue
        if core is not None and core.reason == dv.CDS_NO_DATA:
            p.direct[pid] = Outcome("", None, None, reason=core.reason, detail=core.detail,
                                    core_not_valued=(core.reason, core.detail))
            continue
        future = product_group(x) == FX_FUTURE_GROUP
        if kind == "fx" or future:
            o = _fx(ctx, x)
            if core is not None:
                o = _future_refused(o, x, core) if future else _not_by_core(o, core)
                if o.valuation is not None and (f := p.futures.get(pid)) is not None:
                    o.valuation.extra["futures"] = f.prices_used()
            elif (not future and x.get("value_date") is not None and x["value_date"] > ctx.business_date
                  and o.valuation is not None):
                o = _not_by_core(o, dv.NotValued(NO_TERMS, "no trade_terms row names this position: FX delta = "
                                                           "the notional, undiscounted"))
                if o.valuation is not None and is_ndf_row(x):  # TDM#616: no rates risk without the terms, said so
                    o.valuation.extra["risk_missing"] = risk_missing("ndf_no_terms")
            p.direct[pid] = o
            continue
        if kind != "bond":
            o = _otc(ctx, qty, x, kind)
            if core is None and kind == "otc":  # the report's value only: listed by publish.derivatives_parallel
                o.core_not_valued = (NO_TERMS, "no trade_terms row names this position")
            if core is None and o.valuation is not None and not o.valuation.curve_buckets and is_ndf_row(x):
                o.valuation.extra["risk_missing"] = risk_missing("ndf_no_terms")  # TDM#616: the report gave no risk
            p.direct[pid] = _not_by_core(o, core) if core is not None else o
            p.direct[pid].ocp_amount = p.ocp_amounts.get(pid)
            continue
        notes = []
        if secid is None or secid not in ctx.static.bonds:
            index = index or _index(ctx)
            hit = _resolve(ctx, index, x)
            if hit is None:
                why = [f"secid {secid} not in the static snapshot"] if secid else []
                p.direct[pid] = _reported(ctx, qty, x, f"unmapped_instrument: {_source_id(x)}", why)
                continue
            secid, note = hit
            notes.append(note)
        n, more = _bonds(ctx, secid, qty, x)
        if n is None:
            p.direct[pid] = _reported(ctx, None, x, f"no_quantity: {_source_id(x)} ({secid})", notes + more)
            continue
        p.requests.append((secid, n))
        p.position_ids.append(pid)
        if notes + more:
            p.notes[pid] = notes + more
    return p


def merge(plan: BookPlan, outcomes: list[Outcome]) -> list[tuple[str, str, Outcome]]:
    """(position_id, book_id, outcome) in ``plan.order``; ``outcomes`` are ``value``'s, in ``plan.requests``
    order. A request's notes go first in its assumptions, or in the detail of a bond that is not valued."""
    if len(outcomes) != len(plan.requests):
        raise ValueError("one outcome per request")
    by_pid = dict(zip(plan.position_ids, outcomes))
    for pid, notes in plan.notes.items():
        o = by_pid[pid]
        if o.valuation is not None:
            o.valuation = replace(o.valuation, assumptions=(*notes, *o.valuation.assumptions))
        else:
            o.detail = "; ".join([*notes, *([o.detail] if o.detail else [])])
    return [(pid, book, plan.direct[pid] if pid in plan.direct else by_pid[pid]) for pid, book in plan.order]
