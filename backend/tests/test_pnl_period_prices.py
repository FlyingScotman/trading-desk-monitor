"""C19 boundary marks and C11 valuation prices, all on synthetic stored runs."""
from __future__ import annotations

from datetime import date

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from test_pnl_period import DAYS, get, seed_period

from desk import store
from desk.api import concepts, create_app
from desk.publish import summary

FROM, TO = DAYS[1], DAYS[3]
BOOK = "DEMO-PRICES"


def _price_rows(con, rid, day):
    if day not in DAYS[:4]:
        return
    i = DAYS.index(day)
    held = {
        "HELD": (98.4 + i * 0.25, 10 if i < 2 else 15, "BOND", "reported_value", "reported"),
        "STALE": (97.2, 10, "BOND", "stale_price", "legal_close"),
        "MODEL": (100.0 + i, 10, "BOND", "model_price", "model"),
        "DERIVATIVE": (77.0, 10, "FX", "exact", None),
    }
    if i >= 2:
        held["BOUGHT"] = (98.9 + i * 0.25, 4, "BOND", "exact", "legal_close")
    if i < 3:
        held["SOLD"] = (99.15, 0 if i == 2 else 4, "BOND", "exact", "legal_close")
        held["MATURED"] = (100.0, 3, "BOND", "exact", "legal_close")
    if i >= 1:
        held["FIRST-DAY"] = (98.9, 2, "BOND", "exact", "legal_close")
    for pid, (price, quantity, instr, quality, basis) in held.items():
        assumptions = ["last price 2026-09-28, 2 days old (legal_close)"]
        fact = {"name": f"Synthetic {pid}", "instr_type": instr, "price": price, "ytm": 10 - i * 0.25,
                "asset_class": "fx" if instr == "FX" else "corporate", "ccy": "RUB",
                "extra": {"price_basis": basis, "quality": quality, "assumptions": assumptions}}
        side = "buy" if pid == "BOUGHT" else "sell" if pid == "SOLD" else None
        pnl = None if pid == "HELD" else {"extra": {"method": "desk-flash-simple-v1"}}
        if pid == "MATURED":
            fact["maturity"] = DAYS[2]
        if pid == "FIRST-DAY" and i == 1:
            pnl["extra"]["start_quantity"] = 0
        if i == 2 and side:
            pnl["extra"].update(start_quantity=0 if side == "buy" else 4, trades=[
                {"side": side, "quantity": 1, "price_pct": 98.0},
                {"side": side, "quantity": 3, "price_pct": 99.0},
                {"side": side, "quantity": 1, "price_pct": None},
            ])
        con.execute(
            "INSERT INTO run_position(run_id,position_id,ord,book_id,secid,quantity,quality,pv_rub,dv01_rub,fact,pnl)"
            " VALUES (%s,%s,100,%s,%s,%s,%s,1000,10,%s,%s)",
            (rid, pid, BOOK, f"SYN-{pid}", quantity, quality, Jsonb(fact), Jsonb(pnl) if pnl else None),
        )


@pytest.fixture
def prices_client(store_url):
    seed_period(store_url, more=_price_rows)
    return TestClient(create_app(store_url))


def _window(client, path="period", **kw):
    return get(client, path, **{"from": FROM, "to": TO, "books": BOOK, **kw})


def _mark(price, day, origin, price_date=None, **kw):
    return {"price": price, "date": day, "origin": origin, "priceDate": price_date, **kw}


def test_period_and_position_share_boundary_prices(prices_client):
    expected = {
        "HELD": (_mark(98.4, DAYS[0], "report"), _mark(99.15, TO, "report")),
        "BOUGHT": (_mark(98.75, DAYS[2], "trade", bought=True), _mark(99.65, TO, "close")),
        "FIRST-DAY": (_mark(None, FROM, None, entered=True), _mark(98.9, TO, "close")),
        "SOLD": (_mark(99.15, DAYS[0], "close"), _mark(99.15, DAYS[2], "close", sold=True, soldPrice=98.75)),
        "MATURED": (_mark(100.0, DAYS[0], "close"), _mark(100.0, DAYS[2], "close", closed=True)),
        "STALE": (_mark(97.2, DAYS[0], "stale", "2026-09-28"), _mark(97.2, TO, "stale", "2026-09-28")),
        "MODEL": (_mark(100.0, DAYS[0], "model"), _mark(103.0, TO, "model")),
        "DERIVATIVE": (None, None),
    }
    positions = _window(prices_client)["positions"]
    assert {p["positionId"] for p in positions} == set(expected)
    for p in positions:
        pid = p["positionId"]
        assert (p["priceStart"], p["priceEnd"]) == expected[pid]
        detail = _window(prices_client, "position", position_book=BOOK, position_id=pid)
        assert (detail["priceStart"], detail["priceEnd"]) == expected[pid]
    sale = _window(prices_client, to=DAYS[2], q="SOLD")["positions"][0]
    assert sale["priceEnd"]["sold"] is True  # a zero-quantity sell-out on the final run


def test_maturity_closes_the_position_without_a_sale(prices_client):
    p = _window(prices_client, q="MATURED")["positions"][0]
    detail = _window(prices_client, "position", position_book=BOOK, position_id="MATURED")
    assert p["closed"] is True and p["lastDate"] == DAYS[2]
    assert any(event.startswith("погашение") for event in detail["days"][-1]["events"])
    assert detail["priceEnd"] == p["priceEnd"] == _mark(100.0, DAYS[2], "close", closed=True)


def test_position_inputs_before_period_and_after_quantity_change(prices_client):
    def days(pid):
        return _window(prices_client, "position", position_book=BOOK, position_id=pid)["days"]

    first, changed, _ = days("HELD")
    assert first["prevDate"] == DAYS[0]
    assert first["inputs"]["source"] == "previous_row"
    assert first["inputs"]["cleanPrev"] == 98.4
    assert first["inputs"]["prevPriceOrigin"] == "report"
    assert first["inputs"]["ytmPrev"] == 10.0 and first["inputs"]["dv01Prev"] == 10.0
    assert first["priceChg"] == pytest.approx(0.25)
    assert changed["inputs"]["quantityPrev"] == 10 and changed["inputs"]["quantity"] == 15
    assert changed["inputs"]["cleanPrev"] == pytest.approx(98.65)
    assert changed["inputs"]["ytmPrev"] == 9.75 and changed["inputs"]["dv01Prev"] is None
    assert changed["inputs"]["dv01"] == 10 and changed["priceChg"] == pytest.approx(0.25)
    assert "количество изменилось" in changed["events"]

    stale = days("STALE")[0]
    assert stale["priceChg"] == 0
    assert {k: stale["inputs"][k] for k in ("priceOrigin", "priceDate", "prevPriceOrigin", "prevPriceDate")} == {
        "priceOrigin": "stale", "priceDate": "2026-09-28",
        "prevPriceOrigin": "stale", "prevPriceDate": "2026-09-28",
    }
    model = days("MODEL")[0]
    assert model["inputs"]["priceOrigin"] == model["inputs"]["prevPriceOrigin"] == "model"
    assert model["inputs"]["priceDate"] is None
    assert days("DERIVATIVE")[0]["priceChg"] is None


@pytest.fixture
def sql_calls(monkeypatch):
    calls = []

    def watch(cursor_type):
        execute = cursor_type.execute

        def tracked(self, query, *args, **kwargs):
            calls.append(query)
            return execute(self, query, *args, **kwargs)

        monkeypatch.setattr(cursor_type, "execute", tracked)

    watch(psycopg.Cursor)
    watch(psycopg.ServerCursor)
    return calls


def test_period_query_count_is_constant(prices_client, sql_calls):
    small = _window(prices_client, q="HELD", to=FROM)
    small_calls = list(sql_calls)
    sql_calls.clear()
    large = _window(prices_client)
    assert len(small["positions"]) == small["summary"]["rows"] == 1
    assert len(large["positions"]) == 8 and large["summary"]["rows"] > 10
    assert len(sql_calls) == len(small_calls)
    assert sum("LEFT JOIN run_position p ON p.run_id = r.run_id" in q for q in sql_calls) == 1
    assert sum('ORDER BY d.date, d.book, d."positionId"' in q for q in sql_calls) == 1


def test_c11_uses_stored_summary_prices_without_another_query(store_url, sql_calls):
    ids = seed_period(store_url, more=_price_rows)
    # Different from fact.price, and no market closes for this synthetic bond.
    by_day = {DAYS[0]: 96.125, DAYS[1]: None, DAYS[2]: 97.25, DAYS[3]: 98.75}
    with store.connect(store_url) as con:
        for rid, mark in zip(ids, by_day.values()):
            row = [10.0, 1.0, None, None, 1000.0, None, mark, None, {}]
            con.execute("INSERT INTO run_summary(run_id,version,data) VALUES (%s,%s,%s)",
                        (rid, summary.VERSION, Jsonb({"pos": {"HELD": row}})))
        con.execute("INSERT INTO md_hub_bond(trade_date,secid,board,clean_pct,fetch_id)"
                    " VALUES ('2026-10-04','SYN-HELD','SYNTHETIC',101.25,1)")
        con.row_factory = dict_row
        run = con.execute("SELECT * FROM run WHERE run_id = %s", (ids[3],)).fetchone()
        sql_calls.clear()
        body = concepts.positions_history(con, run, ["HELD"], date.fromisoformat(DAYS[0]))
    assert len(sql_calls) == 7  # position, dates, summaries, run/holding points, quotes, curves
    assert sum("FROM run_summary" in q for q in sql_calls) == 1
    assert body["dates"] == [*DAYS[:3], "2026-10-04", DAYS[3]]
    assert body["runAt"][3] is None
    assert body["series"]["HELD"]["valuationPrice"] == [96.125, None, 97.25, None, 98.75]
    assert body["series"]["HELD"]["price"][:-1] == [None, None, None, 101.25]
