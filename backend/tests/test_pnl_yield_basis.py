"""Yield attribution, with synthetic bonds, prices, FX and position sizes."""

from __future__ import annotations

import copy
import math
from dataclasses import replace
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from rub_fixed_income import DayCount, PerpetualTail, YieldConvention
from rub_fixed_income.perpetual import tail_pv_at_yield
from store_rows import insert_run
from test_slice_s2 import shifted_prev

from desk import orchestrator, store
from desk.api import create_app, pnl_checks, pnl_history, pnl_mtd
from desk.api.concepts_run import _pnl
from desk.marketdata.adapter import BondQuote, BondTerms, Coupon, Redemption
from desk.marketdata.bundle import SnapshotDir
from desk.orchestrator import Outcome, attach_pnl, prepare
from desk.pnl import new_trades
from desk.pnl.flash import NoPnl
from desk.pnl.reasons import (
    YIELD_NO_CURVE,
    YIELD_RESIDUAL,
    YIELD_SCHEDULE_CHANGE,
    YIELD_STALE_PRICE,
    other_reason,
)
from desk.publish.summary import pnl_factors
from desk.valuation import fallback
from desk.valuation.bonds import face_on

D0, D1 = date(2026, 10, 14), date(2026, 10, 15)
FIRST, SECOND, LAST = (date(year, 10, 15) for year in range(2027, 2030))
Y0, Y1 = 0.065, 0.14
R0, R1 = 91.0, 96.0
Q = 7.0
FLOWS = ((FIRST, 4.0), (SECOND, 5.0), (LAST, 106.0))


@pytest.fixture(scope="module")
def market_fixture():
    return prepare(SnapshotDir(Path(__file__).parent / "fixtures" / "mdhub_v1"), D1.isoformat())


@pytest.fixture
def dates(market_fixture):
    def market(ctx, day, rate):
        view = copy.copy(ctx.market)
        view.business_date = day
        view.fx = lambda ccy: ({"moex_19": rate, "cbr": rate - 1.0, "cbr_next": rate - 0.5}
                               if ccy == "CHF" else {"cbr": None})
        return replace(ctx, market=view)

    return market(shifted_prev(market_fixture, D0), D0, R0), market(market_fixture, D1, R1)


def _terms(ccy="CHF", *, payment=False, perpetual=False):
    start = D1 - timedelta(days=365)
    pay_dates = (D1, FIRST, SECOND, LAST) if payment else (FIRST, SECOND, LAST)
    amounts = (3, 4, 5, 6) if payment else (4, 5, 6)
    coupons = tuple(Coupon(i, lo, hi, None, Decimal(5), Decimal(amount), "known")
                    for i, (lo, hi, amount) in enumerate(zip((start, *pay_dates[:-1]), pay_dates, amounts), 1))
    redemptions = (Redemption(LAST, "maturity", Decimal(80 if payment else 100)),)
    if payment:
        redemptions = (Redemption(D1, "amortization", Decimal(20)), *redemptions)
    return BondTerms(
        secid="SYNTH-FIXED", isin=None, name="Synthetic fixed bond", short_name=None, bond_class="corporate",
        status="active", issuer_id=None, currency=ccy, face_unit=ccy, face_value=Decimal(100),
        coupon_type="fixed", coupon_frequency=1, maturity_date=None if perpetual else LAST, is_perpetual=perpetual,
        is_structured=False, is_face_indexed=False, is_fx_face=ccy != "RUB", is_amortizing=payment,
        calendar="MOEX", primary_board=None, settle_lag_days=0, labels=(), coupons=coupons,
        redemptions=() if perpetual else redemptions, offers=(), floater_formula=None, face_date=D0,
    )


def _pv(on, y, flows=FLOWS, basis=365):
    return math.fsum(amount / (1 + y) ** ((pay - on).days / basis) for pay, amount in flows if pay > on)


def _mark(ctx, terms, dirty, *, quality="market_value", accrued=0.0, price_date=None, quantity=Q):
    day = ctx.business_date
    face = face_on(terms, day)
    clean = (Decimal(str(dirty)) - Decimal(str(accrued))) / face * 100
    quote = BondQuote(terms.secid, "TEST", day, face, Decimal(str(accrued)), {"close": clean}, 1,
                      {"effective_yield_pct": 99.0})
    reason = "no_foreign_curve" if terms.face_unit != "RUB" else "core_missing_market_data"
    out = Outcome(terms.secid, terms, quote, reason=reason)
    v = fallback.approximate(ctx, out, quantity, fallback.FallbackContext(ctx, history=[]))
    assert v is not None and v.quality == "market_value"
    stale = ((fallback.stale_note(price_date, day, "close"),) if price_date is not None else ())
    return replace(out, valuation=replace(v, quality=quality, ytm_pct=99.0, assumptions=(*v.assumptions, *stale)))


def _attach(dates, prev, cur):
    attach_pnl(dates[0], [prev], dates[1], [cur])
    assert cur.no_pnl is None and cur.pnl is not None
    return cur.pnl


def _assert_identity(pnl):
    assert pnl.total == pytest.approx(pnl.explained, abs=1e-9, rel=0)
    assert abs(pnl.identity_error) < 1e-9


@pytest.mark.parametrize("basis", [365, 360])
def test_chf_price_move_at_own_yields_with_fx_and_convexity(dates, monkeypatch, basis):
    if basis == 360:
        core_instrument = fallback.core_instrument
        conv = YieldConvention(day_count=DayCount.ACT_360)
        monkeypatch.setattr(fallback, "core_instrument",
                            lambda *args, **kw: replace(core_instrument(*args, **kw), yield_convention=conv))
    terms = _terms()
    p0, p1 = _pv(D0, Y0, basis=basis), _pv(D1, Y1, basis=basis)
    prev, cur = _mark(dates[0], terms, p0), _mark(dates[1], terms, p1)
    pnl = _attach(dates, prev, cur)
    rolled = _pv(D1, Y0, basis=basis)
    assert pnl.method == "desk-flash-yield-v2"
    assert pnl.carry == pytest.approx(Q * R1 * (rolled - p0), abs=1e-7)
    assert pnl.yield_move == pytest.approx(Q * R1 * (p1 - rolled), abs=1e-7)
    derivative = -math.fsum(amount * ((day - D1).days / basis) / (1 + Y0) ** (1 + (day - D1).days / basis)
                            for day, amount in FLOWS)
    assert pnl.yield_move > Q * R1 * derivative * (Y1 - Y0) + 100
    assert pnl.fx_gross == pytest.approx(Q * p0 * (R1 - R0)) and pnl.fx_gross_cbr == pytest.approx(pnl.fx_gross)
    assert abs(pnl.other) < 1e-6
    assert pnl.other_reason == (other_reason(YIELD_RESIDUAL) if pnl.other else None)
    assert pnl.as_tdm()["yield_move"] == pnl.yield_move
    assert pnl.extra()["yield_inputs"] == pytest.approx(
        {"y0_pct": 100 * Y0, "y1_pct": 100 * Y1, "dy_bp": 10_000 * (Y1 - Y0)})
    _assert_identity(pnl)


@pytest.mark.parametrize("changed", [False, True])
def test_amortization_coupon_and_revisions_in_the_payment_window(dates, changed):
    old = _terms(payment=True)
    flows0 = ((D1, 23.0), *FLOWS[:-1], (LAST, 86.0))
    new, flows1 = old, flows0
    if changed:
        coupons = (replace(old.coupons[0], amount_per_bond=Decimal(5)),
                   replace(old.coupons[1], amount_per_bond=Decimal(11)), *old.coupons[2:])
        new, flows1 = replace(old, coupons=coupons), ((D1, 25.0), (FIRST, 11.0), (SECOND, 5.0), (LAST, 86.0))
    p0, p1 = _pv(D0, Y0, flows0), _pv(D1, Y1, flows1)
    prev, cur = _mark(dates[0], old, p0), _mark(dates[1], new, p1)
    pnl = _attach(dates, prev, cur)
    assert prev.valuation.face_rub / R0 == 100 and cur.valuation.face_rub / R1 == 80
    assert pnl.received_rub == Q * R1 * flows1[0][1]
    rolled, repriced = _pv(D1, Y0, flows0), _pv(D1, Y1, flows0)
    assert pnl.carry == pytest.approx(Q * R1 * (rolled + 23.0 - p0), abs=1e-7)
    assert pnl.yield_move == pytest.approx(Q * R1 * (repriced - rolled), abs=1e-7)
    assert pnl.other == pytest.approx(Q * R1 * (p1 - repriced + flows1[0][1] - 23.0), abs=1e-7)
    if changed:
        assert pnl.other_reason["code"] == YIELD_SCHEDULE_CHANGE
    else:
        assert pnl.other_reason == (other_reason(YIELD_RESIDUAL) if pnl.other else None)
    _assert_identity(pnl)


def test_fractional_coupon_on_large_fx_position_does_not_report_a_schedule_change(dates):
    quantity, fx, amount = 1_000_000, 69.1153, Decimal("3.47")
    cash = float(amount)
    assert abs(quantity * cash * fx - (quantity * fx) * cash) > 1e-9
    dates[1].market.fx = lambda ccy: {"moex_19": fx, "cbr": fx}
    old = _terms(payment=True)
    terms = replace(old, coupons=(replace(old.coupons[0], amount_per_bond=amount), *old.coupons[1:]),
                    is_amortizing=False, redemptions=_terms().redemptions)
    prev = _mark(dates[0], terms, _pv(D0, Y0, ((D1, cash), *FLOWS)), quantity=quantity)
    cur = _mark(dates[1], terms, _pv(D1, Y1), quantity=quantity)
    pnl = _attach(dates, prev, cur)
    assert pnl.method == fallback.YIELD_METHOD and abs(pnl.other) < 0.01
    assert pnl.received_rub == quantity * cash * fx
    assert pnl.other_reason == (other_reason(YIELD_RESIDUAL) if pnl.other else None)
    assert pnl.explained == pytest.approx(pnl.total, abs=1e-5, rel=0)


def test_perpetual_with_fixed_tail(dates):
    terms = _terms(perpetual=True)
    flows = (*FLOWS[:-1], (LAST, 6.0))
    tail = PerpetualTail(LAST, 6.0, period_months=12)

    def pv(d, y):
        return _pv(d, y, flows) + tail_pv_at_yield(tail, d, y, YieldConvention())

    p0, p1, rolled = pv(D0, Y0), pv(D1, Y1), pv(D1, Y0)
    pnl = _attach(dates, _mark(dates[0], terms, p0), _mark(dates[1], terms, p1))
    assert pnl.carry == pytest.approx(Q * R1 * (rolled - p0), abs=1e-7)
    assert pnl.yield_move == pytest.approx(Q * R1 * (p1 - rolled), abs=1e-7)
    assert abs(pnl.other) < 1e-6
    _assert_identity(pnl)


def test_stale_end_keeps_clean_price_without_solving_todays_yield(dates, monkeypatch):
    terms, p0, accrued = _terms(), _pv(D0, Y0), 0.04
    prev = _mark(dates[0], terms, p0)
    cur = _mark(dates[1], terms, p0 + accrued, quality="stale_price", accrued=accrued, price_date=D0)
    assert prev.valuation.clean_pct == pytest.approx(cur.valuation.clean_pct)
    solve = fallback.own_analytics

    def analytics(schedule, day, dirty, face):
        if day == D1:
            return fallback.OwnFailure("synthetic stale mark has no solution", "no_solution")
        return solve(schedule, day, dirty, face)

    monkeypatch.setattr(fallback, "own_analytics", analytics)
    pnl = _attach(dates, prev, cur)
    rolled = _pv(D1, Y0)
    assert pnl.yield_move == 0.0 and pnl.other_reason["code"] == YIELD_STALE_PRICE
    assert pnl.carry == pytest.approx(Q * R1 * (rolled - p0), abs=1e-7)
    assert pnl.other == pytest.approx(Q * R1 * (p0 + accrued - rolled), abs=1e-7)
    _assert_identity(pnl)


def test_market_after_stale_start_records_the_last_price_date(dates):
    terms, price_date = _terms(), D0 - timedelta(days=3)
    prev = _mark(dates[0], terms, _pv(D0, Y0), quality="stale_price", price_date=price_date)
    pnl = _attach(dates, prev, _mark(dates[1], terms, _pv(D1, Y1)))
    assert pnl.yield_move == pytest.approx(Q * R1 * (_pv(D1, Y1) - _pv(D1, Y0)), abs=1e-7)
    assert pnl.extra()["yield_inputs"]["prev_price_date"] == price_date.isoformat()
    assert price_date.isoformat() in pnl.note
    _assert_identity(pnl)


@pytest.mark.parametrize("case", ["model", "par", "floating", "broken", "projected", "face", "no_y0", "no_y1", "no_fx"])
def test_ineligible_prices_or_schedules_keep_simple_pnl(dates, case):
    terms = _terms()
    prev, cur = _mark(dates[0], terms, _pv(D0, Y0)), _mark(dates[1], terms, _pv(D1, Y1))
    if case in ("model", "par"):
        cur.valuation = replace(cur.valuation, quality="model_price" if case == "model" else "par_proxy")
    elif case == "floating":
        cur.terms = replace(terms, coupon_type="floating")
    elif case == "broken":
        prev.terms = replace(terms, labels=("future_redemptions_differ_from_face",))
    elif case == "projected":
        cur.terms = replace(terms, coupons=(*terms.coupons[:-1], replace(terms.coupons[-1], status="projected_by_moex")))
    elif case == "face":
        cur.valuation = replace(cur.valuation, face_rub=cur.valuation.face_rub + R1)
    elif case in ("no_y0", "no_y1"):
        side = prev if case == "no_y0" else cur
        side.valuation = replace(side.valuation, dirty_rub=0.01)
    else:
        dates[0].market.fx = lambda ccy: {"cbr": None}
    pnl = _attach(dates, prev, cur)
    assert pnl.method == fallback.METHOD and pnl.yield_move is None and "yield_move" not in pnl.as_tdm()
    assert pnl.carry == 0.0 and pnl.other == pytest.approx(pnl.total - pnl.fx_gross)
    _assert_identity(pnl)


@pytest.mark.parametrize("path", ["mixed", "switch", "curve_missing", "core_error", "identity_failed"])
def test_rub_market_prices_use_yield_when_curve_flash_is_unavailable(dates, monkeypatch, path):
    terms = _terms("RUB")
    prev, cur = _mark(dates[0], terms, _pv(D0, Y0)), _mark(dates[1], terms, _pv(D1, Y1))
    for o, day in ((prev, D0), (cur, D1)):
        if path == "mixed" and o is prev:
            continue
        _, flows, instrument, _ = fallback._schedule(terms, day)
        curve = "RUB_KBD" if path == "switch" and o is prev else "RUB_RUONIA_OIS"
        o.valuation = replace(o.valuation, quality="exact", cashflows=flows, instrument=instrument,
                              discount_curve_id=curve)

    def refuse(*args):
        assert path not in ("mixed", "switch")
        raise NoPnl(path, "synthetic refusal")

    monkeypatch.setattr(orchestrator, "explain", refuse)
    pnl = _attach(dates, prev, cur)
    assert pnl.method == fallback.YIELD_METHOD
    assert pnl.yield_move == pytest.approx(Q * (_pv(D1, Y1) - _pv(D1, Y0)), abs=1e-7)
    assert pnl.fx_gross == 0.0
    _assert_identity(pnl)


def test_intraday_trade_keeps_yield_attribution_on_starting_quantity_and_splits_lots(dates, monkeypatch):
    terms = _terms()
    prev, start = _mark(dates[0], terms, _pv(D0, Y0)), _mark(dates[1], terms, _pv(D1, Y1))
    pnl = _attach(dates, prev, start)
    monkeypatch.setitem(dates[1].static.bonds, terms.secid, terms)
    monkeypatch.setattr(new_trades, "portfolio_pnl", lambda *a: {"LOT-A": start})
    lots = [replace(start, valuation=replace(start.valuation, quantity=q, pv_rub=start.valuation.dirty_rub * q))
            for q in (Q, 3.0)]
    summary = {"trades": [{"row": "LOT-A", "trade_id": "SYNTH-TRADE", "side": "buy", "quantity": 3.0,
                           "price_pct": start.valuation.clean_pct - 0.6, "accrued_ccy": 0.0, "ccy": "CHF"}],
               "rows": {"LOT-A": {"start": Q, "book": "TEST-BOOK", "bond": terms.secid,
                                  "members": {"LOT-A": Q, "LOT-B": 3.0}}}}
    outcome = new_trades.attach(*dates, SimpleNamespace(), SimpleNamespace(position_ids=["LOT-A", "LOT-B"]),
                                lots, summary, None)
    assert outcome["split"] == 1
    a, b = (o.pnl for o in lots)
    assert a.yield_move == pytest.approx(pnl.yield_move * 0.7)
    assert b.yield_move == pytest.approx(pnl.yield_move * 0.3)
    nt = 3.0 * 0.6 * R1
    assert a.new_trades + b.new_trades == pytest.approx(nt)
    assert a.total + b.total == pytest.approx(pnl.total + nt)
    for row in (a, b):
        _assert_identity(row)


def test_legacy_jsonb_reconciles_and_aggregates_alongside_the_new_factor(dates, store_url):
    terms = _terms()
    prev, cur = _mark(dates[0], terms, _pv(D0, Y0)), _mark(dates[1], terms, _pv(D1, Y1))
    pnl = _attach(dates, prev, cur)
    old_pnl = replace(pnl, yield_move=None, method="desk-flash-yield-v1", yield_inputs={},
                      other=pnl.other + pnl.yield_move, other_reason=other_reason(YIELD_NO_CURVE),
                      prev_date=D0 - timedelta(days=1), as_of=D0)
    older_market = copy.copy(dates[0].market)
    older_market.business_date = old_pnl.prev_date
    old_id = insert_run(store_url, dates[0], [("TEST-POS", "TEST-BOOK", replace(prev, pnl=old_pnl))], older_market)
    new_id = insert_run(store_url, dates[1], [("TEST-POS", "TEST-BOOK", cur)], dates[0].market)
    with store.connect(store_url) as con:
        old = con.execute("SELECT pnl FROM run_position WHERE run_id = %s", (old_id,)).fetchone()[0]
        assert "yield_move" not in old
        assert "yield_inputs" not in old["extra"]
        assert pnl_history.amounts(old)["grossCheck"] == pytest.approx(0.0, abs=1e-9)
        assert "yield_move" not in pnl_history.amounts(old)["missing"]
        assert pnl_factors(old)["yield_move"] is None and _pnl(old)["yieldMove"] is None
        new, fact = con.execute("SELECT pnl, fact FROM run_position WHERE run_id = %s", (new_id,)).fetchone()
        assert pnl_factors(new)["yield_move"] == _pnl(new)["yieldMove"] == pnl.yield_move
        assert new["extra"]["yield_inputs"] == fact["extra"]["pnl"]["yield_inputs"] == pnl.yield_inputs
        assert not new["extra"].keys() & pnl.yield_inputs.keys()
        assert new["other"] != 0
        assert pnl_checks.reason_key({"reason": new["extra"].get("other_reason")}, new["other"]) == YIELD_RESIDUAL

    with TestClient(create_app(store_url)) as client:
        for rid, expected in ((old_id, None), (new_id, pnl.yield_move)):
            response = client.get(f"/api/v1/runs/{rid}/pnl")
            assert response.status_code == 200
            assert response.json()["totals"]["_total"]["yield_move"] == expected
        scope = {"from": D0.isoformat(), "to": D1.isoformat(), "run_id": new_id}
        response = client.get("/api/v1/history/pnl", params=scope)
        assert response.status_code == 200
        report = response.json()["summary"]
        factor = next(c for c in report["components"] if c["key"] == "yield_move")
        assert factor["value"] == pnl.yield_move and factor["missing"] == 0
        assert report["grossCheck"] == pytest.approx(0.0, abs=1e-8)
        period = client.get("/api/v1/history/pnl/period", params=scope | {"gran": "day"})
        assert period.status_code == 200
        assert period.json()["summary"]["c"]["yield_move"] == pnl.yield_move
        assert period.json()["positions"][0]["reasons"] == [YIELD_NO_CURVE, YIELD_RESIDUAL]
        position = client.get("/api/v1/history/pnl/position", params=scope | {
            "position_book": "TEST-BOOK", "position_id": "TEST-POS",
        })
        assert position.status_code == 200
        day = position.json()["days"][-1]
        assert day["c"]["yield_move"] == pnl.yield_move
        assert day["yieldInputs"]["dy_bp"] == pnl.yield_inputs["dy_bp"]

    with store.connect(store_url) as con:
        con.row_factory = dict_row
        for rid, day, expected in ((old_id, D0, None), (new_id, D1, pnl.yield_move)):
            run = con.execute("SELECT * FROM run WHERE run_id = %s", (rid,)).fetchone()
            by_id = pnl_mtd.by_position(pnl_mtd.totals(con, run, day)["positions"])
            assert by_id["TEST-POS"]["mtdParts"]["yield_move"] == expected
