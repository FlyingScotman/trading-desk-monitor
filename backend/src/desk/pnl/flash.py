"""Day-over-day flash PnL of a bond position by exact repricing with core (slices S2, S4).

The position of ``D-1`` (its cashflows or coupon model, quantity and calibrated Z-spread ``z0``) is repriced
step by step until it reaches the market of ``D``. Each step changes one thing, so the components add up to
the total by construction. "Curves" are the curves the bond depends on: its discount curve (RUONIA OIS, the KBD
on a date without RUONIA, or the currency's curve: ``BondValuation.discount_curve_id``) and, for a floater,
its projection curve (RUONIA OIS, the KBD, or the key-rate projection):

==========  =================================================================  ==============
Step        Value of the D-1 position                                          Component
==========  =================================================================  ==============
V0          D-1 curves, D-1 valuation date, ``z0`` (= the D-1 dirty price)
V_carry     D-1 curves, **D valuation date**, ``z0``, plus cashflows received   ``carry``
V_roll      D-1 curves rolled to D (same rate per tenor), ``z0``               ``rolldown``
V_rates     **D curves**, ``z0``                                                ``rates``
V_spread    D curves, **z1** (the Z-spread calibrated on D)                     ``spread``
V1          the D dirty price                                                   ``other``
==========  =================================================================  ==============

- A fixed bond reprices its D-1 cashflows. A floater reprojects its coupons on each step's curves (core
  ``BondRiskEngine`` with the D-1 instrument's floating leg, ``BondValuation.floater``: the fixings known on D-1
  for the D-1 steps, those known on D for the D steps), so a projection-curve move is in ``rates`` as its DV01
  says, not in ``other``.
- ``carry`` is the time value on unchanged forwards and spread: core prices at the valuation
  date (the quote's trade date, see ``valuation.bonds``), so moving it on the D-1 curves
  realizes the curves' forwards. Coupons and redemptions paid in (D-1, D] count here.
- ``rolldown`` is the difference between "rates per tenor unchanged" and "forwards realized": the KBD's ZCYC
  parameters dated D, any other curve rolled by core ``roll_curve`` (its nodes moved by the days in between).
  A floater's fixings published between D-1 and D enter here.
- ``rates`` and ``spread`` are full repricings, so their second-order effects are inside
  them; ``convexity`` stays 0 on purpose. ``rates_linear`` (Σ over the curves of the D-1 bucket DV01 x that
  curve's move per pillar in the unit of its buckets) is ``rates`` to first order. An OFZ in RUONIA + basis (TDM#213):
  its basis risk (the KBD's par risk) x the KBD's par move, split by its factors (``rates_linear_ofz``): RUONIA (its
  RUONIA risk x the OIS par move) and the basis (the rest); ``rates`` itself is the full repricing of the KBD's move.
- ``other`` is what the D-1 position does not explain at the D market: a changed schedule
  (an offer passed, a new coupon fixed) or a quote whose price and accrued disagree.
- A bond valued by core at a fallback rung's price (``market_value`` / ``stale_price``, ``fallback.at_last_price``;
  ``model_price``, ``fallback.at_model_price``, TDM#441) takes the same steps: its price is the rung's, its flows and
  spread core's. A model price on one date and a market price on the other (``price_discovery``): the spread step, the
  model's Z against the market's, is price discovery, not a spread move, so it stays in ``other``
  (``price_source_switch``) and ``flag`` says the direction.

Why a PnL is in ``other`` (TDM#442): ``extra["other_reason"]`` (``pnl.reasons.other_reason``), on every PnL with an
unexplained part, here and on the paths without these steps; what cannot be decomposed stays in ``other``, nothing
is approximated in its place:

========================  =============================================================================================
``other_reason.code``     Path
========================  =============================================================================================
``flash_residual``        these steps (``explain``): ``other`` above; ``detail`` a changed horizon or schedule, else the
                          D price and accrued against the D-1 position
``price_source_switch``   these steps with a model price on one date (``price_discovery``), or the simple PnL so
``discount_curve_switch`` discounted on another curve on D-1 than on D (``orchestrator.attach_pnl``): the simple PnL
``no_curve_on_date``      a fallback rung because core refused the bond for a curve the date's market lacks (a floater on
                          a date without RUONIA OIS): the simple PnL, with the curve and the date
``core_refused``          a fallback rung because core refused the bond otherwise (its code): the simple PnL
``fallback_price``        a fallback rung off core for another reason (no price, terms core does not take): the simple
                          PnL (``valuation.fallback.simple_pnl``), with the rung
``yield_no_curve``        a foreign bond without a curve in its currency: the yield move (``fallback.yield_pnl``)
``reported_value``,       a report value (``pnl.direct``), for want of terms or not
``no_terms``
``fx_core_rest``          an FX deal by core: what its FX delta does not explain (``pnl.direct``)
``rates_core_rest``       a RUB swap or REPO by core, after its carry, rolldown and rates (``pnl.direct``)
========================  =============================================================================================

Breakdowns kept in ``extra`` (TDM#406, the PnL period screen: docs/architecture/briefs/PNL_PERIOD.md); they split
the components above and change none of them. Absent when not computable (a bond valued off core), never 0; nice to
have, they never cost a PnL: any error computing them leaves them out (logged at debug), the components as before:

==========================  ===========================================================================================
Key                         Definition
==========================  ===========================================================================================
``carry_coupon``            the coupon income of (D-1, D] on the D-1 schedule: ``q x (AI(D) - AI(D-1) + coupons paid in
                            (D-1, D])``, AI the accrued coupon per bond core computes at each valuation date on the D-1
                            instrument (``Instrument.accrued``; a floater's on the D-1 fixings, as ``V_carry``); a
                            foreign bond's in its currency x the D rate, as ``carry``. As the forward carry's coupon
                            (``valuation.bonds.BondCarry``)
``carry_pull``              ``carry - carry_coupon``: the clean value's drift at the held spread on the D-1 forwards
                            (pull to par, the time value of the flows)
``received_coupon_rub``,    ``received_rub`` split into the coupons and the principal (amortization, redemption) paid
``received_principal_rub``  in (D-1, D]; the coupons are also in ``carry_coupon``
``rates_linear_curves``     ``{published curve: {bucket: RUB}}``: the terms of ``rates_linear`` (D-1 bucket DV01 x that
                            curve's move; a foreign bond's at the D rate, as ``rates``), a bucket without a move left
                            out; they sum to ``rates_linear``. An OFZ in RUONIA + basis has only ``RUB OFZ`` (its
                            basis risk x the KBD's par move): its ``rates_linear_ruonia`` and ``rates_linear_basis``
                            split the same total by factor, not by bucket. A KBD floater (discounted on RUONIA) has
                            also ``RUB RUONIA`` = its (RUONIA less basis) risk x RUONIA's own move (TDM#467)
``curve_moves_bp``          ``{published curve: {bucket: bp}}``: the moves those terms use, in the unit of the buckets
                            (``FlashCurves.zero_move_bp``); an OFZ in RUONIA + basis also RUONIA's OIS par move
``prev``                    the D-1 inputs the steps start from, at the quantity of D (the run revalues the D-1
                            position with it): ``clean_pct``, ``accrued_per_bond_rub``, ``dirty_per_bond_rub``,
                            ``ytm_pct``, ``pv_rub``, ``dv01_rub``, ``cs01_rub`` and ``ofz_spr01_rub`` (as the fact
                            splits the spread risk), ``quantity``, ``risk`` (``{curve: {bucket: RUB}}`` as the fact
                            stores it), ``ofz_ruonia_risk`` (an OFZ in RUONIA + basis). ``z0_bp`` is its Z-spread
==========================  ===========================================================================================

- A foreign bond core values on the same curve on both dates (CNY RUSFAR or XCCY, USD/EUR FX or enabled par-yield
  proxies) takes the same steps in its currency on that curve (its flows, PV and
  Z-spread are in it); each component is converted at the D market rate, and the rate move on the D-1 PV,
  ``fx_delta_ccy x (rate_D - rate_D-1)``, is ``fx_gross`` (``orchestrator.with_cbr`` adds ``fx_gross_cbr``).
- Units of the linear terms (TDM#418): ``prev.risk()`` (and ``prev.ofz_ruonia``) is core's bucket DV01 in RUB at the
  D-1 market rate (core values a foreign bond in its currency and converts every sensitivity at its snapshot's rate,
  ``fx_translated_factor_risk``; ``BondValuation.fx_rate``). ``rates_linear``, ``rates_linear_curves`` and
  ``rates_linear_ruonia`` / ``_basis`` take it x ``rate_D / rate_D-1``: in RUB at the D rate, as ``rates``, so the
  day's FX move is in ``fx_gross`` only, never in the linear rates. A RUB bond's factor is 1. ``prev.risk`` in
  ``extra`` stays the D-1 fact's (RUB at the D-1 rate).

Check: ``carry + rolldown + rates + spread + other (+ fx_gross) == q * (dirty_D - dirty_D-1) + received``,
where both dirty prices come from the published valuations (RUB), not from the steps.

A position that is not priced on either date gets no PnL and a reason; it is never zeroed.
"""

from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from typing import TYPE_CHECKING, Any

import numpy as np
from rub_fixed_income import (
    RISK_BUCKETS,
    RISK_PILLARS,
    BondCashflow,
    BondRiskEngine,
    BondRiskRequest,
    CoreRejection,
    DayCount,
    DiscountCurve,
    FloatingCouponLeg,
    KeyRateCurveRequest,
    MarketSnapshot,
    PerpetualTail,
    ShockedCurveCache,
    ZcycParameters,
    kbd_discount_curve,
    kbd_effective_yield,
    kbd_zero_rate_bp,
    key_rate_projection_curve,
    key_rate_weights,
    resolve_tenor,
    roll_curve,
)

from ..curves.rates import KEY_RATE_CURVE_ID, RUONIA_OIS_CURVE_ID
from ..marketdata.adapter import KBD_CURVE_ID
from ..valuation.bonds import RISK_CURVES, SPREAD_CONVENTION, BondValuation, FloaterModel
from .reasons import FLASH_RESIDUAL, PRICE_SOURCE_SWITCH, other_reason

if TYPE_CHECKING:
    from ..orchestrator import EodContext

log = logging.getLogger(__name__)
MODEL_PRICE = "model_price"
"""The quality of a model price (``valuation.fallback``): a price of no market, from a spread (``price_discovery``)."""

METHOD = "desk-flash-exact-v2"
"""v2: on the bond's own curves (the RUONIA discount curve, a floater's projection curve reprojected); v1 repriced
fixed flows on the KBD only."""
METHOD_FX = "desk-flash-exact-fx-v1"
"""A foreign bond valued by core on the same curve on both dates: the steps in its currency and the FX move in
``fx_gross`` (``explain``)."""
IDENTITY_TOLERANCE_RUB = 0.01
PUBLISHED_TO_CORE = {v: k for k, v in RISK_CURVES.items()}


class NoPnl(Exception):
    def __init__(self, reason: str, detail: str = "") -> None:
        super().__init__(f"{reason}: {detail}" if detail else reason)
        self.reason = reason
        self.detail = detail


def kbd_par_yield_bp(params: ZcycParameters, tenor_years: float) -> float:
    """The KBD's par yield (bp) of an instrument paying an annual coupon to ``tenor_years``: ``(1 - DF(T)) / sum DF(i)``
    over the whole years, ``DF(t) = exp(-zero(t) t)`` at ACT/365F times (``kbd_discount_curve``); below a year the
    effective annual yield. Its level differs from core's par instruments by fractions of a bp (core rolls the coupon
    dates by months and accrues ACT/365F, here whole years and an accrual of 1); in a day's move, what the linear check
    uses, that difference cancels to a few hundredths of a bp."""
    if tenor_years < 1:
        return kbd_effective_yield(params, tenor_years) * 1e4
    n = round(tenor_years)

    def df(t: float) -> float:
        return math.exp(-kbd_zero_rate_bp(params, t) / 1e4 * t)
    return (1 - df(n)) / math.fsum(df(i) for i in range(1, n + 1)) * 1e4


PAR_CURVES = frozenset({RUONIA_OIS_CURVE_ID})
"""Curves whose bucket risk is in par quotes (``EodContext.quote_curves``), besides the KBD (``kbd_par_yield_bp``)."""


def par_rate_bp(c: DiscountCurve, tenor_years: float) -> float:
    """A curve's par rate (bp) at ``tenor_years``: the simple rate of one period to it below a year, else the par rate
    of an annual-coupon instrument over the whole years, the OIS quotes' shape (one period to 1Y, annual beyond), from
    the curve's discount factors at the pillars' days (``round(t x 365.25)``) and its time basis."""
    yf = c.convention.time_day_count.year_fraction

    def at(t: float) -> date:
        return c.curve_date + timedelta(days=max(1, round(t * 365.25)))
    if tenor_years < 1:
        d = at(tenor_years)
        return (1 / c.discount_factor(d) - 1) / yf(c.curve_date, d) * 1e4
    ends = [at(i) for i in range(1, round(tenor_years) + 1)]
    annuity = math.fsum(yf(s, e) * c.discount_factor(e) for s, e in zip([c.curve_date, *ends], ends))
    return (1 - c.discount_factor(ends[-1])) / annuity * 1e4


def _zero(c: DiscountCurve, t: float) -> float:
    d = c.curve_date + timedelta(days=max(1, round(t * 365.25)))
    return -math.log(c.discount_factor(d)) / c.convention.time_day_count.year_fraction(c.curve_date, d)


@dataclass(frozen=True)
class FlashCurves:
    """The curves of the steps by core curve ID: D-1, D-1 rolled to D, and D. The KBD under ``KBD_CURVE_ID``
    (its roll: the D-1 ZCYC parameters dated D); the other discount curves roll via core ``roll_curve``.
    The risk markets provide KRS quotes. Exact flash PnL builds their projections with the coupon's observation rule."""

    prev: ZcycParameters
    cur: ZcycParameters
    prev_curves: dict[str, DiscountCurve]
    roll_curves: dict[str, DiscountCurve]
    cur_curves: dict[str, DiscountCurve]
    prev_market: MarketSnapshot | None = None
    cur_market: MarketSnapshot | None = None
    prev_risk_market: MarketSnapshot | None = None
    cur_risk_market: MarketSnapshot | None = None
    _moves: dict[str, dict[str, float]] = field(default_factory=dict, repr=False, compare=False)
    _key_projections: dict[tuple, tuple[DiscountCurve, DiscountCurve, DiscountCurve]] = field(
        default_factory=dict, repr=False, compare=False)

    @classmethod
    def from_contexts(cls, prev: EodContext, cur: EodContext) -> FlashCurves:
        return cls.build(prev.kbd, cur.kbd, prev.curve, cur.curve, prev_market=prev.core_market,
                         cur_market=cur.core_market, prev_risk_market=prev.risk_market, cur_risk_market=cur.risk_market)

    @classmethod
    def build(cls, prev: ZcycParameters, cur: ZcycParameters,
              prev_curve: DiscountCurve | None = None, cur_curve: DiscountCurve | None = None, *,
              prev_market: MarketSnapshot | None = None, cur_market: MarketSnapshot | None = None,
              prev_risk_market: MarketSnapshot | None = None, cur_risk_market: MarketSnapshot | None = None
              ) -> FlashCurves:
        """The KBD is core's (``kbd_discount_curve``), as in the valuations; the other curves are the markets'."""
        if prev.trade_date >= cur.trade_date:
            raise ValueError(f"previous curve {prev.trade_date} is not before {cur.trade_date}")
        p = {KBD_CURVE_ID: prev_curve or kbd_discount_curve(prev)}
        r = {KBD_CURVE_ID: kbd_discount_curve(prev, cur.trade_date)}
        c = {KBD_CURVE_ID: cur_curve or kbd_discount_curve(cur)}
        if prev_market is not None and cur_market is not None:
            now = {e.curve_id: e.curve for e in cur_market.curves if isinstance(e.curve, DiscountCurve)}
            for e in prev_market.curves:
                if isinstance(e.curve, DiscountCurve) and e.curve_id in now and e.curve_id != KBD_CURVE_ID:
                    p[e.curve_id], c[e.curve_id] = e.curve, now[e.curve_id]
                    r[e.curve_id] = roll_curve(e.curve, now[e.curve_id].curve_date)
        return cls(prev, cur, p, r, c, prev_market, cur_market, prev_risk_market, cur_risk_market)

    @property
    def prev_curve(self) -> DiscountCurve:
        return self.prev_curves[KBD_CURVE_ID]

    @property
    def roll_curve(self) -> DiscountCurve:
        return self.roll_curves[KBD_CURVE_ID]

    @property
    def cur_curve(self) -> DiscountCurve:
        return self.cur_curves[KBD_CURVE_ID]

    def curve_move_bp(self, curve_id: str = KBD_CURVE_ID) -> dict[str, float]:
        """The move per risk pillar at the same tenor of ``curve_id`` in the unit of its bucket DV01 (empty when the
        curve is not on both dates): the KBD's par yield of an annual-coupon instrument by its parameters
        (``kbd_par_yield_bp``, the unit of ``rub_ofz_kbd_v3``; the 1M-6M buckets carry no KBD risk); the RUONIA OIS
        curve's par rate (``par_rate_bp``) or the KRS mids mapped to the core risk buckets; another curve's
        continuously compounded zero rate at the pillar's date counted in days (``round(t x 365.25)``) on its own
        time basis, as its bucket shifts read it."""
        if curve_id not in self._moves:
            if curve_id == KBD_CURVE_ID:
                out = {b: kbd_par_yield_bp(self.cur, t) - kbd_par_yield_bp(self.prev, t)
                       for b, t in zip(RISK_BUCKETS, RISK_PILLARS)}
            elif curve_id == KEY_RATE_CURVE_ID:
                old, new = self.key_rate_requests()
                out = _key_rate_moves(old, new) if old is not None and new is not None else {}
            elif curve_id in self.cur_curves and curve_id in PAR_CURVES:
                out = {b: par_rate_bp(self.cur_curves[curve_id], t) - par_rate_bp(self.prev_curves[curve_id], t)
                       for b, t in zip(RISK_BUCKETS, RISK_PILLARS)}
            elif curve_id in self.cur_curves:
                out = {b: (_zero(self.cur_curves[curve_id], t) - _zero(self.prev_curves[curve_id], t)) * 1e4
                       for b, t in zip(RISK_BUCKETS, RISK_PILLARS)}
            else:
                out = {}
            self._moves[curve_id] = out
        return self._moves[curve_id]

    def key_rate_requests(self) -> tuple[KeyRateCurveRequest | None, KeyRateCurveRequest | None]:
        def request(m: MarketSnapshot | None) -> KeyRateCurveRequest | None:
            return next((e.curve for e in m.curves if isinstance(e.curve, KeyRateCurveRequest)), None) if m else None

        return request(self.prev_risk_market), request(self.cur_risk_market)

    def key_rate_projections(self, fl: FloaterModel) -> tuple[DiscountCurve, DiscountCurve, DiscountCurve]:
        old, new = self.key_rate_requests()
        if old is None or new is None:
            raise NoPnl("curve_missing", "RUB KEY: no KRS quotes on both dates")
        leg = fl.instrument.coupon_leg
        assert isinstance(leg, FloatingCouponLeg)
        rule = leg.rule
        calendars = {previous: self.market(previous).point_in_time_fixing(leg.fixing_id).calendar
                     for previous in (True, False)}
        key = calendars[True], calendars[False], rule.rate_day_count, rule.observation_days
        if key not in self._key_projections:
            def build(request: KeyRateCurveRequest, previous: bool) -> DiscountCurve:
                market = self.market(previous, key_rate=True)
                ois = market.curve(RUONIA_OIS_CURVE_ID).curve
                discount = (self.prev_curves if previous else self.cur_curves)[RUONIA_OIS_CURVE_ID]
                forward = request.bind_ruonia(ois).curve(ruonia=discount)
                return key_rate_projection_curve(forward, calendars[previous], rate_day_count=rule.rate_day_count,
                                                 observation_days=rule.observation_days)

            prev, cur = build(old, True), build(new, False)
            self._key_projections[key] = (prev, roll_curve(prev, cur.curve_date), cur)
        return self._key_projections[key]

    def market(self, prev: bool, *, key_rate: bool = False) -> MarketSnapshot:
        if key_rate:
            m = self.prev_risk_market if prev else self.cur_risk_market
        else:
            m = self.prev_market if prev else self.cur_market
        if m is None:
            raise NoPnl("no_market", "a floater needs the fixings of both dates")
        return m


def _key_rate_moves(old: KeyRateCurveRequest, new: KeyRateCurveRequest) -> dict[str, float]:
    """Fit matched tenor moves to the ACT/ACT ISDA weights used by D-1 KRS risk."""
    mids = {q.tenor: q.mid for q in new.build.quotes}
    weights, moves = [], []
    for quote in old.build.quotes:
        if quote.tenor in mids:
            end = resolve_tenor(old.build.trade_date, quote.tenor, old.build.calendar).end_date
            t = DayCount.ACT_ACT_ISDA.year_fraction(old.business_date, end)
            weights.append(key_rate_weights(t))
            moves.append((mids[quote.tenor] - quote.mid) * 10_000)
    if not moves:
        return {}
    # Keep a parallel move parallel even when several bucket weights are collinear.
    level = math.fsum(moves) / len(moves)
    shifts = np.linalg.lstsq(weights, np.asarray(moves) - level, rcond=None)[0] + level
    return dict(zip(RISK_BUCKETS, map(float, shifts)))


@dataclass(frozen=True)
class FlashPnl:
    secid: str
    quantity: float
    prev_date: date
    as_of: date
    prev_valuation_date: date
    valuation_date: date
    z0_bp: float
    z1_bp: float
    v0: float
    v_carry: float
    v_roll: float
    v_rates: float
    v_spread: float
    v1: float
    received_rub: float
    carry: float
    rolldown: float
    rates: float
    spread: float
    other: float
    total: float
    """q * (dirty_D - dirty_D-1) + received, from the two valuations."""
    identity_error: float
    rates_linear: float
    """Σ over the curves of the D-1 bucket DV01 × that curve's zero move per pillar: the first-order estimate of
    ``rates``. In RUB at the D rate, as ``rates``: a foreign bond's D-1 DV01 (RUB at the D-1 rate) x ``rate_D /
    rate_D-1`` (module docstring, TDM#418)."""
    price_basis: tuple[str, str]
    fx_gross: float = 0.0
    """The FX revaluation of a foreign-face bond (``pnl.direct.split_fx``) at the market rates (MOEX 19:00,
    ``fallback.FX_MARKET``), taken out of ``other``; 0 for a RUB bond."""
    fx_gross_cbr: float | None = None
    """The same FX revaluation at the CBR rates in force (the official basis, DATA_CONTRACT §0.6); None for a RUB bond
    or without a CBR rate on either date."""
    ccy: str = "RUB"
    """A foreign bond explained by core in its currency (``explain``): its face currency; ``v0`` .. ``v1`` are then
    in it, the components and ``received_rub`` (at the D rate) in RUB."""
    fx_delta_ccy: float = 0.0
    """A foreign bond: the FX delta of D-1 in its currency (the D-1 position PV, ``v0``), what ``fx_gross`` and
    ``fx_gross_cbr`` multiply by the rate move."""
    fx_rates: tuple[float, float] | None = None
    """A foreign bond: the market rates of D-1 and D its valuations were converted at (RUB per unit)."""
    rates_linear_ofz: tuple[float, float] | None = None
    """An OFZ in RUONIA + basis (``BondValuation.ofz_ruonia``, TDM#213): ``rates_linear`` by its two factors, RUONIA (its
    D-1 RUONIA risk x the OIS par move) and the basis (the rest). ``rates_linear`` is its basis risk (the KBD's par risk)
    x the KBD's par move: the day moved the KBD itself, and a RUONIA move with the KBD's par yields unchanged moves the
    bond by nothing to first order (its RUONIA risk is its basis risk x the KBD's par move per OIS quote), not by its row's
    ``RUB RUONIA`` (RUONIA minus the basis: the scenarios' coordinates, ``valuation.bonds.ofz_levels``). None for every
    other bond."""
    fx_funding: float = 0.0
    """A foreign bond funded in its currency (OQ-04, TDM#54, TDM#266): the FX revaluation of its currency OCP liability
    held over the day, the D-1 dirty MV (``publish.fx_liability``: negative for a long when the rate rises), set by the
    run; ``fx_gross + fx_funding`` is the bond's FX net of its funding: the revaluation of yesterday's OCP, ≈ 0 after
    the transfer (the day's FX PnL is in the OCP). Outside ``explained`` and ``total`` (the position's MV change), as ``funding``."""
    fx_funding_cbr: float | None = None
    """The same at the CBR rates in force; None without them or without a liability."""
    carry_coupon: float | None = None
    """The coupon part of ``carry`` (module docstring, ``extra``); None without the D-1 instrument's accrued."""
    received_coupon_rub: float | None = None
    """The coupons of ``received_rub``; None without the D-1 coupon flows."""
    rates_linear_curves: dict[str, dict[str, float]] | None = field(default=None, compare=False)
    """``rates_linear`` by published curve and bucket."""
    curve_moves_bp: dict[str, dict[str, float]] | None = field(default=None, compare=False)
    """The moves of ``rates_linear_curves`` (and RUONIA's of ``rates_linear_ofz``) by published curve and bucket."""
    prev_inputs: dict[str, Any] | None = field(default=None, compare=False)
    """The D-1 inputs (``extra["prev"]``)."""
    flag: str = ""
    """Set when a model price is on either side (``price_discovery``; the simple PnL's too): the PnL is then partly
    price discovery, not a market move."""
    other_reason: dict[str, Any] | None = field(default=None, compare=False)
    """Why the PnL is (partly) in ``other`` (module docstring, ``pnl.reasons.other_reason``): ``extra["other_reason"]``."""
    new_trades: float = 0.0
    """The PnL of the day's trades in this position (``pnl.new_trades``, TDM#557): each trade from its price to the
    day's valuation (a sale: from the valuation to its price). The components above are the position of the start of
    the day (``start_quantity``); ``total`` holds this too. 0 for a position nobody traded today."""
    start_quantity: float | None = None
    """The position changed by the day's trades: the number of bonds the components above are measured on (the
    start of the day; 0 for a position opened today); None for a position not traded (``quantity`` is then that)."""
    pnl_on_row: str | None = None
    """A lot of a bond the day's trades changed, in a book with the report of the day: the bond's PnL (the start of the
    day's and the trades') is on this other lot of it, this one has none (``extra["pnl_on_row"]``)."""
    trades: list[dict[str, Any]] | None = field(default=None, compare=False)
    """Each trade of the day in the position with its PnL (``pnl.new_trades.trade_pnl``): ``extra["trades"]``."""
    assumption: dict[str, Any] | None = field(default=None, compare=False)
    """A PnL on an assumption instead of a missing one (``pnl.reasons.assumption``, TDM#576): ``extra["assumption"]``."""
    yield_move: float | None = None
    """Repricing at the changed yield when the curve attribution is unavailable."""
    curve_source_changed: dict[str, str] | None = field(default=None, compare=False)
    """FX-implied curve ID and the sources of its long-end points on D-1 and D."""

    @property
    def carry_pull(self) -> float | None:
        return None if self.carry_coupon is None else self.carry - self.carry_coupon

    @property
    def received_principal_rub(self) -> float | None:
        return None if self.received_coupon_rub is None else self.received_rub - self.received_coupon_rub

    @property
    def explained(self) -> float:
        return (self.carry + self.rolldown + self.rates + self.spread + (self.yield_move or 0.0)
                + self.other + self.fx_gross + self.new_trades)

    def as_tdm(self) -> dict[str, float]:
        """The ``pnl`` dict of a ``tdm`` position (writer PNL_COLS)."""
        return {"carry": self.carry, "rolldown": self.rolldown, "rates": self.rates, "spread": self.spread,
                **({"yield_move": self.yield_move} if self.yield_move is not None else {}),
                "convexity": 0.0, "other": self.other, "fx_gross": self.fx_gross, "fx_funding": self.fx_funding,
                "new_trades": self.new_trades, **({"fx_gross_cbr": self.fx_gross_cbr} if self.fx_gross_cbr is not None else {}),
                **({"fx_funding_cbr": self.fx_funding_cbr} if self.fx_funding_cbr is not None else {})}

    def extra(self) -> dict[str, Any]:
        fx = {} if self.fx_rates is None else {
            "ccy": self.ccy, "fx_rates": [self.fx_rates[0], self.fx_rates[1]], "fx_delta": self.fx_delta_ccy,
            "note": f"in {self.ccy} on its own curve; components x the D rate {self.fx_rates[1]:g}, fx_gross = FX delta "
                    f"D-1 {self.fx_delta_ccy:,.2f} {self.ccy} x ({self.fx_rates[1]:g} - {self.fx_rates[0]:g})"}
        return {
            "method": METHOD_FX if self.fx_rates is not None else METHOD, "prev_date": self.prev_date.isoformat(),
            "prev_valuation_date": self.prev_valuation_date.isoformat(), "z0_bp": round(self.z0_bp, 4),
            "z1_bp": round(self.z1_bp, 4), "received_rub": self.received_rub, "total": self.total,
            "identity_error": self.identity_error, "rates_linear": self.rates_linear,
            **({"rates_linear_ruonia": self.rates_linear_ofz[0], "rates_linear_basis": self.rates_linear_ofz[1]}
               if self.rates_linear_ofz is not None else {}),
            "prev_price_basis": self.price_basis[0], **fx, **self.tags(), **self.breakdown(),
        }

    def tags(self) -> dict[str, Any]:
        """``flag``, ``other_reason`` and the day's trades (``start_quantity``, ``trades``) in ``extra``, when set."""
        return {**({"flag": self.flag} if self.flag else {}),
                **({"other_reason": self.other_reason} if self.other_reason else {}),
                **({"curve_source_changed": self.curve_source_changed} if self.curve_source_changed else {}),
                **({"assumption": self.assumption} if self.assumption else {}),
                **({"start_quantity": self.start_quantity} if self.start_quantity is not None else {}),
                **({"pnl_on_row": self.pnl_on_row} if self.pnl_on_row else {}),
                **({"trades": _json_safe(self.trades)} if self.trades else {})}

    def breakdown(self) -> dict[str, Any]:
        """The keys of TDM#406 in ``extra`` (module docstring), JSON-safe: a pair whose value is not finite left out,
        a non-finite number in a map null; an error leaves them all out (nice to have, never fails the run)."""
        try:
            return self._breakdown()
        except Exception as e:  # noqa: BLE001 - the components are kept without the breakdowns
            log.debug("flash PnL breakdown left out: %s: %s", type(e).__name__, e)
            return {}

    def _breakdown(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for a, b, x, y in (("carry_coupon", "carry_pull", self.carry_coupon, self.carry_pull),
                           ("received_coupon_rub", "received_principal_rub", self.received_coupon_rub,
                            self.received_principal_rub)):
            if _finite(x) is not None and _finite(y) is not None:
                out[a], out[b] = x, y
        for k, v in (("rates_linear_curves", self.rates_linear_curves), ("curve_moves_bp", self.curve_moves_bp),
                     ("prev", self.prev_inputs)):
            if v:
                out[k] = _json_safe(v)
        return out


BREAKDOWN_KEYS = ("carry_coupon", "carry_pull", "received_coupon_rub", "received_principal_rub", "rates_linear_curves",
                  "curve_moves_bp", "prev")
"""The keys of ``FlashPnl.breakdown``: kept in the store's ``pnl.extra`` (``publish.desk_run``), which the PnL period
API reads, not in the fact's copy of it (``publish.tdm_run.pnl_extra``), whose shape stays as it was."""
STORE_ONLY_KEYS = (*BREAKDOWN_KEYS, "other_reason", "start_quantity", "trades", "pnl_on_row")
"""``BREAKDOWN_KEYS`` and the reason of the unexplained (TDM#442): the store's ``pnl.extra`` only."""


def _finite(x: Any) -> float | None:
    return float(x) if isinstance(x, int | float) and not isinstance(x, bool) and math.isfinite(x) else None


def _json_safe(v: Any) -> Any:
    if isinstance(v, dict):
        return {k: _json_safe(x) for k, x in v.items()}
    if isinstance(v, list | tuple):
        return [_json_safe(x) for x in v]
    return v if isinstance(v, str) or v is None else _finite(v)


def _pv(flows: tuple[BondCashflow, ...], settlement: date, curve: DiscountCurve, spread_bp: float,
        spread_kind: str, quantity: float, cache: ShockedCurveCache, tail: PerpetualTail | None = None) -> float:
    """Position PV of the flows after ``settlement`` and a never-called perpetual's ``tail`` (TDM#35); 0 when none
    is left (redeemed in between)."""
    if tail is None and not any(f.payment_date > settlement and f.amount > 0 for f in flows):
        return 0.0
    engine = BondRiskEngine(
        BondRiskRequest(cashflows=flows, settlement_date=settlement, curve=curve,
                        spread_convention=SPREAD_CONVENTION, spread_kind=spread_kind,  # type: ignore[arg-type]
                        spread_bp=spread_bp, quantity=quantity, perpetual_tail=tail),
        curve_cache=cache,
    )
    return engine.base_price_rub * quantity


def _pv_floater(fl: FloaterModel, settlement: date, market: MarketSnapshot, curve: DiscountCurve,
                projection: DiscountCurve | None, spread_bp: float, spread_kind: str, quantity: float,
                cache: ShockedCurveCache) -> float:
    """Position PV of a floater after ``settlement``: its principal, and its coupons projected on ``projection``
    (None: ``curve`` projects and discounts) with the fixings of ``market``, as core values it; a never-called
    floating perpetual's continued leg and tail (``FloaterModel.tail``, TDM#35)."""
    inst = fl.instrument
    principal = tuple(BondCashflow(f.payment_date, f.amount) for f in inst.cashflows(
        after=settlement, horizon=fl.horizon_date, offer=fl.offer))
    if fl.tail is None and not any(f.amount > 0 for f in principal):
        return 0.0
    leg = inst.floating_leg(market, horizon=fl.horizon_date, strike_guard_bp=fl.guard_bp)
    engine = BondRiskEngine(
        BondRiskRequest(cashflows=principal, settlement_date=settlement, curve=curve,
                        spread_convention=SPREAD_CONVENTION, spread_kind=spread_kind,  # type: ignore[arg-type]
                        spread_bp=spread_bp, quantity=quantity, floating_leg=leg, projection_curve=projection,
                        perpetual_tail=fl.tail),
        curve_cache=cache,
    )
    return engine.base_price_rub * quantity


def _coupon_income(prev: BondValuation, fl: FloaterModel | None, curves: FlashCurves, s0: date, s1: date
                   ) -> tuple[float | None, float | None]:
    """The D-1 position's coupons paid in (s0, s1] and its coupon income over it (module docstring,
    ``carry_coupon``), in the flows' currency; (None, None) without its coupon flows, its instrument or an accrued.
    Any error is a missing breakdown, never a failed PnL (logged at debug)."""
    try:
        flows, q = prev.cashflows, prev.quantity
        if prev.instrument is None or len(prev.coupons) != len(flows):
            return None, None
        received = q * math.fsum(c for d, c in prev.coupons if s0 < d <= s1)
    except Exception as e:  # noqa: BLE001 - nice to have: the PnL itself as before
        log.debug("flash PnL received coupons left out: %s: %s", type(e).__name__, e)
        return None, None
    try:
        key_rate = fl is not None and getattr(fl.instrument.coupon_leg, "projection_curve_id", None) == KEY_RATE_CURVE_ID
        market = curves.market(True, key_rate=key_rate) if fl is not None else None  # D-1 fixings, as V_carry
        a0, a1 = prev.instrument.accrued(s0, market), prev.instrument.accrued(s1, market)
        return received, q * (a1 - a0) + received
    except Exception as e:  # noqa: BLE001 - an indexed leg (no CPI series), a floater core cannot accrue, a bug:
        log.debug("flash PnL carry split left out: %s: %s", type(e).__name__, e)  # no split, the PnL as before
        return received, None


def _linear_terms(used: list[tuple[str, dict[str, float], dict[str, float]]], ofz_ruonia: dict[str, float],
                  d_ois: dict[str, float] | None) -> tuple[dict[str, dict[str, float]] | None,
                                                       dict[str, dict[str, float]] | None]:
    """``rates_linear_curves`` and ``curve_moves_bp`` from the (curve, D-1 bucket risk, move) of ``rates_linear``
    (and RUONIA's OIS move of an OFZ in RUONIA + basis); (None, None) on any error (logged at debug)."""
    try:
        terms: dict[str, dict[str, float]] = {}
        moves: dict[str, dict[str, float]] = {}
        for c, bs, move in used:
            if keep := [b for b in bs if b in move]:
                terms[c] = {b: bs[b] * move[b] for b in keep}
                moves[c] = {b: move[b] for b in keep}
        if d_ois is not None and (keep := [b for b in ofz_ruonia if b in d_ois]):
            moves[RISK_CURVES[RUONIA_OIS_CURVE_ID]] = {b: d_ois[b] for b in keep}
        return terms or None, moves or None
    except Exception as e:  # noqa: BLE001 - nice to have: the PnL itself as before
        log.debug("flash PnL linear terms left out: %s: %s", type(e).__name__, e)
        return None, None


def _prev_inputs(prev: BondValuation) -> dict[str, Any] | None:
    """``extra["prev"]``: the D-1 valuation the steps start from, in the fact's fields (``publish.tdm_run``); None on
    any error (logged at debug), never a failed PnL."""
    try:
        return _prev_fields(prev)
    except Exception as e:  # noqa: BLE001 - nice to have: the PnL itself as before
        log.debug("flash PnL D-1 inputs left out: %s: %s", type(e).__name__, e)
        return None


def _prev_fields(prev: BondValuation) -> dict[str, Any]:
    cs, kind = prev.spread01_rub, prev.spread_kind
    return {
        "clean_pct": prev.clean_pct, "accrued_per_bond_rub": prev.accrued_rub, "dirty_per_bond_rub": prev.dirty_rub,
        "ytm_pct": prev.ytm_pct, "pv_rub": prev.pv_rub, "dv01_rub": prev.dv01_rub,
        "cs01_rub": cs if kind == "credit" else 0.0, "ofz_spr01_rub": cs if kind == "ofz" else 0.0,
        "quantity": prev.quantity,
        "risk": {c: dict(bs) for c, bs in prev.risk().items() if any(bs.values())},
        **({"ofz_ruonia_risk": dict(prev.ofz_ruonia)} if prev.ofz_ruonia else {}),
    }


def _residual(prev: BondValuation, cur: BondValuation, s1: date) -> str:
    """``flash_residual``'s detail: what the D-1 position may not explain at the D market (its horizon, its schedule:
    the dates of a floater's flows, a fixed bond's amounts too), else the D quote itself."""
    if prev.horizon_date != cur.horizon_date:
        return f"horizon {prev.horizon_date} -> {cur.horizon_date}"

    def flows(v: BondValuation) -> list[tuple[date, float]]:
        return [(f.payment_date, 0.0 if v.floater else round(f.amount, 6)) for f in v.cashflows if f.payment_date > s1]
    if flows(prev) != flows(cur):
        return "schedule changed"
    return "the D price and accrued against the D-1 position on the D market"


def price_discovery(pnl: FlashPnl, prev: BondValuation, cur: BondValuation) -> FlashPnl:
    """``pnl`` of a bond on core on both dates (``explain``) with a model price on one date and a market one on the other
    (TDM#441): its spread step goes to ``other`` (``price_source_switch``, the module docstring; ``spread_rub`` that step,
    ``residual_rub`` the flash's own rest), ``flag`` says the direction; a model price on both dates keeps its spread step (the model's own Z: carried, or the medians' move),
    flagged; ``pnl`` as is without a model price."""
    qs = (prev.quality, cur.quality)
    if MODEL_PRICE not in qs:
        return pnl
    if qs[0] == qs[1]:
        return replace(pnl, flag="model price on both dates")
    way = "model -> market" if qs[0] == MODEL_PRICE else "market -> model"
    return replace(pnl, spread=0.0, other=pnl.other + pnl.spread, flag=f"price discovery: {way}",
                   other_reason=other_reason(PRICE_SOURCE_SWITCH, way, spread_rub=pnl.spread, residual_rub=pnl.other))


def explain(prev: BondValuation, cur: BondValuation, curves: FlashCurves,
            cache: ShockedCurveCache | None = None) -> FlashPnl:
    """Flash PnL from ``prev`` (valued on ``curves.prev_curves``) to ``cur`` (on ``curves.cur_curves``), both
    discounted on the same curve (``discount_curve_id``). ``orchestrator.attach_pnl`` handles a change of curve."""
    if prev.secid != cur.secid:
        raise ValueError(f"{prev.secid} vs {cur.secid}")
    if abs(prev.quantity - cur.quantity) > 1e-9:
        raise NoPnl("quantity_changed", f"{prev.quantity:g} -> {cur.quantity:g}: trades of the day are not in S2")
    if prev.spread_kind != cur.spread_kind:
        raise NoPnl("spread_kind_changed", f"{prev.spread_kind} -> {cur.spread_kind}")
    if cur.valuation_date <= prev.valuation_date:
        raise NoPnl("stale_quote", f"trade date {cur.valuation_date}, previous {prev.valuation_date}")
    disc = prev.discount_curve_id or KBD_CURVE_ID
    if (cur.discount_curve_id or KBD_CURVE_ID) != disc:
        raise NoPnl("discount_curve_changed", f"{prev.spread_curve} -> {cur.spread_curve}")
    fl = prev.floater
    proj = getattr(fl.instrument.coupon_leg, "projection_curve_id", None) if fl else None
    two = proj is not None and proj != disc
    key_rate = proj == KEY_RATE_CURVE_ID
    if missing := [c for c in (disc, *((proj,) if two and not key_rate else ())) if c not in curves.cur_curves]:
        raise NoPnl("curve_missing", f"{', '.join(missing)}: not built on both dates")
    # A foreign bond (core 0.34): its flows and curve are in its currency, the steps too; the components are
    # converted at the D rate and the rate move on the D-1 PV is fx_gross, so they add up to the RUB total.
    fx = prev.foreign or cur.foreign
    if fx and (prev.fx_rate is None or cur.fx_rate is None or prev.fx_rate[0] != cur.fx_rate[0]):
        raise NoPnl("no_prev_fx_rate", f"{prev.secid}: core FX rate {prev.fx_rate} on {prev.valuation_date}, "
                    f"{cur.fx_rate} on {cur.valuation_date}")
    ccy, f0, f1 = (prev.fx_rate[0], prev.fx_rate[1], cur.fx_rate[1]) if fx else ("RUB", 1.0, 1.0)  # type: ignore[index]
    cache = cache or ShockedCurveCache()
    q, kind, flows = prev.quantity, prev.spread_kind, prev.cashflows
    s0, s1 = prev.valuation_date, cur.valuation_date

    def pv(s: date, step: dict[str, DiscountCurve], z: float, on_d: bool,
           key_projection: DiscountCurve | None = None) -> float:
        if fl is None:
            return _pv(flows, s, step[disc], z, kind, q, cache, prev.perpetual_tail)
        projection = key_projection if key_rate else step[proj] if two else None  # type: ignore[index]
        return _pv_floater(fl, s, curves.market(not on_d), step[disc], projection,
                           z, kind, q, cache)

    try:
        kp, kr, kc = curves.key_rate_projections(fl) if fl and key_rate else (None, None, None)
        v0 = pv(s0, curves.prev_curves, prev.z_spread_bp, False, kp)
        received = q * sum(f.amount for f in flows if s0 < f.payment_date <= s1)
        v_carry = pv(s1, curves.prev_curves, prev.z_spread_bp, False, kp) + received
        v_roll = pv(s1, curves.roll_curves, prev.z_spread_bp, True, kr) + received
        v_rates = pv(s1, curves.cur_curves, prev.z_spread_bp, True, kc) + received
        v_spread = pv(s1, curves.cur_curves, cur.z_spread_bp, True, kc) + received
    except (ValueError, RuntimeError, CoreRejection) as e:
        raise NoPnl("core_error", str(e)) from e
    # The D-1 risk is in RUB at the D-1 rate (core converts a foreign bond's sensitivities at its snapshot's rate,
    # ``fx_translated_factor_risk``; TDM#418): x f1 / f0 puts the linear terms at the D rate, as ``rates`` (1 for RUB).
    linear, kbd, to_d = 0.0, RISK_CURVES[KBD_CURVE_ID], f1 / f0
    used: list[tuple[str, dict[str, float], dict[str, float]]] = []  # the same terms by bucket (TDM#406)
    for c, bs in prev.risk().items():
        if prev.ofz_ruonia and c != kbd and fl is None:  # an OFZ in RUONIA + basis: the KBD's own move is its first order
            continue  # (below). A KBD floater (TDM#467) is discounted on RUONIA: its RUB RUONIA (RUONIA less the basis,
            # the discount) moves with RUONIA's own move, B dK + (R - B) dO, so the basis part is B (dK - dO), not B dK - R dO
        move = curves.curve_move_bp(PUBLISHED_TO_CORE.get(c, c))
        bs = {b: x * to_d for b, x in bs.items()}
        linear += sum(x * move.get(b, 0.0) for b, x in bs.items())
        used.append((c, bs, move))
    ofz, d_ois = None, None
    ofz_ruonia = {b: x * to_d for b, x in prev.ofz_ruonia.items()}
    if ofz_ruonia:  # RUONIA + basis: the day moved the KBD itself (dK), so B dK; RUONIA's part R dO, the rest basis
        d_ois = curves.curve_move_bp(RUONIA_OIS_CURVE_ID)
        ruonia = math.fsum(x * d_ois.get(b, 0.0) for b, x in ofz_ruonia.items())
        ofz = (ruonia, linear - ruonia)
    terms, moves = _linear_terms(used, ofz_ruonia, d_ois)
    coupon_received, coupon = _coupon_income(prev, fl, curves, s0, s1)
    v1 = q * cur.dirty_rub / f1 + received
    total = q * (cur.dirty_rub - prev.dirty_rub) + received * f1
    out = FlashPnl(
        secid=prev.secid, quantity=q, prev_date=curves.prev.trade_date, as_of=curves.cur.trade_date,
        prev_valuation_date=s0, valuation_date=s1, z0_bp=prev.z_spread_bp, z1_bp=cur.z_spread_bp,
        v0=v0, v_carry=v_carry, v_roll=v_roll, v_rates=v_rates, v_spread=v_spread, v1=v1,
        received_rub=received * f1,
        carry=(v_carry - v0) * f1, rolldown=(v_roll - v_carry) * f1, rates=(v_rates - v_roll) * f1,
        spread=(v_spread - v_rates) * f1, other=(v1 - v_spread) * f1, total=total, identity_error=0.0,
        rates_linear=linear, price_basis=(prev.price_basis, cur.price_basis), rates_linear_ofz=ofz,
        fx_gross=v0 * (f1 - f0) if fx else 0.0,
        **({"ccy": ccy, "fx_delta_ccy": v0, "fx_rates": (f0, f1)} if fx else {}),
        carry_coupon=None if coupon is None else coupon * f1,
        received_coupon_rub=None if coupon_received is None else coupon_received * f1,
        rates_linear_curves=terms or None, curve_moves_bp=moves or None, prev_inputs=_prev_inputs(prev),
        other_reason=other_reason(FLASH_RESIDUAL, _residual(prev, cur, s1)),
    )
    err = out.explained - total
    object.__setattr__(out, "identity_error", err)
    if abs(err) > IDENTITY_TOLERANCE_RUB + 1e-9 * abs(prev.pv_rub):
        raise NoPnl("identity_failed", f"components {out.explained:.2f} vs total {total:.2f} (error {err:.2f})")
    return out
