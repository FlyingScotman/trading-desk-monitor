"""Saved OCP bridge identities, evidence and HTTP contract (synthetic data)."""

from __future__ import annotations

import math
from datetime import UTC, date, datetime, timedelta

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from desk import store
from desk.api import create_app
from desk.api.ocp_bridge import DERIVED_ABSENT, ITEMS_ABSENT, Day, SavedLine, bridge, chain
from desk.publish.ocp_run import empty_block

D0 = date(2026, 10, 12)
D1 = date(2026, 10, 13)
D2 = date(2026, 10, 15)
D3 = date(2026, 10, 16)
PATH = "/api/v1/history/ocp/bridge"
KEY = '["E1","B1","USD"]'
ISIN = "XS0000000001"


def saved(base, *, parts=None, items=None, book="B1", source="report", base_kind="without_derivatives",
          amount=None, absent=None, **kw):
    if amount is None:
        amount = math.fsum((parts or {}).values())
    row = {"entity": "E1", "book_id": book, "books": [book] if book else ["B1", "B2"],
           "ccy": "USD", "source": source, "amount": amount,
           **({"base_date": base.isoformat(), "base_kind": base_kind, "parts": parts} if base else {}), **kw}
    return SavedLine(row, items or {}, absent)


def day(on, rid, line, bases=None, key=KEY):
    return Day({"date": on, "runId": rid}, {key: line} if line else {}, bases or {})


def previous_and_next(a, b, positions=None, trades=None, bases=None):
    out = chain([day(D1, 1, a), day(D2, 2, b, bases)], positions or {}, trades or {})
    assert out is not None
    line = out["lines"][0]
    assert line["sumsMatch"] and out["steps"][0]["lines"][0]["sumsMatch"]
    assert math.fsum(line["factors"].values()) == line["delta"]
    return line, out["steps"][0]["lines"][0]


@pytest.mark.parametrize("base1,base2,mode,hint", [
    (D0, D1, "rebased", None),
    (D0, D0, "same_base", "base_older"),
    (D0 - timedelta(days=1), D0, "rebased", "base_older"),
    (D0, D2 - timedelta(days=1), "rebased", "intermediate_day_missing"),
    (D1, D0, "base_back", "base_older"),
])
def test_saved_totals_for_all_bases(base1, base2, mode, hint):
    a = saved(base1, parts={"base": 250, "trades": 17, "derivatives": -9, "bonds": 6, "outside": -3},
              absent=ITEMS_ABSENT, excluded=[{"kind": "fx_forward", "added": -9}])
    b = saved(base2, parts={"base": 220, "trades": -8, "derivatives": -3, "bonds": 11, "outside": 4},
              absent=ITEMS_ABSENT, excluded=[{"kind": "fx_forward", "added": -3}])
    line, step = previous_and_next(a, b)
    assert step["mode"] == mode
    assert line["factors"]["trades"] == (-25 if mode == "same_base" else -8)
    d, = line["drift"]
    assert d["hints"] == ([hint] if hint else [])
    assert d["estimate"] == {"base": 250, "balances": 0, "trades": 17, "bonds": 6}
    assert d["rest"] == d["shift"] == (220 - 250 if mode == "same_base" else 220 - 250 - 17 - 6)
    assert line["derivativesByKind"]["fx_forward"]["reval_derivatives"] == 6
    assert line["items"] == {}
    assert line["itemsAbsent"] == [ITEMS_ABSENT]


def trade(tid, amount, on, *, pid=None, asset="fx", leg="fx", note=""):
    return {"kind": "trade", "trade_id": tid, "position_id": pid, "amount": amount, "book_id": "B1", "asset": asset,
            "leg": leg, "trade_date": on.isoformat(), "value_date": (on + timedelta(days=7)).isoformat(), "note": note}


def derivative(pid, amount, maturity=D3, kind="fx_forward", **kw):
    return {"kind": "position", "position_id": pid, "book_id": "B1", "amount": amount, "derivative": kind,
            "component": "fx_legs", "basis": "spot_equivalent", "last_flow": maturity.isoformat(), **kw}


def test_yesterdays_trade_is_in_the_estimate_on_rebase_and_subtracted_on_same_base():
    a = saved(D0, parts={"base": 100, "trades": 40}, items={"trades": [trade("FX1", 40, D1)]})
    b = saved(D1, parts={"base": 143, "trades": 16}, items={"trades": [trade("FX2", 16, D2)]})
    line, _ = previous_and_next(a, b)
    assert line["delta"] == 19
    assert line["factors"] == {"trades_fx": 16, "base_drift_rest": 3}
    assert [x["trade_id"] for x in line["items"]["trades_fx"]] == ["FX2"]
    b.row["base_date"] = D0.isoformat()
    line, _ = previous_and_next(a, b)
    assert line["factors"]["trades_fx"] == -24


def test_source_method_and_scope_rows():
    a = saved(D0, parts={"base": 50, "derivatives": 6})
    for b in (saved(D1, parts={"base": 85}, base_kind="with_derivatives"),
              saved(None, amount=85, source="derived"), saved(None, amount=85, reported=85)):
        line, step = previous_and_next(a, b)
        assert line["factors"] == {"source_switch": 29}
        assert step["mode"] == "source_switch"
    legacy_a = saved(None, amount=100, reported=80, outside={"options": 20}, absent=ITEMS_ABSENT)
    legacy_b = saved(None, amount=110, reported=85, outside={"options": 25}, absent=ITEMS_ABSENT)
    assert previous_and_next(legacy_a, legacy_b)[0]["factors"] == {"base_drift_rest": 5, "reval_outside": 5}
    absent = saved(D0, parts={"base": 0, "balances": 9}, base_kind="book_absent")
    b = saved(D1, parts={"base": 0, "balances": 11}, base_kind="book_absent")
    assert previous_and_next(absent, b)[0]["factors"] == {"base_drift_rest": 2}
    part = saved(D0, parts={"base": 234}, book=None)
    line, step = previous_and_next(None, part)
    assert line["book"] is None and line["books"] == ["B1", "B2"] and line["delta"] == 234
    assert step["mode"] == "added"
    line, step = previous_and_next(absent, None)
    assert line["delta"] == -9 and step["mode"] == "removed"


def test_rebased_derivative_transitions_and_trade_closure():
    a = saved(D0, parts={"base": 100, "trades": 20, "derivatives": 45},
              items={"trades": [trade("FWD1", 20, D1, pid="FWD", note="срочная сделка")],
                     "derivatives": [derivative("MAT", 15, D1), derivative("CLOSE", 13),
                                     derivative("IN-BASE", 12, note="сделка после базы"), derivative("KEEP", 5)]})
    b = saved(D1, parts={"base": 127, "derivatives": 37}, items={
        "derivatives": [derivative("FWD", 24), derivative("KEEP", 7), derivative("NEW", 6, kind="ndf")]})
    facts = {(2, pid): {"name": pid} for pid in ("FWD", "KEEP", "IN-BASE", "NEW")}
    closing = {"trade_id": "CLOSE-1", "asset_class": "otc", "book_id": "B1", "position_id": "CLOSE",
               "trade_date": D2.isoformat(), "amount_ccy": "13"}
    line, _ = previous_and_next(a, b, facts, {2: {("B1", "CLOSE"): [closing]}})
    assert line["factors"] == {
        "transitions": 0, "reval_derivatives": 6, "trades_closed_derivatives": -13, "trades_new_derivatives": 6}
    d, = line["drift"]
    assert d["shift"] == d["expected"] == 7 and d["rest"] == 0
    pairs = {(x["position_id"], x["part"]): x["amount"] for x in line["items"]["transitions"]}
    assert pairs == {("MAT", "derivatives"): -15, ("MAT", "base"): 15, ("FWD", "derivatives"): 20,
                     ("FWD", "base"): -20, ("IN-BASE", "derivatives"): -12, ("IN-BASE", "base"): 12}
    assert line["items"]["trades_closed_derivatives"][0]["trades"][0]["trade_id"] == "CLOSE-1"
    assert line["derivativesByKind"]["ndf"]["trades_new_derivatives"] == 6


def test_forward_moving_into_pv_on_same_base_does_not_leave_a_negative_trade():
    a = saved(D0, parts={"base": 100, "trades": 20}, items={
        "trades": [trade("FWD1", 20, D1, pid="FWD", note="срочная сделка")]})
    b = saved(D0, parts={"base": 100, "derivatives": 24}, items={"derivatives": [derivative("FWD", 24)]})
    line, _ = previous_and_next(a, b)
    assert line["factors"] == {"transitions": 0, "reval_derivatives": 4}
    assert {x["part"]: x["amount"] for x in line["items"]["transitions"]} == {"derivatives": 20, "trades": -20}


def bond_fact(q, mv, price):
    return {"quantity": q, "ccy": "USD", "instr_type": "BOND", "mv": mv, "price": price, "secid": "DEMO-BOND",
            "name": "Demo bond"}


def test_bond_revaluation_uses_dirty_mv_for_effects_and_shows_clean_prices_of_actual_base_run():
    a = saved(D0, parts={"base": 100, "bonds": 51})
    b = saved(D1, parts={"base": 150, "bonds": 256, "trades": -205}, items={
        "bonds": [{"kind": "position", "position_id": "POS1", "book_id": "B1", "paid": 6,
                   "mv_base": 1010, "mv_now": 1260, "amount": 256}],
        "trades": [trade("BOND1", -205, D2, pid="POS1", asset="bond", leg="cash")]}, set_id=20)
    facts = {(1, "POS1"): bond_fact(11, 1105, 96.0), (12, "POS1"): bond_fact(10, 1010, 98.0),
             (2, "POS1"): bond_fact(12, 1260, 101.5)}
    line, _ = previous_and_next(a, b, facts, bases={D1.isoformat(): {"run_id": 12, "trades_missing_dates": [D2]}})
    assert line["factors"] == {"reval_bonds_price": 40, "trades_bonds": 5, "reval_bonds_paid": 6, "base_drift_rest": -1}
    i, = line["items"]["reval_bonds_price"]
    assert [i[k] for k in ("q1", "q2", "price1", "price2", "mv1", "mv2", "paid", "priceEffect", "quantityEffect")] == [
        10, 12, 98.0, 101.5, 1010, 1260, 6, 40, 210]
    assert i["baseRunRevised"] and i["priceRunId1"] == 12
    assert line["drift"][0]["hints"] == ["trades_not_loaded", "base_run_revised"]


def insert_run(con, on, lines, *, positions=(), derived=(), state="computed", bases=None,
               known_at=datetime(2026, 10, 20, tzinfo=UTC)):
    rid = con.execute(
        "INSERT INTO run(run_type,business_date,prev_date,cut_type,market_snapshot_id,static_snapshot_id,"
        "private_inputs_hash,position_set_ids,positions_known_at,core_version,backend_version,lineage)"
        " VALUES ('EOD',%s,%s,'eod_final','demo','demo','demo','{}',%s,'test','test','{}') RETURNING run_id",
        (on, on - timedelta(days=1), known_at)).fetchone()[0]
    by_book = [{"components": [], "outside": {}, "reported": None, "valid_date": None, **x.row} for x in lines]
    ocp = empty_block(state, "Synthetic OCP", on, published={"basis": "report_base_plus_day", "by_book": by_book},
                      inputs={"base_days": bases or {}, "cash_units": 0, "liabilities": 0, "trade_terms": 0},
                      lines=list(derived))
    con.execute("INSERT INTO run_reference VALUES (%s, 'ocp', %s), (%s, 'fx', %s)",
                (rid, Jsonb(ocp), rid, Jsonb([{"ccy": "USD", "rate": 81.0, "rate_cbr": 80.0}])))
    with con.cursor() as cur:
        cur.executemany("INSERT INTO run_ocp_item(run_id,line_no,part,seq,amount,item) VALUES (%s,%s,%s,%s,%s,%s)",
                        [(rid, j, part, i, x["amount"], Jsonb(x)) for j, line in enumerate(lines)
                         for part, items in line.items.items() for i, x in enumerate(items)])
        cur.executemany("INSERT INTO run_position(run_id,position_id,ord,book_id,secid,quantity,fact)"
                        " VALUES (%s,%s,%s,%s,%s,%s,%s)",
                        [(rid, pid, i, "B1", item.get("secid", "DEMO"), item.get("quantity", 1), Jsonb(item))
                         for i, (pid, item) in enumerate(positions)])
    con.execute("UPDATE run SET status='complete', completed_at=clock_timestamp() WHERE run_id=%s", (rid,))
    return rid


def derived_line(amount):
    return {"position_id": "OLD-FWD", "book_id": "B2", "entity": "E1", "ccy": "USD", "component": "fx_legs",
            "basis": "spot_equivalent", "key": "OLD-FWD", "amount": amount, "note": ""}


def test_incomplete_derived_breakdown_fails_check_even_when_residuals_cancel(store_url):
    with store.connect(store_url) as con:
        for on, published, covered in ((D1, 20, 20), (D2, 35, 23), (D3, 30, 30)):
            rid = insert_run(con, on, [saved(None, amount=published, book="B2", source="derived")],
                             derived=[derived_line(covered)])
    client = TestClient(create_app(store_url))
    one = client.get(PATH, params={"from": D1, "to": D2, "run_id": rid}).json()
    line, = one["lines"]
    assert one["check"]["sumsMatch"] is False
    assert line["sumsMatch"] is False and line["factors"]["unattributed"] == 12
    assert line["itemsAbsent"] == [DERIVED_ABSENT]
    assert line["unattributedReason"] == "derived_items_absent"
    assert one["steps"][0]["lines"][0]["sumsMatch"] is False

    both = client.get(PATH, params={"from": D1, "to": D3, "run_id": rid}).json()
    line, = both["lines"]
    assert line["factors"]["unattributed"] == 0
    assert line["sumsMatch"] is both["check"]["sumsMatch"] is False
    assert line["unattributedReason"] == "derived_items_absent"
    assert [s["lines"][0]["factors"]["unattributed"] for s in both["steps"]] == [12, -12]
    assert all(not s["lines"][0]["sumsMatch"] for s in both["steps"])


def test_inconsistent_report_is_a_mismatch(store_url):
    with store.connect(store_url) as con:
        insert_run(con, D1, [saved(D0, parts={"base": 100})])
        run = insert_run(con, D2, [saved(D1, parts={"base": 110}, amount=112)])
    data = TestClient(create_app(store_url)).get(PATH, params={"run_id": run}).json()
    line, = data["lines"]
    assert line["factors"] == {"base_drift_rest": 10, "unattributed": 2}
    assert line["sumsMatch"] is data["check"]["sumsMatch"] is False
    assert data["steps"][0]["lines"][0]["sumsMatch"] is False
    assert line.get("unattributedReason") is None


def test_weekend_start_uses_latest_published_day_within_limit(store_url):
    saturday = D3 + timedelta(days=1)
    monday = D3 + timedelta(days=3)
    with store.connect(store_url) as con:
        insert_run(con, D3, [saved(D2, parts={"base": 100})])
        insert_run(con, saturday, [], state="failed")
        run = insert_run(con, monday, [saved(D3, parts={"base": 110})])
    client = TestClient(create_app(store_url))
    result = client.get(PATH, params={"from": saturday, "run_id": run})
    assert result.status_code == 200, result.text
    data = result.json()
    assert (data["from"], data["to"]) == (str(D3), str(monday))
    assert [d["date"] for d in data["days"]] == [str(D3), str(monday)]
    full = client.get(PATH + "/items", params={"from": saturday, "to": monday, "run_id": run,
                                              "line": KEY, "factor": "base_drift_rest"})
    assert full.status_code == 200 and full.json()["from"] == str(D3)

    earliest = monday - timedelta(days=91)
    with store.connect(store_url) as con:
        insert_run(con, earliest - timedelta(days=1), [saved(D0, parts={"base": 50})])
    assert client.get(PATH, params={"from": earliest, "run_id": run}).status_code == 404


def test_http_chain_full_items_and_legacy_derived_detail(store_url):
    fact = {"instr_type": "FX", "isin": ISIN, "name": "Synthetic position"}
    with store.connect(store_url) as con:
        old = saved(D0, parts={"base": 100, "trades": 40}, contributions={"trades": {"items": [trade("TOP", 40, D1)]}})
        a = insert_run(con, D1, [old, saved(None, amount=20, book="B2", source="derived")],
                       derived=[derived_line(20)], positions=[("OLD-FWD", fact)])
        insert_run(con, D1 + timedelta(days=1), [], state="failed")
        trades = [trade(f"FX{i}", i, D2, pid=f"POS{i}") for i in range(1, 54)]
        b = insert_run(con, D2, [saved(D1, parts={"base": 140, "trades": 1431},
                                     items={"trades": trades}), saved(None, amount=23, book="B2", source="derived")],
                       derived=[derived_line(23)], positions=[("OLD-FWD", fact)])
        c = insert_run(con, D3, [saved(D2, parts={"base": 1571, "trades": 1},
                                     items={"trades": [trade("LATEST", 1, D3)]}),
                                 saved(None, amount=30, book="B2", source="derived")],
                       derived=[derived_line(30)], positions=[("OLD-FWD", fact)])
    client = TestClient(create_app(store_url))
    prev = client.get(PATH)
    assert prev.status_code == 200, prev.text
    assert prev.headers["cache-control"] == "no-store"
    assert prev.json()["from"] == str(D2) and prev.json()["anchorRunId"] == c
    period = {"from": str(D1), "to": str(D3), "run_id": c}
    result = client.get(PATH, params=period)
    assert result.status_code == 200, result.text
    data = result.json()
    assert [d["runId"] for d in data["days"]] == [a, b, c]
    assert data["days"][0]["fx"]["USD"]["cbr"] == 80
    assert data["check"] == {"lines": 2, "sumsMatch": True, "itemsFrom": str(D2)}
    lines = {x["book"]: x for x in data["lines"]}
    x = lines["B1"]
    assert x["delta"] == 1432 and x["factors"] == {"trades_fx": 1432}
    assert x["delta"] == sum(next(r["delta"] for r in s["lines"] if r["key"] == x["key"]) for s in data["steps"])
    assert x["itemsAbsent"] == [ITEMS_ABSENT]
    assert len(x["items"]["trades_fx"]) == 50 and x["rest"]["trades_fx"] == {"count": 4, "amount": 7}
    full = client.get(PATH + "/items", params=period | {"line": x["key"], "factor": "trades_fx"})
    assert full.status_code == 200 and full.headers["cache-control"] == "no-store"
    assert len(full.json()["items"]) == 54 and sum(i["amount"] for i in full.json()["items"]) == 1432
    assert all(i["trade_id"] != "TOP" for i in full.json()["items"])
    y = lines["B2"]
    assert y["itemsAbsent"] == [] and y["factors"] == {"reval_derivatives": 10}
    assert {(i["position_id"], i["pv1"], i["pv2"]) for i in y["items"]["reval_derivatives"]} == {
        ("OLD-FWD", 20, 23), ("OLD-FWD", 23, 30)}
    full_positions = client.get(PATH + "/items", params=period | {"line": y["key"], "factor": "reval_derivatives"})
    assert full_positions.status_code == 200
    assert {(i["isin"], i["name"]) for i in full_positions.json()["items"]} == {(ISIN, "Synthetic position")}
    origin = client.get(f"/api/v1/runs/{c}/ocp").json()["origins"][0]["items"][0]
    assert (origin["isin"], origin["name"]) == (ISIN, "Synthetic position")
    assert not any(p.startswith(PATH) for p in client.get("/openapi.json").json()["paths"])
    for params in ({"from": D3}, {"from": D1, "to": D0}, {"to": D3 + timedelta(days=1)},
                   {"from": D3 - timedelta(days=92)}, {"from": "invalid"}):
        assert client.get(PATH, params=params).status_code == 422
    for params in ({"run_id": 999_999}, {"run_id": 0}, {"from": D0}, {"to": D1 + timedelta(days=1)}):
        assert client.get(PATH, params=params).status_code == 404
    assert client.get(PATH + "/items", params=period | {"line": "unknown", "factor": "trades_fx"}).status_code == 404
    assert client.get(PATH + "/items", params={"from": D1, "to": D3, "line": KEY}).status_code == 422


def test_sql_count_is_independent_of_lines_positions_and_days(store_url):
    queries = []

    class CountCursor(psycopg.Cursor):
        def execute(self, query, *args, **kwargs):
            queries.append(query)
            return super().execute(query, *args, **kwargs)

    def inputs(n):
        positions = [(f"P{i}", bond_fact(1, 100 + i, 101)) for i in range(n)]
        rows = [saved(D0, parts={"bonds": 1}, items={"bonds": [
            {"kind": "position", "position_id": p, "book_id": f"B{i}", "amount": 1}]}, book=f"B{i}")
                for i, (p, _) in enumerate(positions)]
        return rows, positions

    with store.connect(store_url) as con:
        first = inputs(1)
        many = inputs(70)
        for on, (rows, pos) in zip((D1, D2, D3), (first, first, many), strict=True):
            insert_run(con, on, rows, positions=pos)
    with psycopg.connect(store_url, row_factory=dict_row, cursor_factory=CountCursor) as con:
        anchor = con.execute("SELECT * FROM run ORDER BY business_date DESC LIMIT 1").fetchone()
        for end in (D2, D3):
            queries.clear()
            out = bridge(con, anchor, D1, end)
            assert out["check"]["sumsMatch"]
            assert sum("FROM run_position" in q for q in queries) == 1
            assert sum("FROM run_ocp_item" in q for q in queries) == 1
            assert len(queries) <= 8
            if end == D2:
                baseline = len(queries)
            else:
                assert len(queries) == baseline


def test_closed_derivative_uses_the_trade_version_known_to_each_run(store_url):
    a = saved(D0, parts={"base": 100, "derivatives": 15}, items={"derivatives": [derivative("CLOSE", 15)]})
    b = saved(D1, parts={"base": 100}, items={"base": [{"kind": "report", "amount": 100}]})
    with store.connect(store_url) as con:
        con.execute("INSERT INTO inbox_file(sha256,path,name,size_bytes,mtime)"
                    " VALUES ('demo-input','demo.csv','demo.csv',1,now())")
        for version, status, completeness in ((1, "live", "full_snapshot"), (2, "cancelled", "increment")):
            sid = con.execute(
                "INSERT INTO dataset_set(dataset,scope,scope_key,valid_date,revision,source,report_date,file_mtime,"
                " inbox_file_sha256,source_name,adapter_fingerprint,unit_hash,row_count,recorded_at,completeness)"
                " VALUES ('trades','{}','{}',%s,%s,'demo',%s,now(),'demo-input','demo.csv','demo','demo',1,%s,%s)"
                " RETURNING set_id",
                (D2, version, D2, datetime(2026, 10, 15, 11 + version, tzinfo=UTC), completeness)).fetchone()[0]
            row = {"trade_id": "DEMO-CLOSE", "trade_version": version, "trade_date": D2.isoformat(),
                   "settle_date": D3.isoformat(), "position_id": "CLOSE", "book_id": "B1", "asset_class": "otc",
                   "ccy": "USD", "status": status, "amount_ccy": "15"}
            con.execute("INSERT INTO dataset_row(set_id,row_no,row_key,data) VALUES (%s,1,'DEMO-CLOSE',%s)",
                        (sid, Jsonb(row)))
        insert_run(con, D1, [a], positions=[("CLOSE", {"name": "Demo forward"})])
        first = insert_run(con, D2, [b], known_at=datetime(2026, 10, 15, 12, 30, tzinfo=UTC))
        revised = insert_run(con, D2, [b], known_at=datetime(2026, 10, 15, 14, tzinfo=UTC))
    client = TestClient(create_app(store_url))
    result = client.get(PATH, params={"run_id": first}).json()["lines"][0]
    assert result["factors"] == {"trades_closed_derivatives": -15}
    item, = result["items"]["trades_closed_derivatives"]
    assert item["trades"][0]["trade_id"] == "DEMO-CLOSE" and item["status"] == "closed"
    result = client.get(PATH, params={"run_id": revised}).json()["lines"][0]
    assert result["factors"] == {"reval_derivatives": -15}
    item, = result["items"]["reval_derivatives"]
    assert "trades" not in item and item["status"] == "removed"
