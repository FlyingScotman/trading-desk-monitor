"""Trading Desk Monitor backend (system docs: docs/architecture/04_BACKEND.md)."""

from __future__ import annotations

import os

__version__ = "0.2.40"

# Bumped by hand when a change makes a run compute something else from the same inputs (valuation, PnL, risk
# buckets, coverage). A run records ``logic_version()`` in its lineage; the autopilot recomputes the latest positions
# date once when its default run was made by another logic version; the backfill (desk.backfill, R23) recomputes the
# older dates in the background.
VALUATION_VERSION = 48  # 2: risk per curve (R8); 3: static display fields (R9 D1-D6, D8: names, coupons, issuers);
# 4: RUB bonds discounted on RUONIA OIS + Z-spread, flash PnL on the bond's own curves;
# 5: a key-rate floater on a fallback rung books its projection on RUB KEY, the run log names missing rates inputs
# 6: a bond's offer, its next 18 months of flows and the day's quote (G-spread, volume) in extra (concept pages)
# 7: the issuer's group, sector (Russian) and state ownership from static 1.1, a bond's Latin name and issue size
# 8: the issuers' facts and the desk's ratings (issue, issuer level; extra.rating) from the newest static of the cache (R25)
# 9: core 0.33 (R26): floater accrued, G-spread to the KBD, a floater's DM and CS01 / OFZ basis by bucket from core,
# puts with their exercise windows (open_put), one core call per book; FX bonds and FX rows at the MOEX 19:00 rate
# 10: core 0.35: CNY bonds on the XCCY curve (USD/EUR on the par proxies with proxy_curves_for_risk), FX forwards,
# NDFs, swaps and crosses from trade_terms through core v3 (risk on both curves, FX delta per currency), exact accrued
# 11: batch 1 item 5: a foreign bond's flash PnL decomposed (on core: in its currency on its own curve, the rate move
# on the D-1 PV in fx_gross; on the fallback ladder: its carry at its yield), not all in other; funding in the runs
# (B1, publish.funding_run): the PnL component funding (the carry net of it), a funding block
# 12: core 0.37 (#32): fixed-coupon OFZ discounted on the KBD (rub_ofz_kbd_v3, par buckets 1Y-20Y+), ofz_spr01 their
# spread to the KBD, extra.ofz_basis01 the par-par basis; the fallback duration DV01 / (1 + y) (#36)
# 13: IRS / OIS on RUONIA and the key rate and REPO from trade_terms 1.4 through core v3 (#45): PV and rates risk per
# curve (RUB RUONIA, RUB KEY) instead of the report's DV01 in one bucket, the run's fixings read by the started swaps
# 14: core 0.39 (#213): an OFZ on the KBD in RUONIA + basis, both risks computed (RUONIA OIS quotes with the basis
# held; the basis = the KBD's par yields with RUONIA held), the row in the scenarios' coordinates (extra.ofz_ruonia01),
# fixed flows in core's closed form; the exact scenario names every curve of the run (#220)
# 15: KBD floaters (ZR_YLD_CRV, contract 1.4 terms) through core (#33): coupons projected on the KBD (RUB OFZ, their
# OFZ basis risk, extra.ofz_basis01), discounted on RUONIA OIS + Z, their DM to the KBD
# 16: a foreign bond's FX delta net of its currency funding liability (clean MV + the accrued paid at the purchase,
# OQ-04, TDM#54, TDM#169; publish.fx_liability), its FX revaluation in the PnL's fx_funding; bond currency fallback
# 17: core 57fb6b7 (core#90): a KBD floater in RUONIA + basis, its RUONIA risk computed (extra.ofz_ruonia01), not variant P
# 18: a foreign bond's OCP liability does not follow its MV (OQ-17, TDM#266): the D-1 dirty MV, so its FX delta is the
# day's FX PnL (dirty MV change + coupons); fx_funding revalues the D-1 dirty MV
# 19: a KBD floater's margin per period by the hub's spread_schedule (a step at a put or a call offer, TDM#252)
# 20: no call is the horizon (TDM#35): a perpetual never called (core never_called, its tail in the flash PnL and the
# fallback; core 0.41: floating and KBD-reset ones too, TDM#383), a callable to maturity; a «known coupons» bond with a
# key-rate/RUONIA formula valued as a floater (TDM#401)
# 21: the flash PnL keeps its breakdowns in pnl.extra (TDM#406): carry_coupon / carry_pull, rates_linear_curves,
# curve_moves_bp, prev; the owner chose to recompute the history so old dates get them (TDM#417)
# 22: a RUB bond without a price of its own today (an intraday cut before its first trade, a day it did not trade) is
# valued and carried by core at the ladder's price (fallback.at_last_price, TDM#383): a floater's projection, OFZ basis
# and tail instead of a duration estimate, core's accrued and value for every one (the forward carry's base); a
# report-valued row whose D-1 carried an older report names that report's date (extra.report_from, TDM#440)
# 23: a model price is valued and carried by core at that price (fallback.at_model_price, TDM#441); a price rung core
# valued on both dates takes the exact flash steps (a model <-> market switch: its spread step in other, flagged); every
# PnL with an unexplained part records why in pnl.extra.other_reason (pnl.reasons, TDM#442); a bond's extra.cashflows
# go to maturity, past the 18 months and its offer (extra.cashflows_to, TDM#166)
# 24: a position with an impossible risk (extra.risk_problem, TDM#170) is in no book's DV01 or CS01 of the run's totals
# (TDM#460); the history recomputed gets the flag, so the pages leave its risk out on every date; a RUB bond on the KBD
# for want of the RUONIA curve on its date is marked (extra.curve_proxy, TDM#31; unreleased 24, so the recomputed
# history gets it too)
# 25: a foreign bond's linear rates (rates_linear, rates_linear_curves) in RUB at the D rate, as rates (TDM#418)
# 26: core 0.42 (TDM#499): RUONIA OIS past its last quote on synthetic 15Y/20Y quotes (OisTail), core 0.41.1 accrued
# 27: the PnL of a derivative valued by core takes the cash its trades paid or settled in (D-1, D]: a swap's coupon, a
# REPO's end, an FX leg's settlement (extra.flows of the D-1 valuation, pnl.extra.received_rub); a trade that ended is
# valued on its last day as settled (PV 0, extra.settled), so that day has a PnL too, not a jump (TDM#466)
# 28: a KBD floater's linear rates PnL takes its RUONIA discounting term too: rates_linear, its RUONIA/basis split and convexity (TDM#467)
# 29: the OCP of every date on the methodology report without derivatives + their PV (report_base_plus_day, TDM#567: no
# date keeps report_plus_outside unless the adapter's ocp_policy says so); the PnL of the day's trades fixed (TDM#570)
#     also: a PnL that cannot be told exactly is shown on an assumption (pnl.extra.assumption): the price of the other day, the
# start of the day taken as 0, the simple PnL for want of the exact one; not «нет PnL» (TDM#576)
# 30: the fixings of a cut filled in before its window from the stored history (an IRS on RUONIA with a long period,
# TDM#590); a non-RUB derivative without terms at the report's value in its currency x the CBR rate (TDM#591); the OCP of
# futures by DEC18: only FX futures, at the nominal in the base currency with the quote leg of a cross, no OCP of other
# futures, a book absent from the OCP report with its cash balances, the trades in FX futures in the base currency
# (TDM#588)
# 31: the run's rates hold every currency of its OCP (the report's JPY, KZT, GEL: the CBR rate per unit where MOEX has
# none, TDM#602); CNH is CNY in every dataset (setting ccy_aliases, TDM#601); a business day without a published RUONIA
# takes the previous rate (TDM#606); a CCS's legs each on their own dates (TDM#605)
# 32: core 0.45 (TDM#616): an X/RUB NDF settled in its foreign currency and a cross NDF settled in its base or quote
# currency valued by core (rates risk on the RUB and the foreign curves, the OCP amount core's FX delta; on the nominal
# basis the notionals, a fixed foreign-settled one its settlement_amount), a cross NDF settled in RUB valued by core
# with its fixing date too (the two CBR fixings of the snapshot, the exchange's cross futures) and projected without
# one; an NDF without settle_ccy settles in RUB (legs: settlement_ccy_assumed); why an FX derivative without core has
# no rates risk (extra.risk_missing: no curve or spot of a currency, an NDF without its terms or settled outside its
# pair)
# 33: a cross NDF without trade terms (EUR/USD and the like; the row has no terms or core did not value it) is no longer
# counted at its whole nominal in the second currency: the legs of the row when it has both, else the nominal of the
# first currency with the second leg at the run's cross rate (as an FX future's quote leg), marked «без условий сделки:
# номинал, не PV»; a row in the second currency without both legs is left out of the OCP by positions and has no PnL by
# the rate, with a warning (gap fx_unit_unconfirmed); the delta, the OCP and the PnL of such a row follow (TDM#672)
# 34: FX-implied USD/EUR: one future per delivery date (the main contract by open interest, then volume, then ticker); an
# intraday cut from futures_prices_intraday (TDM#695)
# 35: the published OCP takes out of the base a report line of a spot type with a future value date (the adapter's
# x_spot_future) that matches a forward, NDF or future of its book, and counts the deal itself in its place: its PV, else
# the legs of its terms at the discount factor 1 with the reason (TDM#693)
# 36: the Z-spreads of a fixed-coupon RUB bond to the KBD and to RUONIA OIS (TDM#762); a bond whose source schedule does not
# add up to its face has no yield, duration or risk (TDM#764); coupons by a rate on the period's face, no rounding, and the
# own yield from the full schedule (TDM#768, TDM#770)
# 37: a foreign-face bond (CNY, EUR, USD) whose quote is of an earlier day is valued by core at its last price on its
# currency's curve (fallback.at_last_price, TDM#619): its yield and Z-spread to the curve, its risk on the curve, not the
# source's yield or none, no spread and a duration at a zero rate; a foreign bond on the ladder (no curve of its currency)
# has the yield of its own from the last price and the flows, never MOEX's; whatever of a bond's yield and spread is empty
# says why in the fact of the position (extra.yield_missing, extra.spread_missing)
# 38: a swap that began before the hub's first calendar day is valued: the calendars of its schedule and of its RUONIA fixings
# reach back to its start by the fixed holiday rules; only a calendar refusal of the schedule is told apart (TDM#509)
# 39: two changes of what a run publishes. The day's PnL of a swap or REPO valued by core is split into carry, rolldown and
# rates (D-1 DV01 x the curve's move), the rest in other (rates_core_rest), not all of it in other as an FX deal's
# (FlyingScotman/trading-desk-monitor#804). The published OCP's spot-type line report (spot_future) also says what an
# unmatched line was compared with (the nearest leg in its currency, a leg of another currency with its amount) and that
# the report has no such line while the book has deals it could be matched with (none: how many before and after the
# report's date); the OCP numbers are as in 38 (TDM#807)
# 40: OCP links trade terms within the position's own book, including mirrored FX trades with the same deal id.
# 41: CDS valued by core from trade_terms and currency-matched C22 curves (TDM#614).
# 42: matched FX futures, variation margin PnL and nominal OCP (TDM#593, TDM#621).
# 43: linked KRS quote risk and quote moves in PnL for key-rate products (TDM#826, core 0.47).
# 44: exact carry and yield-move PnL on fixed cashflows when curve attribution is unavailable.
# 45: CNY RUSFAR and USD/EUR FX-implied curves for bond valuation, risk and Flash PnL (TDM#805).
# 46: TOM of the last FX futures trading day (TDM#730), backward TOD/TOM anchor, FX_FUTURE_MIN_DAYS = 30,
# and structured curve inputs in run lineage.
# 47: daily carry and rolldown for core derivatives (FX forwards, crosses, CCS, FX futures) from the
# spot-held core horizon. Unsplit rows publish null for both components.
# 48: CNY FX uses usable fx_input_pairs alongside MOEX fx_swaps at EOD (2026-12-03 decision, TDM#729).


def logic_version() -> str:
    """``<backend version>+v<VALUATION_VERSION>+core<core version>``, and ``+build<bundle VERSION>`` when run from the
    Windows bundle (``DESK_BUNDLE_VERSION``, set by deskctl): the program that made a run. Whether two values compute
    the same numbers is ``backfill.same_logic``: only ``VALUATION_VERSION`` and the core version count, so a release
    without changes to the computation does not recompute the history (issue #24)."""
    from rub_fixed_income import __version__ as core

    v = f"{__version__}+v{VALUATION_VERSION}+core{core}"
    build = os.environ.get("DESK_BUNDLE_VERSION", "").strip()
    return f"{v}+build{build}" if build else v
