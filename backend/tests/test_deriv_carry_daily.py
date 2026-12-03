"""Daily derivative attribution on the public market fixture with synthetic terms and marks."""

from __future__ import annotations

import copy
import math
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from rub_fixed_income import DiscountCurve
from store_rows import insert_run
from test_deriv_pnl_flows_466 import BD, FIX, PREV, _with_fixings_from_september, fx_leg, inputs, leg
from test_fx_futures_695 import future, market_with, usd_future
from test_fx_futures_695 import inputs as future_inputs
from test_slice_s2 import shifted_curve, shifted_prev

from desk import store
from desk.api import create_app, pnl_mtd
from desk.marketdata.bundle import SnapshotDir
from desk.orchestrator import prepare
from desk.pnl import direct
from desk.pnl.reasons import CORE_FX_METHOD, FX_FUTURE_METHOD, RATES_CORE_METHOD
from desk.publish import summary
from desk.valuation import derivatives, positions

FORWARD = {**fx_leg("F1", "far", "sell", 20e6, 256e6, "2027-01-19"), "product_kind": "fx_forward"}
CROSS = {**FORWARD, "trade_id": "X1", "base_ccy": "USD", "quote_ccy": "CNY",
         "side": "buy", "notional_base": "2000000", "notional_quote": "14000000"}
SWAP = [fx_leg("S1", "near", "buy", 20e6, 245e6, BD.isoformat()),
        fx_leg("S1", "far", "sell", 20e6, 256e6, "2027-01-19")]
CCS = [
    leg("C1", "rub", "pay", product_kind="ccs", fixed_rate_pct="14", notional_ccy="125000000",
        maturity_date="2027-09-14", notional_exchange="initial_and_final"),
    leg("C1", "cny", "receive", product_kind="ccs", fixed_rate_pct="3", notional_ccy="10000000",
        ccy="CNY", maturity_date="2027-09-14", notional_exchange="initial_and_final"),
]


@pytest.fixture(scope="module")
def markets():
    cur = _with_fixings_from_september(prepare(SnapshotDir(FIX), BD.isoformat()))
    cur = replace(cur, quote_curves=(), fx=replace(cur.fx, implied_requests={}))
    prior = shifted_prev(cur, PREV, 0.0)
    market = copy.copy(cur.market)
    market.business_date = PREV
    market.fx = cur.market.fx
    spots = {c: replace(s, value_date=BD) for c, s in prior.fx.spots.items()}
    # Keep the built curves' shapes by tenor, and keep the TOM lag on both days.
    core = replace(prior.core_market, fx_spots=tuple(replace(s, value_date=BD) for s in prior.core_market.fx_spots))
    return replace(prior, market=market, core_market=core, fx=replace(prior.fx, spots=spots)), cur


@pytest.fixture
def core_horizons(monkeypatch):
    results = {}
    real = derivatives.horizon_portfolio

    def capture(**kw):
        result = real(**kw)
        if "fx_horizon" in kw:  # the daily attribution call, apart from the cash flow projections
            assert kw["fx_horizon"] == "spot_held"
            for entry in (*result.fx_forwards, *result.fx_crosses, *result.xccy_swaps, *result.fx_futures):
                results[entry.position_id] = entry
        return result

    monkeypatch.setattr(derivatives, "horizon_portfolio", capture)
    return results


def _day(prev, cur, terms, *, ccy="CNY", horizon=True, asset_class="fx"):
    pid = terms[0]["trade_id"]
    fields = {"asset_class": asset_class, "ccy": ccy}
    before = inputs(PREV, terms, pid, **fields)
    now = inputs(BD, terms, pid, **fields)
    p = positions.plan(prev, before, horizon=BD if horizon else None, second_order=False).direct
    o = positions.plan(cur, now, second_order=False).direct
    direct.attach(prev, cur, o, now, p, before.valid_dates)
    assert o[pid].no_pnl is None
    return o[pid], p[pid]


def _check_attribution(pnl, horizon):
    assert pnl.carry == horizon.carry_rub
    assert pnl.rolldown == horizon.rolldown_rub
    assert pnl.carry + pnl.rolldown == pytest.approx(horizon.horizon_pnl_rub, abs=1e-8)
    assert pnl.explained == pytest.approx(pnl.total, abs=1e-6, rel=0)


def test_fx_forward_carry_explains_a_still_market(markets, core_horizons):
    o, p = _day(*markets, [FORWARD])
    assert o.pnl.method == RATES_CORE_METHOD
    assert p.valuation.extra["horizon"]["date"] == BD.isoformat()
    _check_attribution(o.pnl, core_horizons["F1#0"])
    assert "FX at the D-1 spot (spot held)" in o.pnl.note
    assert o.pnl.fx_gross == 0.0 and o.pnl.rates == pytest.approx(0.0, abs=1e-6)
    assert 0 < abs(o.pnl.total) and abs(o.pnl.other) <= 0.01 * abs(o.pnl.total)


def test_fx_forward_spot_move_goes_to_fx_only(markets):
    prev, cur = markets
    base, _ = _day(prev, cur, [FORWARD])
    spot = replace(cur.fx.spots["CNY"], rub_per_unit=cur.fx.spots["CNY"].rub_per_unit + 1.0)
    market = copy.copy(cur.market)
    market.fx = lambda c: {**cur.market.fx(c), "moex_19": spot.rub_per_unit} if c == "CNY" else cur.market.fx(c)
    fx = replace(cur.fx, spots={**cur.fx.spots, "CNY": spot}, rates={**cur.fx.rates, "CNY": (spot.rub_per_unit, "test")})
    core = replace(cur.core_market, fx_spots=tuple(spot if s.currency == "CNY" else s for s in cur.core_market.fx_spots))
    o, p = _day(prev, replace(cur, market=market, fx=fx, core_market=core), [FORWARD])
    assert o.pnl.method == RATES_CORE_METHOD
    assert o.pnl.fx_gross == pytest.approx(p.valuation.fx_delta["CNY"])
    assert (o.pnl.carry, o.pnl.rolldown, o.pnl.rates) == (base.pnl.carry, base.pnl.rolldown, base.pnl.rates)
    assert abs(o.pnl.other) < 0.01 * abs(o.pnl.fx_gross)
    assert o.pnl.explained == pytest.approx(o.pnl.total, abs=1e-6, rel=0)


def test_fx_swap_with_near_leg_on_d_stays_unsplit(markets, caplog):
    with caplog.at_level("INFO", logger=direct.__name__):
        o, p = _day(*markets, SWAP)
    h = p.valuation.extra["horizon"]
    assert abs(h["received_rub"]) > direct.RECEIVED_TOL_RUB and o.pnl.received_rub == 0.0
    assert o.pnl.method == CORE_FX_METHOD
    assert o.pnl.carry is None and o.pnl.rolldown is None
    assert o.pnl.other_reason["code"] == "fx_core_rest"
    assert o.pnl.other_reason["detail"] == f"деньги окна ядра {h['received_rub']:,.0f} ≠ потоки 0 ₽"
    assert o.pnl.explained == pytest.approx(o.pnl.total, abs=1e-6, rel=0)
    assert [r.message for r in caplog.records if r.name == direct.__name__] == [
        "деривативы ядра: разложено 0 из 1; без разложения: деньги окна ≠ потоки 1"]


def test_horizon_batch_refusal_retries_rows_and_rejects_partial_horizon(markets, monkeypatch):
    prev, _ = markets
    swap = inputs(PREV, SWAP, "S1", asset_class="fx", ccy="CNY")
    forward = inputs(PREV, [FORWARD], "F1", asset_class="fx", ccy="CNY")
    inp = replace(swap, rows=swap.rows + forward.rows, extra=swap.extra | forward.extra,
                  trade_terms=swap.trade_terms + forward.trade_terms)
    real = derivatives.horizon_portfolio
    calls = []

    def refuse_or_omit(**kw):
        ids = tuple(i.instrument_id for i in kw["instruments"])
        calls.append(ids)
        if len(ids) == 3:
            raise ValueError("synthetic batch refusal")
        res = real(**kw)
        if len(ids) == 2:
            assert len(res.fx_forwards) == 2
            return replace(res, fx_forwards=res.fx_forwards[:1])
        return res

    monkeypatch.setattr(derivatives, "horizon_portfolio", refuse_or_omit)
    planned = positions.plan(prev, inp, horizon=BD, second_order=False).direct
    assert calls == [("S1#0", "S1#1", "F1#0"), ("S1#0", "S1#1"), ("F1#0",)]
    assert "horizon" not in planned["S1"].valuation.extra
    assert planned["F1"].valuation.extra["horizon"]["date"] == BD.isoformat()


def test_fx_cross_carry_split(markets, core_horizons):
    o, p = _day(*markets, [CROSS], ccy="USD")
    assert p.valuation.extra["core"]["product"] == "fx_cross"
    assert o.pnl.method == RATES_CORE_METHOD
    _check_attribution(o.pnl, core_horizons["X1#0"])
    assert o.pnl.fx_gross == 0.0 and o.pnl.rates == pytest.approx(0.0, abs=1e-6)
    assert 0 < abs(o.pnl.total) and abs(o.pnl.other) <= 0.01 * abs(o.pnl.total)


def test_ccs_carry_split(markets, core_horizons):
    o, p = _day(*markets, CCS, asset_class="otc", ccy="RUB")
    assert p.valuation.extra["core"]["product"] == "ccs"
    assert o.pnl.method == RATES_CORE_METHOD
    _check_attribution(o.pnl, core_horizons["C1#0"])
    assert o.pnl.fx_gross == 0.0 and o.pnl.rates == pytest.approx(0.0, abs=1e-6)
    assert abs(o.pnl.other) <= 0.01 * abs(o.pnl.total)


def _foreign_move(ctx, cid, bp):
    curves = tuple(replace(e, curve=shifted_curve(e.curve, BD, -bp)) if e.curve_id == cid else e
                   for e in ctx.core_market.curves)
    assert any(e.curve_id == cid and isinstance(e.curve, DiscountCurve) for e in curves)
    return replace(ctx, core_market=replace(ctx.core_market, curves=curves))


def test_foreign_curve_zero_unit_moves(markets):
    prev, cur = markets
    base, p = _day(prev, cur, [FORWARD])
    cid = next(c for c in p.valuation.curve_buckets if c.startswith("CNY"))
    assert prev.curve_units()[cid] == cur.curve_units()[cid] == "zero"
    shocked, _ = _day(prev, _foreign_move(cur, cid, 10.0), [FORWARD])
    pnl = shocked.pnl
    assert pnl.curve_moves_bp[cid] == pytest.approx(dict.fromkeys(p.valuation.curve_buckets[cid], 10.0))
    assert pnl.rates == pytest.approx(math.fsum(p.valuation.curve_buckets[cid].values()) * 10.0)
    assert abs(pnl.rates) > 0 and abs(pnl.other - base.pnl.other) < 0.02 * abs(pnl.rates)
    assert pnl.explained == pytest.approx(pnl.total, abs=1e-6, rel=0)


@pytest.mark.parametrize("quote_prev,quote_cur", [(True, True), (True, False), (False, True)])
def test_foreign_curve_quote_unit_is_left_out(markets, quote_prev, quote_cur):
    prev, cur = markets
    cid = "CNY XCCY"
    entry = cur.fx.quote_entries[cid]
    request = replace(entry.curve, trade_date=PREV, spot_value_date=BD)
    prev = replace(prev, fx=replace(prev.fx, quote_entries={cid: replace(entry, curve=request)}))
    prev, cur = (replace(ctx, quote_curve_risk=use_quotes, fx_options=replace(ctx.fx_options, foreign_curve="xccy"))
                 for ctx, use_quotes in ((prev, quote_prev), (cur, quote_cur)))
    assert any(ctx.curve_units()[cid] == "xccy_quote_fx" for ctx in (prev, cur))
    o, p = _day(prev, _foreign_move(cur, cid, 10.0), [FORWARD])
    pnl = o.pnl
    assert pnl.method == RATES_CORE_METHOD and any(p.valuation.curve_buckets[cid].values())
    assert cid not in (pnl.curve_moves_bp or {}) and cid not in (pnl.rates_linear_curves or {})
    assert cid in pnl.note and cid in pnl.other_reason["detail"]
    assert pnl.other == pytest.approx(pnl.total - pnl.fx_gross - pnl.carry - pnl.rolldown - pnl.rates)
    assert pnl.explained == pytest.approx(pnl.total, abs=1e-6, rel=0)


def _with_future_mark(ctx, price):
    quote = usd_future(ctx, trade_date=ctx.business_date.isoformat(), settle_rub_per_unit=str(price), lot_volume="1000")
    market = market_with(ctx, lambda data: data.update(futures_prices=[quote]), "eod_final")
    market.business_date = ctx.business_date
    return replace(ctx, market=market)


def test_fx_future_carry_split(markets, core_horizons):
    prev, cur = markets
    prev = _with_future_mark(prev, 85.25)
    row = future(amount_ccy=-2000.0, x_quantity=-2)
    before = positions.plan(prev, future_inputs(prev, row), horizon=BD, second_order=False).direct
    h = core_horizons["P0#fut"]
    cur = _with_future_mark(cur, h.price_rolled)
    inp = future_inputs(cur, row)
    after = positions.plan(cur, inp, second_order=False).direct
    direct.attach(prev, cur, after, inp, before)
    pnl = after["P0"].pnl
    assert pnl.method == FX_FUTURE_METHOD and h.received_rub == 0.0
    _check_attribution(pnl, h)
    assert h.price_start == pytest.approx(85.25, rel=0, abs=1e-12)
    assert pnl.carry + pnl.rolldown == pytest.approx(-2000 * (h.price_rolled - h.price_start))
    assert abs(pnl.total) > 0 and pnl.other == pytest.approx(0.0, abs=1e-8)


def test_fx_future_expired_keeps_zero(markets):
    prev, cur = markets
    inp = future_inputs(cur, future(value_date=PREV))
    after = positions.plan(cur, inp, second_order=False).direct
    direct.attach(prev, cur, after, inp, {})
    pnl = after["P0"].pnl
    assert pnl.method == FX_FUTURE_METHOD
    assert pnl.total == pnl.carry == pnl.rolldown == pnl.explained == 0.0


def test_unsplit_derivative_publishes_null(markets, store_url):
    prev, cur = markets
    o, _ = _day(prev, cur, [FORWARD], horizon=False)
    pnl = o.pnl
    assert pnl.as_tdm()["carry"] is None and pnl.as_tdm()["rolldown"] is None
    assert "нет горизонта ядра на D" in pnl.other_reason["detail"]
    assert pnl.explained == pytest.approx(pnl.total, abs=1e-6, rel=0)
    rid = insert_run(store_url, cur, [("F1", "IRB", o)], prev.market, cut_type="eod_final")
    with store.connect(store_url) as con:
        con.row_factory = dict_row
        run = con.execute("SELECT * FROM run WHERE run_id = %s", (rid,)).fetchone()
        published = con.execute("SELECT pnl FROM run_position WHERE run_id = %s", (rid,)).fetchone()["pnl"]
        realized = summary.build(con.execute(summary.ROWS_SQL, (rid,)).fetchall())
        assert published["carry"] is None and published["rolldown"] is None
        assert run["totals"]["_total"]["pnl"]["carry"] is None and run["totals"]["_total"]["pnl"]["rolldown"] is None
        assert realized["pnl"]["carry"] is None and realized["netCarry"] is None
        mtd = pnl_mtd.by_position(pnl_mtd.totals(con, run, BD)["positions"])["F1"]
        assert mtd["mtdParts"]["carry"] is None and mtd["mtd"] == pytest.approx(pnl.total)

    with TestClient(create_app(store_url)) as client:
        for path in ("/api/v1/concepts/run", "/api/v1/compat/desk"):
            response = client.get(path, params={"run_id": rid})
            assert response.status_code == 200
            value = response.json()["positions"][0]["pnl"]
            assert value["carry"] is None and value["rolldown"] is None
        response = client.get(f"/api/v1/runs/{rid}/pnl")
        assert response.status_code == 200
        totals = response.json()["totals"]["_total"]
        assert totals["carry"] is None and totals["rolldown"] is None
