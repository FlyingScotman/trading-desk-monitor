"""CNY RUSFAR and FX-implied bond curves, with synthetic positions and FX quotes."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import replace
from datetime import date
from decimal import Decimal
from itertools import pairwise

import pytest
from rub_fixed_income import DiscountCurve, FxImpliedCurveRequest
from test_batch1_fx_pnl import NEXT, _put, _roll
from test_fx_core_035 import DATE, FIX, UST, requests, terms
from test_fx_input_pairs_729 import group

from desk.api import provenance
from desk.curves.rates import RUONIA_OIS_CURVE_ID
from desk.marketdata.adapter import BondQuote, BondTerms, Coupon, Redemption
from desk.marketdata.bundle import SnapshotDir
from desk.orchestrator import attach_pnl, foreign_bond_curves, prepare, value
from desk.pnl.flash import METHOD_FX, FlashPnl
from desk.publish import tdm_run
from desk.scenario import exact
from desk.valuation import derivatives

CURVES = {"CNY": "CNY RUSFAR", "USD": "USD FX", "EUR": "EUR FX"}
FACE = Decimal(100)


def _bond(ctx, ccy, clean):
    sid = f"TEST-{ccy}"
    dates = [date(y, 9, 15) for y in range(2026, 2030)]
    coupons = tuple(Coupon(i, start, end, None, Decimal(6), Decimal(6), "known", FACE)
                    for i, (start, end) in enumerate(pairwise(dates), 1))
    ctx.static.bonds[sid] = BondTerms(
        secid=sid, isin=None, name=sid, short_name=sid, bond_class="corporate", status="active", issuer_id=None,
        currency=ccy, face_unit=ccy, face_value=FACE, coupon_type="fixed", coupon_frequency=1, maturity_date=dates[-1],
        is_perpetual=False, is_structured=False, is_face_indexed=False, is_fx_face=True, is_amortizing=False,
        calendar="MOEX_STOCK", primary_board="TEST", settle_lag_days=0, labels=(), coupons=coupons,
        redemptions=(Redemption(dates[-1], "maturity", FACE),), offers=(), floater_formula=None,
        day_count="ACT/365F",
    )
    ctx.market.quotes[sid, "TEST"] = BondQuote(sid, "TEST", ctx.business_date, FACE, None, {"legal_close": Decimal(clean)},
                                              1, {}, currency_id=ccy)


def _market(*, fx_implied=True, rusfar=True, negative_rusfar=False):
    sd = SnapshotDir(FIX)
    doc = deepcopy(sd.market(DATE, "eod_final").doc)
    data = doc["data"]
    data["fx_rates"] = [
        {"kind": "moex_indicative_19", "ccy": ccy, "trade_date": DATE, "rate_rub_per_unit": spot}
        for ccy, spot in (("CNY", "12.5"), ("USD", "84"), ("EUR", "96"), ("CHF", "102"))
    ]
    data["futures_prices"] = [
        {"secid": f"TEST-{ccy}-{i}", "is_fx": True, "base_ccy": ccy, "quote_ccy": "RUB", "trade_date": DATE,
         "last_del_date": delivery, "settle_rub_per_unit": price}
        for ccy, prices in (("USD", ("86", "90")), ("EUR", ("98", "101")))
        for i, (delivery, price) in enumerate(zip(("2026-12-17", "2027-03-18"), prices, strict=True))
        if fx_implied
    ]
    data["fx_swaps"] = [
        {"secid": "TEST-CHF-SWAP", "base_ccy": "CHF", "quote_ccy": "RUB", "trade_date": DATE,
         "near_leg": "TOM", "far_leg": "1W", "near_settle_date": "2026-10-16", "far_settle_date": "2026-10-23",
         "close_rub_per_unit": "0.20"}
    ]
    template = next(s for s in data["curve_quote_sets"] if s["dataset"] == "cny_rusfar_ois")
    data["curve_quote_sets"] = [s for s in data["curve_quote_sets"] if s is not template or rusfar]
    if negative_rusfar:
        template["quotes"] = [
            {"tenor": tenor, "mid_pct": mid, "position": i}
            for i, (tenor, mid) in enumerate((("1W", "4.00"), ("1M", "-4.00")))
        ]
    for n, (dataset, source) in enumerate((("usd_ust_par", "us_treasury"), ("eur_aaa_par", "ecb")), 1):
        data["curve_quote_sets"].append({**template, "dataset": dataset, "source": source, "quote_set_id": 800_000 + n,
                                         "labels": ["mid_only"], "quotes": [
                                             {"tenor": t, "mid_pct": str(r), "position": i}
                                             for i, (t, r) in enumerate(UST)]})
    return sd, doc


def _prepare(tmp_path, sd, doc, on=DATE):
    (tmp_path / f"{doc['static_snapshot_id']}.json.gz").write_bytes(
        (sd.root / f"{doc['static_snapshot_id']}.json.gz").read_bytes())
    return prepare(SnapshotDir(tmp_path), on, market_snapshot_id=_put(tmp_path, doc))


@pytest.fixture
def days(tmp_path):
    sd, prev_doc = _market()
    cur_doc = _roll(prev_doc, DATE, NEXT)
    prev_doc["data"]["fx_input_pairs"] = [group()]
    return _prepare(tmp_path, sd, prev_doc), _prepare(tmp_path, sd, cur_doc, NEXT)


def test_eod_to_intraday_futures_does_not_change_the_source_family(tmp_path):
    sd, prev_doc = _market()
    cur_doc = _roll(prev_doc, DATE, NEXT)
    cur_doc["cut_type"] = "intraday"
    data = cur_doc["data"]
    data["futures_prices_intraday"] = [
        {**row, "last_rub_per_unit": row["settle_rub_per_unit"]} for row in data["futures_prices"]
    ]
    data["futures_prices"] = []
    prev, cur = _prepare(tmp_path, sd, prev_doc), _prepare(tmp_path, sd, cur_doc, NEXT)
    cid = CURVES["USD"]
    assert prev.fx.lineage["curves"][cid]["points_source"] == "futures_prices"
    assert cur.fx.lineage["curves"][cid]["points_source"] == "futures_prices_intraday"
    _bond(prev, "USD", "99")
    _bond(cur, "USD", "98.8")
    req = [("TEST-USD", 10.0)]
    old, new = value(prev, req), value(cur, req)
    attach_pnl(prev, old, cur, new)
    pnl = new[0].pnl
    assert isinstance(pnl, FlashPnl) and pnl.rates != 0
    assert "curve_source_changed" not in pnl.extra()


@pytest.mark.parametrize("quote_risk", [False, True])
def test_built_fx_curves_match_the_derivative_requests_and_keep_the_job_id(days, quote_risk):
    _, ctx = days
    ctx = replace(ctx, quote_curve_risk=quote_risk)
    rub = ctx.core_market.curve(RUONIA_OIS_CURVE_ID).curve
    for ccy in ("USD", "EUR"):
        cid = CURVES[ccy]
        built = ctx.core_market.curve(cid).curve
        request = ctx.fx_risk_market.curve(cid).curve
        assert isinstance(built, DiscountCurve) and isinstance(request, FxImpliedCurveRequest)
        spot = ctx.fx.spots[ccy]
        rebuilt = request.build(rub, spot.rub_per_unit, spot.value_date)
        assert [d for d, _ in built.nodes] == [d for d, _ in rebuilt.nodes]
        assert [df for _, df in built.nodes] == pytest.approx([df for _, df in rebuilt.nodes], abs=1e-12, rel=0)

    legacy = replace(ctx, fx=replace(ctx.fx, implied_requests={}), core_market=replace(
        ctx.core_market, curves=tuple(ctx.fx.implied_requests.get(e.curve_id, e) for e in ctx.core_market.curves)))
    assert ctx.fx_risk_market == legacy.fx_risk_market
    book = requests([terms(f"TEST-{ccy}", ccy, "RUB", "buy", 100, 9_000, "2027-02-01") for ccy in ("USD", "EUR")])
    actual, expected = (derivatives.value(c, book, options=c.fx_options)[1] for c in (ctx, legacy))
    assert len(actual.fx_forwards) == 2
    assert actual.job_id == expected.job_id


@pytest.mark.parametrize("ccy,cid", CURVES.items())
def test_default_bond_curve_risk_exact_flash_and_published_moves(days, ccy, cid):
    prev, cur = days
    assert not prev.proxy_curves and not cur.proxy_curves
    _bond(prev, ccy, "99")
    _bond(cur, ccy, "98.8")
    req = [(f"TEST-{ccy}", 10.0)]
    old, new = (value(ctx, req, second_order=True) for ctx in days)
    (out,) = new
    assert out.valuation is not None and out.core_result is not None, out.detail
    assert out.valuation.discount_curve_id == cid and set(out.valuation.risk()) == {cid}
    assert out.valuation.dv01_rub < 0
    assert any(f.startswith(f"IR|{cid}|") for f in out.core_result.positions[0].factor_risk.first_order_by_factor())

    attach_pnl(prev, old, cur, new)
    pnl = out.pnl
    assert isinstance(pnl, FlashPnl), out.no_pnl
    assert pnl.extra()["method"] == METHOD_FX and pnl.ccy == ccy and pnl.fx_rates is not None
    assert pnl.yield_move is None
    assert all((pnl.carry, pnl.rolldown, pnl.rates, pnl.spread, pnl.fx_gross))
    assert pnl.other == pytest.approx(0, abs=0.01)
    assert pnl.carry + pnl.rolldown + pnl.rates + pnl.spread + pnl.fx_gross == pytest.approx(pnl.total, abs=0.01)
    ref = {c["curve_id"]: c for c in tdm_run.curves_reference(cur, prev.market, [], [])}
    assert any(p["move_bp"] for p in ref[cid]["points"])
    row = tdm_run.position_row(cur, "TEST", out.secid, out, "TEST")
    if ccy == "USD":
        assert row["extra"]["pnl"]["curve_source_changed"] == {
            "curve": cid, "from": "fx_input_pairs", "to": "futures_prices"}
    else:
        assert "curve_source_changed" not in row["extra"]["pnl"]


@pytest.mark.parametrize("fallback_curve", ["CNY XCCY", None])
def test_cny_bond_uses_yield_when_rusfar_is_missing_on_one_date(tmp_path, fallback_curve):
    sd, prev_doc = _market()
    cur_doc = _roll(prev_doc, DATE, NEXT)
    removed = {"cny_rusfar_ois"}
    if fallback_curve is None:
        removed.add("cny_ruonia_xccy")
    data = cur_doc["data"]
    data["curve_quote_sets"] = [s for s in data["curve_quote_sets"] if s["dataset"] not in removed]
    prev, cur = _prepare(tmp_path, sd, prev_doc), _prepare(tmp_path, sd, cur_doc, NEXT)
    _bond(prev, "CNY", "99")
    _bond(cur, "CNY", "98.8")
    req = [("TEST-CNY", 10.0)]
    old, new = value(prev, req), value(cur, req)
    assert old[0].valuation.discount_curve_id == "CNY RUSFAR"
    assert new[0].valuation.discount_curve_id == fallback_curve

    attach_pnl(prev, old, cur, new)
    pnl = new[0].pnl
    assert isinstance(pnl, FlashPnl), new[0].no_pnl
    assert pnl.extra()["method"] == "desk-flash-yield-v2" and pnl.yield_move
    assert pnl.rates == pnl.spread == 0
    assert pnl.carry + pnl.yield_move + pnl.fx_gross == pytest.approx(pnl.total, abs=0.01)


@pytest.mark.parametrize("ccy,cid", [("CNY", "CNY XCCY"), ("USD", "USD UST"), ("EUR", "EUR AAA")])
def test_missing_primary_uses_and_discloses_the_next_curve(tmp_path, ccy, cid):
    sd, doc = _market(fx_implied=False, rusfar=False)
    ctx = _prepare(tmp_path, sd, doc)
    _bond(ctx, ccy, "99")
    req = [(f"TEST-{ccy}", 10.0)]
    if ccy != "CNY":
        (off,) = value(ctx, req)
        assert off.reason == "no_foreign_curve"
        ctx = replace(ctx, proxy_curves=True)
    original = CURVES[ccy]
    assert foreign_bond_curves(ctx)[ccy] == (cid,)
    (out,) = value(ctx, req)
    val = out.valuation
    assert val is not None and val.discount_curve_id == cid and set(val.risk()) == {cid}
    assert val.extra["curve_fallback_from"] == original
    assert any(original in note and cid in note for note in val.assumptions)
    row = tdm_run.position_row(ctx, "TEST", out.secid, out, "TEST")
    used = {item["id"]: item for item in provenance._used({}, row, {})}
    assert used[cid]["state"] == "replaced" and used[original]["state"] == "missing"


def test_tail_warning_uses_the_last_forward_on_both_curves(tmp_path):
    sd, doc = _market(negative_rusfar=True)
    ctx = _prepare(tmp_path, sd, doc)
    for cid in ("USD FX", "CNY RUSFAR"):
        curve = ctx.fx.curves[cid].curve
        info = ctx.fx.lineage["curves"][cid]
        assert curve.nodes[-1][1] > curve.nodes[-2][1]
        assert info["negative_tail_forward"] is True and "Flat-forward" in info["tail_warning"]
        assert "отрицательный форвард" in provenance._curve_state(ctx.lineage(), cid)[1]


def test_short_chf_curve_is_available_to_fx_but_not_bonds(days):
    ctx, _ = days
    assert ctx.fx.lineage["curves"]["CHF FX"]["points_source"] == "fx_swaps"
    assert "CHF" not in foreign_bond_curves(ctx)
    _bond(ctx, "CHF", "99")
    (out,) = value(ctx, [("TEST-CHF", 10.0)])
    assert out.core_result is None and out.reason == "not_rub"
    assert out.valuation is not None and set(out.valuation.risk()) == {"CHF"}


def test_primary_curves_still_win_with_proxies_enabled(days):
    prev, _ = days
    fallback = {"CNY": "CNY XCCY", "USD": "USD UST", "EUR": "EUR AAA"}
    ctx = replace(prev, proxy_curves=True)
    assert foreign_bond_curves(ctx) == {ccy: (cid, fallback[ccy]) for ccy, cid in CURVES.items()}
    for ccy in CURVES:
        _bond(ctx, ccy, "99")
    rows = value(ctx, [(f"TEST-{ccy}", 10.0) for ccy in CURVES])
    assert [o.valuation.discount_curve_id for o in rows] == list(CURVES.values())


@pytest.mark.parametrize("ccy,cid", [("CNY", "CNY XCCY"), ("USD", "USD UST")])
def test_exact_scenario_uses_the_runs_published_discount_curve(days, ccy, cid):
    ctx, _ = days
    _bond(ctx, ccy, "99")
    sid = f"TEST-{ccy}"
    (out,) = value(ctx, [(sid, 10.0)], foreign={ccy: (cid,)})
    val = out.valuation
    assert val is not None and val.discount_curve_id == cid
    fact = tdm_run.position_row(ctx, "TEST", sid, out, "TEST")
    row = {"position_id": sid, "secid": sid, "book_id": "TEST", "quantity": 10.0,
           "fact": fact, "quality": val.quality, "pv_rub": val.pv_rub}
    run = {"run_id": 1, "business_date": ctx.business_date, "lineage": ctx.lineage()}
    result = exact.reprice_run(ctx.snapshots, run, [row], {}, {"curves": {cid: 1}},
                               ctx_cache={1: ctx})
    (pos,) = result["positions"]
    assert pos["code"] is None and pos["exact"] == pytest.approx(val.dv01_rub, rel=0.005)
