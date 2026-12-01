from datetime import date

import pytest

from desk.pnl.new_trades import price_provenance

ON = date(2026, 11, 30)


@pytest.mark.parametrize(("basis", "quality", "origin"), [
    ("legal_close", "exact", "close"),
    ("close", "market_value", "close"),
    ("waprice", "exact", "waprice"),
    ("last", "exact", "intraday"),
    ("model", "model_price", "model"),
    ("par", "par_proxy", "par"),
    ("reported", "reported_value", "report"),
    (None, "model_price", "model"),
    (None, "par_proxy", "par"),
    (None, "reported_value", "report"),
    ("unknown", "exact", None),
])
def test_price_sources(basis, quality, origin):
    fact = {"price": 98.4, "extra": {"price_basis": basis, "quality": quality}}
    assert price_provenance(fact, ON) == (origin, None)


@pytest.mark.parametrize(("assumptions", "quoted"), [
    (["another note", "last price 2026-11-25, 5 days old (waprice)"], "2026-11-25"),
    (["last price 2026-11-30, 0 days old (close)"], None),
    (["date unknown"], None),
    (None, None),
])
def test_stale_price_overrides_basis(assumptions, quoted):
    fact = {"price": 99.15, "extra": {"price_basis": "close", "quality": "stale_price", "assumptions": assumptions}}
    assert price_provenance(fact, ON) == ("stale", quoted)


def test_price_source_is_optional_on_old_facts_and_absent_without_price():
    assert price_provenance({"price": 100.0}, ON) == (None, None)
    assert price_provenance({"price": None, "extra": {"quality": "reported_value"}}, ON) == (None, None)
    assert price_provenance({"price": 0.0, "extra": {"price_basis": "close"}}, ON) == ("close", None)
