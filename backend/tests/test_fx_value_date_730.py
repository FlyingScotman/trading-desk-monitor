"""TDM#730 curve inputs, futures settlement dates and the short-end anchor, with synthetic prices."""

from __future__ import annotations

import math
from copy import deepcopy
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from rub_fixed_income import (
    CurveEntry,
    DiscountCurve,
    FxForward,
    FxForwardLeg,
    FxForwardRiskEngine,
    FxForwardRiskRequest,
    FxFuturesContract,
    FxFuturesRiskEngine,
    FxFuturesRiskRequest,
    FxSwapPointsQuote,
    InvalidTerms,
    MarketSnapshot,
    ShockedCurveCache,
)
from test_fx_futures_695 import future, inputs
from test_fx_input_pairs_729 import group
from test_market_slice import PATH, insert_run

from desk import store
from desk.api import create_app
from desk.curves import fx as fxcurves
from desk.curves import rates
from desk.marketdata.adapter import MarketView, StaticView
from desk.marketdata.bundle import SnapshotDir
from desk.orchestrator import prepare
from desk.pnl.direct import attach
from desk.publish.tdm_run import _zero_points
from desk.valuation import derivatives, positions

LTD = date(2026, 12, 17)
VALUE_DATE = date(2026, 12, 18)
SPOT = 80.0
RUB_RATE = 0.13995
FIX = Path(__file__).parent / "fixtures" / "mdhub_v1_4"


@pytest.fixture(scope="module")
def template():
    return prepare(SnapshotDir(FIX), "2026-10-15")


def result(secid, ltd, price, ccy="USD"):
    return {"secid": secid, "last_trade_date": ltd.isoformat(), "last_del_date": ltd.isoformat(),
            "settle_rub_per_unit": str(price), "last_rub_per_unit": str(price),
            "lot_volume": "1000", "base_ccy": ccy, "quote_ccy": "RUB", "is_fx": True}


def synchronous(day, rows, ccy="USD", settle=None):
    raw = group(ccy, [(r["secid"], date.fromisoformat(r["last_del_date"]),
                       str(float(r["settle_rub_per_unit"]) - 0.01), str(float(r["settle_rub_per_unit"]) + 0.01))
                      for r in rows], spot={"settle_date": settle, "bid": "79.99", "offer": "80.01"})
    raw["spot"]["quote_ts"] = f"{day}T15:59:00Z"
    raw["known_at"] = f"{day}T16:00:00Z"
    for node, row in zip(raw["nodes"], rows, strict=True):
        node["update_ts"] = f"{day}T15:58:40Z"
        node["last_trade_date"] = row["last_trade_date"]
    return raw


def run_on(template, day, *, results=(), groups=(), source="futures_prices", ccy="USD", calendars=("MOEX_FX",),
           settle_date=None, spot=SPOT, rub=None):
    snapshot = template.market.snapshot
    doc = deepcopy(snapshot.doc)
    data = doc["data"]
    data.update(fx_rates=[{"ccy": ccy, "kind": "moex_eod", "board": "CETS", "tenor": "TOM", "trade_date": str(day),
                           "close_rub_per_unit": str(spot),
                           "settle_date": settle_date, "settlement_calendars": calendars}], fx_swaps=[],
                futures_prices=[], futures_prices_intraday=[], fx_input_pairs=list(groups), curve_quote_sets=[])
    data[source] = [{**r, "trade_date": day.isoformat()} for r in results]
    cut = "intraday" if source == "futures_prices_intraday" else "eod_final"
    market = MarketView(replace(snapshot, business_date=day.isoformat(), cut_type=cut, doc=doc))
    if rub is None:
        cal, _ = rates.ois_calendar(template.static.snapshot, day)
        convention = rates.ois_curve_convention(rates.RUONIA_OIS_SPEC, cal)
        rub = DiscountCurve(day, ((day + timedelta(days=366), math.exp(-RUB_RATE * 366 / 365)),),
                            "ois-logdf-v1", convention=convention)
    core = MarketSnapshot("synthetic", day, datetime.combine(day, datetime.min.time(), UTC),
                          curves=(CurveEntry(rates.RUONIA_OIS_CURVE_ID, rates.RUONIA_OIS_SPEC, rub),))
    core, fx = fxcurves.with_fx(market, template.static, core, {ccy: (spot, "synthetic")})
    return replace(template, market=market, core_market=core, fx=fx, quote_curves=()), rub


def test_siz6_uses_tom_for_the_implied_rate(template, monkeypatch):
    # Isolate the date effect for a 15-day contract, which the production cutoff excludes.
    monkeypatch.setattr(fxcurves, "FX_FUTURE_MIN_DAYS", 15)
    day, s = date(2026, 12, 2), date(2026, 12, 3)
    rub = DiscountCurve(day, ((s, 0.9996), *((d, 0.9996 / (1 + RUB_RATE * (d - s).days / 365))
                                            for d in (LTD, VALUE_DATE))))
    outright = SPOT * (1 + RUB_RATE * 15 / 365) / (1 + 0.0154 * 15 / 365)
    ctx, _ = run_on(template, day, results=[result("SiZ6", LTD, outright)], rub=rub)
    node = ctx.fx.lineage["curves"]["USD FX"]["nodes"][-1]
    assert node["value_date"] == "2026-12-18"
    assert node["days_from_spot"] == 15
    assert node["implied_pct"] == pytest.approx(1.54, abs=1e-10)
    assert node["rub_fwd_pct"] == pytest.approx(13.995)
    on_ltd = (SPOT / outright * rub.discount_factor(s) / rub.discount_factor(LTD) - 1) * 365 / 14 * 100
    assert on_ltd == pytest.approx(0.65, abs=0.01)


@pytest.mark.parametrize(("calendars", "expected"), [
    (("MOEX_FX", "US_FED"), date(2027, 6, 21)), (("MOEX_FX",), date(2027, 6, 18)),
])
def test_sim7_uses_the_run_spot_calendar(template, calendars, expected):
    ltd = date(2027, 6, 17)
    static = template.static.snapshot
    doc = deepcopy(static.doc)
    us = next(c for c in doc["data"]["calendars"] if c["calendar"] == "US_FED")
    us["holidays"] = sorted(set(us["holidays"]) | {"2027-06-18"})
    template = replace(template, static=StaticView(replace(static, doc=doc)))
    ctx, _ = run_on(template, date(2026, 12, 2), results=[result("SiM7", ltd, 83)], calendars=calendars)
    cal = ctx.fx.calendars["USD"]
    assert fxcurves.future_value_date(ltd, cal) == expected
    assert next(e.calendar for e in ctx.core_market.calendars if e.calendar_id == "FX:USD") is cal
    assert ctx.fx.curves["USD FX"].curve.nodes[-1][0] == expected


def test_position_uses_tom_for_pricing_and_report_expiry_for_lifecycle(template):
    rows = [result("SiZ6", LTD, 80.25), result("SiH7", date(2027, 3, 18), 82.4)]
    row = future(value_date=LTD)
    ctx, _ = run_on(template, date(2026, 12, 16), results=rows)
    terms = positions._future_terms(ctx, row, LTD, row["amount_ccy"])
    assert terms.expiry == ctx.fx.spots["USD"].value_date == LTD
    assert terms.value_date == VALUE_DATE
    instrument = derivatives._future(ctx, terms, "position", {"USD": "USD FX"})
    assert instrument.contract.delivery_date == VALUE_DATE
    prior = positions.plan(ctx, inputs(ctx, row), second_order=False).direct["P0"]
    assert prior.core_not_valued is None
    assert prior.valuation.extra["futures"]["value_date"] == VALUE_DATE.isoformat()
    assert prior.valuation.pv_rub == 0.0

    expiry, _ = run_on(template, LTD, results=rows)
    assert expiry.fx.spots["USD"].value_date == VALUE_DATE
    with pytest.raises(derivatives.NotValued, match="расчёт фьючерса") as err:
        derivatives._future(expiry, terms, "position", {"USD": "USD FX"})
    assert err.value.reason == "future_spot_value_date"
    settled = positions.plan(expiry, inputs(expiry, row), second_order=False).direct["P0"]
    assert settled.valuation.pv_rub == 0.0 and not settled.valuation.fx_delta


def test_missing_ltd_leaves_the_matched_mark_for_variation_margin(template):
    far = result("SiH7", date(2027, 3, 18), 82.4)
    before, _ = run_on(template, date(2026, 12, 14), results=[result("SiZ6", LTD, 80.25), far])
    missing = {**result("SiZ6", LTD, 81.0), "last_trade_date": None}
    after, _ = run_on(template, date(2026, 12, 15), results=[missing, far])
    row = future(value_date=LTD)
    previous = positions.plan(before, inputs(before, row), second_order=False).direct
    current_inputs = inputs(after, row)
    current = positions.plan(after, current_inputs, second_order=False).direct
    out = current["P0"]
    assert out.core_not_valued[0] == "future_value_date"
    assert out.valuation.extra["futures"]["futures_price_rub_per_unit"] == 81.0
    attach(before, after, current, current_inputs, previous)
    assert out.pnl.total == 2_000 * (81.0 - 80.25)


@pytest.mark.parametrize("source", ["futures_prices", "futures_prices_intraday", "fx_input_pairs"])
def test_cutoff_and_missing_ltd_in_every_source(template, source):
    day, s = date(2026, 11, 10), date(2026, 11, 11)
    rows = [result("DEMO29", date(2026, 12, 9), 81), result("DEMO30", date(2026, 12, 10), 82),
            {**result("DEMONODATE", date(2027, 3, 18), 83), "last_trade_date": None}]
    grouped = source == "fx_input_pairs"
    ctx, _ = run_on(template, day, results=[] if grouped else rows, groups=[synchronous(day, rows)] if grouped else [],
                    source="futures_prices" if grouped else source)
    info = ctx.fx.lineage["curves"]["USD FX"]
    assert ctx.fx.spots["USD"].value_date == s
    assert info["points_source"] == source
    dropped = info["fx_input_group"]["nodes_dropped"] if grouped else info["dropped"]
    assert dropped == {"DEMO29": "value date 2026-12-10 is 29d from spot (< 30d)", "DEMONODATE": "no last_trade_date"}
    assert [(n["secid"], n["days_from_spot"]) for n in info["nodes"][1:]] == [("DEMO30", 30)]


@pytest.mark.parametrize("source", ["futures_prices", "fx_input_pairs"])
def test_friday_anchor_uses_first_forward_and_preserves_pv(template, source):
    friday, s = date(2026, 11, 6), date(2026, 11, 9)
    first, forward = date(2026, 12, 18), 0.065
    tau = (first - s).days / 365
    quote = result("SiZ6", LTD, SPOT * math.exp((RUB_RATE - forward) * tau))
    grouped = source == "fx_input_pairs"
    ctx, rub = run_on(template, friday, results=[] if grouped else [quote],
                      groups=[synchronous(friday, [quote])] if grouped else [])
    spot = ctx.fx.spots["USD"]
    assert spot.value_date == s
    req = ctx.fx_risk_market.curve("USD FX").curve
    old_anchor = FxSwapPointsQuote("anchor:TOD/TOM", friday, s, SPOT * (1 - rub.discount_factor(s)))
    assert req.quotes[0] != old_anchor
    old = replace(req, quotes=(old_anchor, *req.quotes[1:])).build(rub, SPOT, s)
    new = req.build(rub, SPOT, s)
    new_1m = _zero_points(new, None)[0]["rate"]
    assert new_1m == pytest.approx(math.expm1(forward) * 100, abs=0.00005)
    assert new_1m - _zero_points(old, None)[0]["rate"] == pytest.approx(0.69, abs=0.002)
    trade = FxForward("DEMO-FWD", "USD", 1, FxForwardLeg(first, 1_000, 84))
    new_pv, old_pv = [FxForwardRiskEngine(FxForwardRiskRequest(trade, SPOT, s, rub, c, 0.0),
                                         ShockedCurveCache()).base_pv_rub for c in (new, old)]
    assert math.isclose(new_pv, old_pv, rel_tol=1e-12)
    contract = FxFuturesContract("SiZ6", "USD", 1_000, 1, first)
    new_price, old_price = [
        FxFuturesRiskEngine(FxFuturesRiskRequest(contract, SPOT, s, rub, c, basis_bp=0.0),
                            ShockedCurveCache()).base_price for c in (new, old)
    ]
    assert math.isclose(new_price, old_price, rel_tol=1e-12)


def test_invalid_anchor_outright_gets_a_core_error(template):
    ctx, rub = run_on(template, date(2026, 11, 6))
    with pytest.raises(InvalidTerms, match="invalid forward"):
        fxcurves._short_end_anchor(ctx.fx.spots["USD"], rub, ctx.business_date, {VALUE_DATE: 0.0})


def test_settlement_date_mismatch_rejects_the_cny_group(template):
    day = date(2026, 11, 10)
    row = result("CRZ6", LTD, 12.8, "CNY")
    g = synchronous(day, [row], "CNY", settle="2026-11-12")
    ctx, _ = run_on(template, day, results=[row], groups=[g], ccy="CNY", settle_date="2026-11-11", spot=12.5)
    info = ctx.fx.lineage["curves"]["CNY FX"]
    assert info["fx_input_group"] == {"status": "not_used", "reason":
                                      "group spot settlement date 2026-11-12 differs from run spot date 2026-11-11"}
    assert info["spot"]["settle_source"] == "hub settle_date"
    assert info["points_source"] == "futures_prices"


def test_cny_exchange_swaps_keep_the_short_end(template):
    spot = template.fx.spots["CNY"]
    request = template.fx.implied_requests["CNY FX"].curve
    rub = template.core_market.curve(rates.RUONIA_OIS_CURVE_ID).curve
    # Both exchange swaps are within 30 days; their DFs equal the swap-only bootstrap.
    swaps = tuple(q for q in request.quotes if isinstance(q, FxSwapPointsQuote))
    assert len(swaps) == 2 and all((q.far_date - spot.value_date).days < 30 for q in swaps)
    swap_curve = replace(request, quotes=swaps).build(rub, spot.rub_per_unit, spot.value_date)
    actual = template.fx.curves["CNY FX"].curve
    assert actual.nodes[:len(swap_curve.nodes)] == swap_curve.nodes
    nodes = template.fx.lineage["curves"]["CNY FX"]["nodes"]
    assert [n["kind"] for n in nodes] == ["swap", "swap", "future"]
    for node, quote in zip(nodes[:2], swaps, strict=True):
        assert node["mid"] is None and node["points"] == quote.points
    assert nodes[0]["implied_pct"] is None and nodes[1]["implied_pct"] is not None
    assert nodes[1]["outright"] == spot.rub_per_unit + swaps[1].points


def test_foreign_quote_lineage_records_percent_and_maturity(template):
    for cid in ("CNY XCCY", "CNY RUSFAR"):
        info = template.fx.lineage["curves"][cid]
        used = [q for q in info["quotes"] if q["tenor"] in info["tenors_used"]]
        assert used and all(q["end_date"] for q in used)
        end = date.fromisoformat(max(q["end_date"] for q in used))
        if cid == "CNY XCCY":
            # The quote ends on the last accrual date. The bootstrap node is the coupon payment a day later.
            swap = template.fx.quote_entries[cid].curve.convention.swap
            end = swap.calendar.add_business_days(end, swap.payment_lag_business_days)
        assert end.isoformat() == info["last_node"]
    day = date(2026, 11, 10)
    for dataset, (_, _, spec) in fxcurves.PROXY_SPECS.items():
        market = SimpleNamespace(curve_quote_sets=[{
            "dataset": dataset, "quote_set_id": 11, "snapshot_date": str(day), "source": "synthetic",
            "quotes": [{"tenor": "6M", "bid_pct": "4.25", "ask_pct": "4.5"}],
        }])
        _, _, info = fxcurves._proxy(market, dataset, spec, day)
        assert info["quote_set_id"] == 11
        assert info["quotes"] == [{"tenor": "6M", "bid": 4.25, "ask": 4.5, "mid": 4.375,
                                   "end_date": "2027-05-10"}]


def test_market_slice_returns_generated_inputs(template, store_url):
    day = date(2026, 11, 10)
    rows = [result("SiZ6", LTD, 81.5)]
    ctx, rub = run_on(template, day, groups=[synchronous(day, rows)])
    fx = ctx.fx
    info = fx.lineage["curves"]["USD FX"]
    spot, anchor, node = info["spot"], *info["nodes"]
    assert spot == {"rate": SPOT, "source": "synthetic", "value_date": "2026-11-11",
                    "calendar": fx.calendars["USD"].version, "settle_source": "TOM"}
    assert isinstance(fx.lineage["spots"]["USD"], str)
    assert anchor["kind"] == "anchor" and anchor["rule"].startswith("flat-backward from first node")
    assert node["label"] == "fx_input_pairs:SiZ6" and node["kind"] == "points"
    assert node["value_date"] == str(VALUE_DATE) and node["last_trade_date"] == str(LTD)
    assert node["points"] == pytest.approx(1.5)
    assert node["mid"] == pytest.approx(81.5) and node["spot_mid"] == 80
    assert node["bid"] == pytest.approx(81.49) and node["offer"] == pytest.approx(81.51)
    assert node["skew_s"] == 20 and node["update_ts"] == "2026-11-10T15:58:40+00:00"
    tau = 37 / 365
    rub_ratio = rub.discount_factor(fx.spots["USD"].value_date) / rub.discount_factor(VALUE_DATE)
    assert node["implied_pct"] == pytest.approx((SPOT / 81.5 * rub_ratio - 1) / tau * 100)
    assert node["rub_fwd_pct"] == pytest.approx((rub_ratio - 1) / tau * 100)
    assert node["df"] == fx.curves["USD FX"].curve.discount_factor(VALUE_DATE)
    with store.connect(store_url) as con:
        rid = insert_run(con, str(day), {"logic_version": "v46", "fx": fx.lineage, "rates": template.rates},
                         ["USD FX", "RUB RUONIA", "RUB KEY"])
    response = TestClient(create_app(store_url)).get(PATH, params={"run_id": rid})
    assert response.status_code == 200
    published = response.json()["inputs"]["asOf"]
    assert published["USD FX"] == {**info, "spotText": fx.lineage["spots"]["USD"]}
    for cid, key in (("RUB RUONIA", "ruonia_ois"), ("RUB KEY", "key_rate")):
        quotes = published[cid]["quotes"]
        assert quotes == template.rates[key]["quotes"]
        assert all(set(q) == {"tenor", "bid", "ask", "mid", "end_date"} for q in quotes)
        assert any(q["mid"] > 1 and q["end_date"] for q in quotes if q["mid"] is not None)
