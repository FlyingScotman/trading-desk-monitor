"""RUB rates inputs through core: the RUONIA OIS curve, the key-rate projection curve and fixings.

Slice S4 (ADR-004). Each builder returns the core snapshot entry, the built curve and a lineage
dict for the run record and the curves panel.

**Quote-set choice** (``select_quote_set``): among the sets of the dataset dated the business date,
take one the hub does not flag stale, then one with bid and ask, then the latest fetched. Today that
is ``ratescalcs`` (bid/ask/mid, morning mark) when present and ``otc_monitor`` (mid only, flagged
"off-hours mark") otherwise; the stale reasons travel in the lineage.

**Calendars.** MOEX quotes OIS RUONIA on the joint SPFI, MOSCOW and RUONIA calendar. The snapshot
has no SPFI or RUONIA calendar, so SPFI is taken as ``MOEX_FORTS`` (the exchange's derivatives
calendar), MOSCOW as ``RU_PRODUCTION`` and RUONIA as ``ruonia_calendar``. Key-rate swaps use SPFI and
MOSCOW. The calendars are bounded; core raises ``CalendarRangeError`` outside.

**Calendar range.** The hub's calendars end on 2027-12-31; ``adapter.core_calendar`` extends them to
2037-12-31 by fixed rules (``lineage["calendar"]["provisional_from"]`` says where the official days stop),
so every tenor to 10Y is scheduled. A quote whose dates still fall outside is dropped with its reason in
``lineage["tenors_dropped"]``. The curve extrapolates flat-forward past its last node (``lineage["last_node"]``).

**Past the last quote** (core 0.42 ``OisTail``, TDM#499): the RUONIA OIS quotes end at 10Y, so the built curve
continues them with core's synthetic 15Y and 20Y par quotes (``ois_tail``): the KBD's par yield less the par spread at
the last quote, or a flat zero rate without the KBD. The snapshot entry keeps the real quotes only: the core calls that
publish risk name the tail in their policy (``ValuationPolicy.ois_tail``), so core adds the same quotes and its RUONIA
buckets move them; the built curve is the one core builds from them (the flash PnL, the chart, the FX curves read it).
``lineage["tail"]`` records the rule and its core model tag. The calendars reach 2079 (``adapter.CALENDAR_HORIZON``),
past 20Y plus the spot lag.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from itertools import pairwise
from typing import Any, Literal

from rub_fixed_income import (
    OIS_TAIL_MODELS,
    BusinessCalendar,
    CalendarRangeError,
    CurveBootstrapRequest,
    CurveEntry,
    DayCount,
    DiscountCurve,
    FixingEntry,
    FixingHistory,
    KeyRateCurveBuildRequest,
    KeyRateCurveRequest,
    KeyRateSwapQuote,
    OisQuote,
    ZcycParameters,
    bootstrap_discount_curve,
    build_key_rate_forward_curve,
    extend_ois_request,
    forward_curve,
    joint_calendar,
    kbd_discount_curve,
    kbd_effective_yield,
    key_rate_projection_curve,
    ois_curve_convention,
    ois_quote_periods,
    rebase_key_rate_curve,
    resolve_tenor,
)

from desk.marketdata import adapter_rates as ar
from desk.marketdata import fixing_history
from desk.marketdata.adapter import zcyc_parameters
from desk.marketdata.bundle import Snapshot, SnapshotError

RUONIA_OIS_SPEC = "rub_ruonia_ois_moex_v2"
KEY_RATE_SWAP_SPEC = "rub_key_rate_swap_v1"
RUONIA_OIS_CURVE_ID, KEY_RATE_CURVE_ID = "RUB_RUONIA_OIS", "RUB_KEY_RATE_PROJ"
KEY_RATE_QUOTE_UNIT = "key_rate_quote"
SELECTION_RULE = "business-date sets; not stale > bid_ask_mid > latest fetched_at"
RUONIA_MAX_UNPUBLISHED_DAYS = 1
"""RUONIA of day D is published on D+1, so one trailing business day may be unpublished."""


class RatesInputError(ValueError):
    pass


class QuoteSetMissing(RatesInputError):
    """The market snapshot is missing the quote set or the required quotes for the business date."""

    def __init__(self, message: str, dataset: str) -> None:
        super().__init__(message)
        self.dataset = dataset


@dataclass(frozen=True)
class RatesCurve:
    entry: CurveEntry
    curve: DiscountCurve
    lineage: dict[str, Any]


def ruonia_calendar(static: Snapshot, since: date, reach: date | None = None
                    ) -> tuple[BusinessCalendar, date | None]:
    """RUONIA publication calendar: ``RU_PRODUCTION`` plus, from ``since`` on, the last business day of
    each year as a holiday (CBR does not compute RUONIA that day). Before ``since`` the hub's
    ``RU_PRODUCTION`` already follows the observed RUONIA days (2024-12-28, 2025-12-30 are holidays there).
    ``reach``: see ``ois_calendar``; the days it adds before the hub's first day have no holiday transfers or working
    Saturdays and no RUONIA-free year-end (the observed ones are the hub's own, from its first day)."""
    base, prov = ar.calendar(static, "RU_PRODUCTION", reach)
    year_ends = set()
    for year in range(since.year, base.valid_to.year + 1):
        if base.covers(d := date(year, 12, 31)):
            while not base.is_business_day(d):
                d -= timedelta(days=1)
            if d >= since:
                year_ends.add(d)
    return BusinessCalendar(base.holidays | year_ends, base.working_days - year_ends,
                            f"RUONIA_PUB({base.version}, year-end from {since})", base.valid_from, base.valid_to), prov


def _joint(parts: list[tuple[BusinessCalendar, date | None]]) -> tuple[BusinessCalendar, dict[str, Any]]:
    cal = joint_calendar([c for c, _ in parts], version="+".join(c.version for c, _ in parts))
    provisional = min((p for _, p in parts if p is not None), default=None)
    return cal, {"version": cal.version, "valid_from": cal.valid_from.isoformat(), "valid_to": cal.valid_to.isoformat(),
                 "provisional_from": provisional and provisional.isoformat()}


def ois_calendar(static: Snapshot, business_date: date, reach: date | None = None
                 ) -> tuple[BusinessCalendar, dict[str, Any]]:
    """Joint SPFI (MOEX_FORTS) + MOSCOW (RU_PRODUCTION) + RUONIA publication calendar. ``reach``: a date before the
    hub's first day the calendar must cover (a swap rolled from its start, TDM#509): the days before it by fixed rules
    (``adapter.extend_calendar_back``: weekends and the fixed public holidays, no transfers or working Saturdays, no
    RUONIA-free year-end)."""
    return _joint([ar.calendar(static, "MOEX_FORTS", reach), ar.calendar(static, "RU_PRODUCTION", reach),
                   ruonia_calendar(static, business_date, reach)])


def krs_calendar(static: Snapshot, reach: date | None = None) -> tuple[BusinessCalendar, dict[str, Any]]:
    """Joint SPFI (MOEX_FORTS) + MOSCOW (RU_PRODUCTION): MOEX IRS KEYRATE. ``reach``: as ``ois_calendar``."""
    return _joint([ar.calendar(static, "MOEX_FORTS", reach), ar.calendar(static, "RU_PRODUCTION", reach)])


def select_quote_set(market: Snapshot, dataset: str) -> tuple[ar.QuoteSet, dict[str, Any]]:
    bd = date.fromisoformat(market.business_date)
    sets = ar.quote_sets(market, dataset)
    dated = [s for s in sets if s.snapshot_date == bd]
    if not dated:
        raise QuoteSetMissing(f"{market.business_date}: no {dataset} quote set dated the business date "
                              f"(present: {[(s.source, s.snapshot_date.isoformat()) for s in sets]})", dataset)
    best = min(dated, key=lambda s: (bool(s.stale_reasons), s.quote_basis != "bid_ask_mid", -s.fetched_at.timestamp()))
    if dataset == "key_rate_swap" and not any(q.mid is not None for q in best.quotes):
        raise QuoteSetMissing(f"{market.business_date}: no key-rate swap mids in set {best.quote_set_id}", dataset)
    return best, {
        "dataset": dataset, "quote_set_id": best.quote_set_id, "source": best.source, "quote_basis": best.quote_basis,
        "fetched_at": best.fetched_at.isoformat(), "stale_reasons": list(best.stale_reasons),
        "selection_rule": SELECTION_RULE,
        "quotes": [{"tenor": q.tenor, "mid": None if q.mid is None else q.mid * 100,
                    "bid": None if q.bid is None else q.bid * 100, "ask": None if q.ask is None else q.ask * 100,
                    "end_date": None} for q in best.quotes],
        "alternatives": [{"quote_set_id": s.quote_set_id, "source": s.source} for s in dated if s is not best]}


def set_quote_end_dates(lineage: dict[str, Any], ends: dict[str, date]) -> None:
    """Record the maturities resolved by the bootstrap's own conventions."""
    for q in lineage["quotes"]:
        if (end := ends.get(q["tenor"])) is not None:
            q["end_date"] = end.isoformat()


def ois_tail(request: CurveBootstrapRequest, kbd: DiscountCurve | None) -> tuple[CurveBootstrapRequest, str]:
    """``request`` continued past its last quote as core continues it under ``ValuationPolicy.ois_tail`` (core 0.42
    ``extend_ois_request``): the synthetic 15Y / 20Y par quotes on ``kbd`` (the KBD built from its parameters, par
    buckets as core's), a flat zero rate without it. Returns the request and the rule (``kbd`` or ``flat_zero``)."""
    return extend_ois_request(request, kbd)


def _kbd(market: Snapshot, bd: date) -> DiscountCurve | None:
    """The KBD of the snapshot dated its business date (what core reads for the tail), else None (a flat zero tail)."""
    try:
        z = market.data["zcyc_params"][0]
        params = zcyc_parameters(z["trade_date"], z["params"], market.id)
    except (SnapshotError, KeyError, IndexError, ValueError):
        return None
    return kbd_discount_curve(params, zero_shock="annual_par") if params.trade_date == bd else None


def ruonia_ois(market: Snapshot, static: Snapshot, curve_id: str = RUONIA_OIS_CURVE_ID, *,
               tail: bool = True) -> RatesCurve:
    """The RUONIA OIS curve of the snapshot: its entry (the real quotes as a bootstrap request), the built curve (with
    ``tail``, past the last quote as ``ois_tail`` continues it) and the lineage."""
    bd = date.fromisoformat(market.business_date)
    qs, lineage = select_quote_set(market, "ruonia_ois")
    cal, cal_info = ois_calendar(static, bd)
    convention = ois_curve_convention(RUONIA_OIS_SPEC, cal)
    quotes, dropped = [], {}
    for q in qs.quotes:
        if q.mid is None:
            dropped[q.tenor] = "no mid"
            continue
        try:
            quote = OisQuote(q.tenor, resolve_tenor(bd, q.tenor, cal).end_date, q.mid)
            ois_quote_periods(bd, quote, convention)  # the payment dates must lie in the calendar too
        except CalendarRangeError as e:
            dropped[q.tenor] = f"calendar range: {e}"
            continue
        quotes.append(quote)
    if not quotes:
        raise RatesInputError(f"{market.business_date}: no usable RUONIA OIS quote in set {qs.quote_set_id}: {dropped}")
    request = CurveBootstrapRequest(bd, tuple(quotes), convention)
    full, rule = ois_tail(request, _kbd(market, bd)) if tail else (request, None)
    curve = bootstrap_discount_curve(full)
    set_quote_end_dates(lineage, {q.tenor: q.maturity for q in quotes})
    lineage.update(spec_id=RUONIA_OIS_SPEC, curve_id=curve_id, curve_date=bd.isoformat(), calendar=cal_info,
                   tenors_used=[q.tenor for q in quotes], tenors_dropped=dropped,
                   last_node=curve.nodes[-1][0].isoformat(),
                   max_repricing_error_bp=curve.max_repricing_error_bp(quotes))
    if rule is not None:
        lineage["tail"] = {"rule": rule, "model": OIS_TAIL_MODELS[rule],
                           "tenors": [q.tenor for q in full.quotes[len(quotes):]]}
    return RatesCurve(CurveEntry(curve_id, RUONIA_OIS_SPEC, request), curve, lineage)


def key_rate_in_force(market: Snapshot) -> tuple[float, dict[str, Any]]:
    """The key rate in force on the business date: the latest KEY_RATE row on or before it, which the
    latest decided CBR meeting effective by then must confirm."""
    bd = date.fromisoformat(market.business_date)
    rows = [f for f in ar.fixings(market, "KEY_RATE") if f.fixing_date <= bd]
    if not rows:
        raise RatesInputError(f"{market.business_date}: no KEY_RATE fixing on or before the business date")
    decided = [m for m in ar.meetings(market) if m.effective_date <= bd and not m.is_estimated and m.rate is not None]
    if decided and decided[-1].rate != rows[-1].rate:
        raise RatesInputError(f"{market.business_date}: KEY_RATE {rows[-1].rate} on {rows[-1].fixing_date} differs from "
                              f"the CBR decision of {decided[-1].meeting_date} ({decided[-1].rate})")
    return rows[-1].rate, {"key_rate_fixing_date": rows[-1].fixing_date.isoformat(),
                           "decision_meeting": decided[-1].meeting_date.isoformat() if decided else None}


def key_rate_projection(market: Snapshot, static: Snapshot, ruonia: RatesCurve,
                        curve_id: str = KEY_RATE_CURVE_ID, *, rate_day_count: DayCount = DayCount.ACT_365_FIXED,
                        observation_days: Literal["business", "calendar"] = "calendar") -> RatesCurve:
    """One KRS quote request linked to RUONIA for portfolio risk, plus the built curve for display.

    Core recalibrates the request on scenario RUONIA and applies each leg's observation rule.
    """
    bd = date.fromisoformat(market.business_date)
    qs, lineage = select_quote_set(market, "key_rate_swap")
    cal, cal_info = krs_calendar(static)
    current, current_info = key_rate_in_force(market)
    tom = cal.add_business_days(bd, 1)
    nxt = next((m for m in ar.meetings(market) if m.effective_date > bd), None)
    if nxt is None:
        raise RatesInputError(f"{market.business_date}: no CBR meeting effective after the business date")
    if nxt.effective_date <= tom:
        raise RatesInputError(f"{market.business_date}: a key-rate decision effective on {nxt.effective_date} (TOM) "
                              "cannot be expressed by core rebase_key_rate_curve")
    quotes, dropped, ends = [], {}, {}
    for q in qs.quotes:
        if q.mid is None:
            dropped[q.tenor] = "no mid"
            continue
        try:
            end = resolve_tenor(bd, q.tenor, cal).end_date
        except CalendarRangeError as e:
            dropped[q.tenor] = f"calendar range: {e}"
            continue
        # A mid-only set has no sides: bid = ask = mid (the bid/ask scenarios then equal the mid).
        quotes.append(KeyRateSwapQuote(q.tenor, q.bid if q.bid is not None else q.mid, q.mid,
                                       q.ask if q.ask is not None else q.mid))
        ends[q.tenor] = end
    if not quotes:
        raise RatesInputError(f"{market.business_date}: no usable key-rate swap quote in set {qs.quote_set_id}: {dropped}")
    build = KeyRateCurveBuildRequest(
        bd, current, nxt.effective_date, tuple(quotes), forward_curve(ruonia.curve, tom), cal)
    request = KeyRateCurveRequest(build, bd, current, ruonia_curve_id=ruonia.entry.curve_id)
    built = build_key_rate_forward_curve(build)
    fwd = rebase_key_rate_curve(built.mid.curve, bd, rate_in_force=current)
    curve = key_rate_projection_curve(fwd, cal, rate_day_count=rate_day_count, observation_days=observation_days)
    set_quote_end_dates(lineage, ends)
    lineage.update(
        spec_id=KEY_RATE_SWAP_SPEC, curve_id=curve_id, curve_date=bd.isoformat(), calendar=cal_info,
        ruonia_curve_id=request.ruonia_curve_id, risk_unit=KEY_RATE_QUOTE_UNIT,
        current_rate=current, **current_info, next_policy_effective_date=nxt.effective_date.isoformat(),
        next_policy_estimated=nxt.is_estimated, tenors_used=[q.tenor for q in quotes], tenors_dropped=dropped,
        discount_curve_date=tom.isoformat(), last_node=curve.nodes[-1][0].isoformat(),
        rate_day_count=rate_day_count.name, observation_days=observation_days,
        max_repricing_error_bp=built.mid.max_repricing_error_bp, usable=built.usable,
        segments=[{"start": s.start_date.isoformat(), "end": s.end_date.isoformat(), "rate": s.rate,
                   "tenor": s.pillar_tenor} for s in fwd.segments])
    return RatesCurve(CurveEntry(curve_id, KEY_RATE_SWAP_SPEC, request), curve, lineage)


def fixing_known(f: ar.Fixing, cut: datetime) -> bool:
    """Whether the fixing ``f`` was published by ``cut`` (``fixing_entries``): ``published_at <= cut``, or, with only a
    ``published_on`` date, ``published_on`` before the ``cut`` date; a row with neither counts as known."""
    if f.published_at is not None:
        return f.published_at <= cut
    return f.published_on is None or f.published_on < cut.date()


PUBLISHED_HOLIDAY_MAX_DAYS = 8
"""``published_before``: at most this many weekdays in a row without a fixing are holidays (the Russian New Year
holidays are the longest, 8 days at most); a longer run is a hole in the stored history (a load that failed), never
holidays."""


UNPUBLISHED_BRIDGE_DAYS = 10
"""``bridge_unpublished``: a business day without a RUONIA fixing takes the previous one when it is at most this many
calendar days older (owner, TDM#606); a longer gap is missing data, core refuses the period over it."""


def bridge_unpublished(cal: BusinessCalendar, days: list[date]) -> tuple[BusinessCalendar, list[tuple[date, date]]]:
    """``cal`` with every business day inside the history (between the first and the latest of ``days``, the dates with a
    fixing) that has no fixing a holiday of the publication calendar, when the previous fixing is at most
    ``UNPUBLISHED_BRIDGE_DAYS`` calendar days older; [(that day, the date of the rate it takes)]. The CBR's own rule:
    a rate is in force until the next day it is computed (30.12.2025: not computed, the RUONIA index accrues the rate
    of 29.12 until 12.01.2026); core then carries the previous fixing over it, as over a holiday."""
    have = sorted(set(days))
    if len(have) < 2:
        return cal, []
    published, out, prev, d = set(have), [], have[0], have[0]
    while d < have[-1]:
        if d in published:
            prev = d
        elif cal.is_business_day(d) and (d - prev).days <= UNPUBLISHED_BRIDGE_DAYS:
            out.append((d, prev))
        d += timedelta(days=1)
    if not out:
        return cal, []
    hol = {d for d, _ in out}
    return BusinessCalendar(cal.holidays | hol, cal.working_days - hol, f"{cal.version}+unpublished_{len(hol)}",
                            cal.valid_from, cal.valid_to), out


def published_before(cal: BusinessCalendar, days: list[date]) -> tuple[BusinessCalendar, dict[str, Any]]:
    """``cal`` reaching back to the first of ``days`` (the dates with a fixing): before its ``valid_from`` a weekday
    without a fixing is a holiday (``PUBLISHED_HOLIDAY_MAX_DAYS`` in a row at most) and a weekend day with one a working
    day (TDM#590: the stored RUONIA history before the hub's calendar); and the range so built. A longer run without a
    fixing is a hole, not holidays: the calendar starts after the last hole (the rows before it are dropped, said in
    ``hole``), so a period over the hole finds no fixing and core refuses it, rather than carrying one rate across."""
    have, lo, hi = set(days), min(days), cal.valid_from
    hol, work, gap, holes = set(), set(), [], []

    def close_gap() -> None:
        if len(gap) <= PUBLISHED_HOLIDAY_MAX_DAYS:
            hol.update(gap)
        else:
            holes.append((gap[0], gap[-1]))
        gap.clear()

    d = lo
    while d < hi:
        if d.weekday() < 5 and d not in have:
            gap.append(d)
        elif d.weekday() < 5:
            close_gap()
        elif d in have:
            work.add(d)
        d += timedelta(days=1)
    close_gap()  # a run up to the hub's calendar
    start = holes[-1][1] + timedelta(days=1) if holes else lo
    if start >= hi:  # nothing usable before the hub's calendar
        return cal, {"from": None, "to": None, "hole": {"from": holes[-1][0].isoformat(),
                                                         "to": holes[-1][1].isoformat()}}
    hol = {x for x in hol if x >= start}
    work = {x for x in work if x >= start}
    info: dict[str, Any] = {"from": start.isoformat(), "to": (hi - timedelta(days=1)).isoformat()}
    if holes:
        info["hole"] = {"from": holes[-1][0].isoformat(), "to": holes[-1][1].isoformat()}
    return (BusinessCalendar(cal.holidays | hol, cal.working_days | work, f"{cal.version}+published_from_{start}",
                             start, cal.valid_to), info)


def fixing_entries(market: Snapshot, static: Snapshot, known_at: datetime | None = None,
                   kbd_history: Mapping[date, ZcycParameters] | None = None
                   ) -> tuple[tuple[FixingEntry, ...], dict[str, Any]]:
    """RUONIA and KEY_RATE histories as known at ``known_at`` (default: the snapshot's ``known_at``).

    Kept: rows dated before the business date (core values from it on), published by ``known_at``:
    ``published_at <= known_at``, or, with only a ``published_on`` date, ``published_on`` before the
    ``known_at`` date (the time that day is unknown, so the same day counts as not yet published).
    RUONIA rows before its calendar's ``valid_from`` are dropped (core cannot check them). ``kbd_history``: the KBD
    parameters of earlier days (``kbd_history``), the KBD floaters' past fixings (``kbd_fixing_entries``).
    """
    bd = date.fromisoformat(market.business_date)
    cut = known_at or ar.known_at(market)

    def known(f: ar.Fixing) -> bool:
        return fixing_known(f, cut)

    entries, lineage = [], {"known_at": cut.isoformat()}
    for code, index, (cal, _) in (("RUONIA", "ruonia", ruonia_calendar(static, bd)),
                                  ("KEY_RATE", "key_rate", ar.calendar(static, "RU_PRODUCTION"))):
        rows = [f for f in ar.fixings(market, code) if f.fixing_date < bd]
        unknown = [f.fixing_date.isoformat() for f in rows if not known(f)]
        rows = [f for f in rows if known(f)]
        # TDM#590: the rows before the cut's window filled from the stored history (``fixing_history.extend``)
        stored = fixing_history.filled(market, code)
        published = None
        if index == "ruonia" and stored and cal.valid_from is not None and rows and rows[0].fixing_date < cal.valid_from:
            # the stored history reaches before the hub's calendar: there the publication calendar is the days with a
            # fixing (core: «its business days are exactly the days with a fixing»), not a guess of the holidays
            cal, published = published_before(cal, [f.fixing_date for f in rows])
        early = [f for f in rows if index == "ruonia" and cal.valid_from is not None and f.fixing_date < cal.valid_from]
        rows = rows[len(early):]
        bridged: list[tuple[date, date]] = []
        if index == "ruonia":  # TDM#606: a business day the CBR published no RUONIA for takes the previous rate
            cal, bridged = bridge_unpublished(cal, [f.fixing_date for f in rows])
        sid = f"{market.id}+{fixing_history.SOURCE_ID}" if stored else market.id
        history = FixingHistory(index, bd, tuple((f.fixing_date, f.rate) for f in rows), cal, sid,
                                RUONIA_MAX_UNPUBLISHED_DAYS if index == "ruonia" else 0, cut.isoformat())
        entries.append(FixingEntry(code, history))
        info = {"rows": len(rows), "first": rows[0].fixing_date.isoformat() if rows else None,
                "latest": rows[-1].fixing_date.isoformat() if rows else None, "unpublished_at_cut": unknown,
                "dropped_before_calendar": len(early), "calendar": cal.version,
                **({"from_history": stored} if stored else {}),
                **({"calendar_from_fixings": published} if published else {}),
                **({"bridged_days": [{"date": d.isoformat(), "from": p.isoformat()} for d, p in bridged]}
                   if bridged else {})}
        if index == "ruonia" and rows:
            have = {f.fixing_date for f in rows}
            days = (rows[0].fixing_date + timedelta(days=i) for i in range((rows[-1].fixing_date - rows[0].fixing_date).days))
            info["missing_business_days"] = [d.isoformat() for d in days if cal.is_business_day(d) and d not in have]
            info["unpublished_business_days"] = [d.isoformat() for d in history.unpublished_business_days]
        lineage[code] = info
    kbd, kbd_lineage = kbd_fixing_entries(market, static, bd, cut, kbd_history or {})
    if kbd:
        lineage["KBD"] = kbd_lineage
    return (*entries, *kbd), lineage


def kbd_fixing_id(tenor_years: float) -> str:
    """The fixing ID of the KBD at a constant maturity (core keeps one history per tenor): ``KBD_2Y``, ``KBD_0.5Y``."""
    return f"KBD_{tenor_years:g}Y"


def kbd_tenors(static: Snapshot) -> tuple[float, ...]:
    """The constant maturities of the static's KBD floaters (contract 1.4 ``benchmark_tenor_years``), and the reset cycle
    in whole years of a KBD formula without a tenor (a KBD-reset perpetual, ``valuation.bonds.kbd_reset``: its calls
    that many years apart, TDM#383), sorted."""
    formulas = [f for f in static.data.get("floater_formulas") or () if f.get("benchmark") == "ZCYC"]
    tenors = {float(f["benchmark_tenor_years"]) for f in formulas if f.get("benchmark_tenor_years") is not None}
    untenored = {f["secid"] for f in formulas if f.get("benchmark_tenor_years") is None}
    calls: dict[str, list[date]] = {}
    for o in static.data.get("offers") or ():
        if o.get("secid") in untenored and o.get("type") == "call" and o.get("offer_date") \
                and o.get("status") in ("past", "scheduled"):  # the calls valuation.bonds.kbd_reset reads
            calls.setdefault(o["secid"], []).append(date.fromisoformat(o["offer_date"]))
    for ds in calls.values():
        ds = sorted(set(ds))
        tenors |= {float(round((b - a).days / 365.25)) for a, b in pairwise(ds)} - {0.0}
    return tuple(sorted(tenors))


def kbd_fixing_entries(market: Snapshot, static: Snapshot, bd: date, cut: datetime,
                       history: Mapping[date, ZcycParameters]) -> tuple[tuple[FixingEntry, ...], dict[str, Any]]:
    """One KBD history per tenor of the static's KBD floaters (TDM#33; core keeps the KBD index per constant maturity,
    ``kbd_fixing_id``), on the ZCYC publication calendar (MOEX_STOCK: a day with an end-of-day ZCYC is a trading day):
    its rows the KBD's effective annual zero yield at the tenor (core ``kbd_effective_yield``) of each earlier day of
    ``history`` (``kbd_history``: the end-of-day ZCYC of the cache's earlier market snapshots). Core takes a coupon
    whose fixing day has passed from them: the next period's coupon fixed N publication days before it starts and
    not yet published by MOEX (without them the bond fell to the fallback ladder for those days of every period). A
    day the cache lacks is a gap: a coupon fixed on it is core's rejection, the bond on the fallback ladder saying
    why."""
    tenors = kbd_tenors(static)
    if not tenors:
        return (), {}
    cal, _ = ar.calendar(static, "MOEX_STOCK")
    days = sorted(d for d in history if d < bd)
    out = tuple(FixingEntry(kbd_fixing_id(t), FixingHistory(
        "kbd", bd, tuple((d, kbd_effective_yield(history[d], t)) for d in days), cal, market.id, 0, cut.isoformat(),
        tenor_years=t)) for t in tenors)
    return out, {"tenors": list(tenors), "rows": len(days), "first": days[0].isoformat() if days else None,
                 "latest": days[-1].isoformat() if days else None, "calendar": cal.version}


KBD_HISTORY_EXTRA_DAYS = 5
"""Publication days of KBD history beyond the largest ``fixing_offset`` of the static's KBD floaters (``kbd_history``):
a coupon fixed that many days before a period starting after the business date may still be unpublished."""
_KBD_PARAMS: dict[str, ZcycParameters] = {}
"""Snapshot id -> its KBD parameters: a market bundle is read once per process for its history (a backfill values
hundreds of dates); bounded by ``_KBD_PARAMS_SIZE``, oldest out."""
_KBD_PARAMS_SIZE = 256


def kbd_history(snapshots: Any, business_date: str, static: Snapshot) -> dict[date, ZcycParameters]:
    """The end-of-day KBD parameters of the cache's market snapshots of the last ``max fixing_offset +
    KBD_HISTORY_EXTRA_DAYS`` market dates before ``business_date`` (``eod_final``, else ``eod_preliminary``), for the
    KBD floaters' past fixings (``kbd_fixing_entries``); empty without a KBD floater in the static. ``snapshots``: a
    ``SnapshotDir``. A final that cannot be read gives way to the date's preliminary; neither is a gap."""
    offsets = [int(f["fixing_offset"]) for f in static.data.get("floater_formulas") or ()
               if f.get("benchmark") == "ZCYC" and f.get("fixing_offset") is not None]
    if not offsets:
        return {}
    dates = sorted({d for cut in ("eod_final", "eod_preliminary") for d in snapshots.market_dates(cut)
                    if d < business_date})[-(max(offsets) + KBD_HISTORY_EXTRA_DAYS):]
    out: dict[date, ZcycParameters] = {}
    for d in dates:
        for cut in ("eod_final", "eod_preliminary"):
            try:
                sid = snapshots.market_id(d, cut)
            except SnapshotError:
                continue
            if sid not in _KBD_PARAMS:
                try:
                    z = snapshots.get(sid).data["zcyc_params"][0]
                    _KBD_PARAMS[sid] = zcyc_parameters(z["trade_date"], z["params"], sid)
                except (SnapshotError, KeyError, IndexError, ValueError):
                    continue  # an unreadable final: the date's preliminary close, else a gap
                while len(_KBD_PARAMS) > _KBD_PARAMS_SIZE:
                    del _KBD_PARAMS[next(iter(_KBD_PARAMS))]
            out[_KBD_PARAMS[sid].trade_date] = _KBD_PARAMS[sid]
            break
    return out


# ---- what a run lacks (R14, R15): codes for the run log, the pages and the diagnostics

RATES_DATASETS = ("ruonia_ois", "key_rate_swap")
INPUT_CODE = {"missing": "curve_missing", "error": "curve_error", "no_discount": "curve_unbuilt"}
INPUT_TEXT = {
    "curve_missing:ruonia_ois": "нет кривой RUONIA в срезе хаба за {d} (нет котировок RUONIA OIS) — облигации "
                                "дисконтированы по КБД, риск отнесён на ОФЗ (RUB OFZ); базис не разложен: "
                                "нет кривой RUONIA",
    "curve_error:ruonia_ois": "кривая RUONIA за {d} не построена из котировок RUONIA OIS — облигации дисконтированы "
                              "по КБД, риск отнесён на ОФЗ (RUB OFZ); базис не разложен: "
                              "нет кривой RUONIA",
    "curve_missing:key_rate_swap": "нет кривой ключевой ставки в срезе хаба за {d} (нет котировок IRS KEYRATE) — "
                                   "флоатеры на КС оценены запасной ступенью, риск КС по дюрации",
    "curve_error:key_rate_swap": "кривая ключевой ставки за {d} не построена из котировок IRS KEYRATE — флоатеры на "
                                 "КС оценены запасной ступенью, риск КС по дюрации",
    "curve_unbuilt:key_rate_swap": "кривая ключевой ставки за {d} не строится без кривой RUONIA — флоатеры на КС "
                                   "оценены запасной ступенью, риск КС по дюрации",
    "fixings_error": "фиксинги RUONIA и КС за {d} не прочитаны — флоатеры оценены запасной ступенью",
}
"""Russian text of each code, ``{d}``: the business date (dd.mm)."""
INPUT_CURVE = {"ruonia_ois": "RUB RUONIA", "key_rate_swap": "RUB KEY"}
"""The published curve (``valuation.bonds.RISK_CURVES``) a code's dataset gives."""


def quote_set_coverage(market: Snapshot) -> dict[str, dict[str, list[str]]]:
    """The hub's coverage of the RUONIA OIS and key-rate swap series in ``market``: per dataset the sources present and
    the expected ones missing (``curve_quote_sets`` coverage: ``source/dataset``)."""
    ds = next((d for d in market.doc.get("datasets") or () if d.get("name") == "curve_quote_sets"), None)
    cov = (ds or {}).get("coverage") or {}
    out = {}
    for name in RATES_DATASETS:
        out[name] = {k: sorted(s.split("/")[0] for s in cov.get(k) or () if s.endswith("/" + name))
                     for k in ("present", "missing")}
    return out


def input_codes(status: dict[str, str]) -> list[str]:
    """``curve_missing:ruonia_ois``, ``curve_error:key_rate_swap``, ``curve_unbuilt:key_rate_swap``, ``fixings_error``
    for the inputs of ``orchestrator.with_rates`` that are not ``ok``."""
    out = [f"{INPUT_CODE[status[n]]}:{n}" for n in RATES_DATASETS if status.get(n, "ok") != "ok"]
    return out + (["fixings_error"] if status.get("fixings", "ok") != "ok" else [])


def _inferred_codes(lineage: dict[str, Any]) -> list[str]:
    """The codes of a run made before ``with_rates`` recorded them, from its error messages."""
    err, out = lineage.get("curve_error") or "", []
    if "ruonia_ois" not in lineage and err:
        out += ["curve_missing:ruonia_ois" if "no ruonia_ois quote set" in err else "curve_error:ruonia_ois",
                "curve_unbuilt:key_rate_swap"]
    elif "key_rate" not in lineage and err:
        out.append("curve_missing:key_rate_swap" if "no key_rate_swap quote set" in err else "curve_error:key_rate_swap")
    return out + (["fixings_error"] if lineage.get("fixings_error") else [])


def input_notes(lineage: dict[str, Any] | None, business_date: date | str) -> list[dict[str, Any]]:
    """What the run lacks, one ``{code, curve, text, detail}`` per code of its rates lineage (``with_rates``; inferred
    from the error messages for an older run): ``curve`` is the published curve that is missing (None: fixings),
    ``text`` the Russian line the run log and the risk pages show, ``detail`` the error (no position data)."""
    if not lineage:
        return []
    d = date.fromisoformat(business_date) if isinstance(business_date, str) else business_date
    codes = lineage.get("codes")
    if codes is None:
        codes = _inferred_codes(lineage)
    out = []
    for code in codes:
        name = code.partition(":")[2]
        out.append({"code": code, "curve": INPUT_CURVE.get(name),
                    "text": INPUT_TEXT.get(code, code).format(d=f"{d:%d.%m}"), "detail": _detail(code, lineage)})
    return out


def _detail(code: str, lineage: dict[str, Any]) -> str | None:
    if code == "fixings_error":
        return lineage.get("fixings_error")
    if code.startswith("curve_unbuilt"):
        return None
    if code.endswith(":key_rate_swap"):
        return lineage.get("key_rate_error") or lineage.get("curve_error")
    return lineage.get("curve_error")
