"""Published market slices on a migrated Postgres store with synthetic run references."""

from datetime import date, datetime

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from rub_fixed_income import RISK_BUCKETS, RISK_PILLARS
from test_fx_input_pairs_729 import CNY_NODES, CNY_SWAPS, DATE, FIX, curves_of, group, intraday_cut, view

from desk import logic_version, store
from desk.api import create_app
from desk.api.app import db
from desk.curves.fx import points_source_family
from desk.marketdata.bundle import SnapshotDir
from desk.orchestrator import prepare

PATH = "/api/v1/history/market/slice"
PRESETS = ["1D", "1W", "1M", "3M", "YTD"]
CURVES = ("RUB OFZ", "RUB RUONIA", "RUB KEY", "USD FX", "USD UST", "EUR FX", "EUR AAA",
          "CNY RUSFAR", "CNY XCCY", "CNY FX")


def insert_run(con, on, lineage, curves, *, cut="eod_final", cut_ts=None):
    rid = con.execute(
        "INSERT INTO run(run_type,business_date,cut_type,cut_ts,market_snapshot_id,static_snapshot_id,"
        "private_inputs_hash,position_set_ids,positions_known_at,core_version,backend_version,lineage)"
        " VALUES (%s,%s,%s,%s,'demo','demo','demo','{}',now(),'test','test',%s) RETURNING run_id",
        ("EOD" if cut.startswith("eod_") else "INTRADAY", date.fromisoformat(on), cut, cut_ts, Jsonb(lineage)),
    ).fetchone()[0]
    points = [{"bucket": "20Y+", "rate": 7.25, "move_bp": 4.0}, {"bucket": "1M", "rate": 0.0}]
    refs = {
        "curves": [{"curve_id": cid, "ccy": cid.split()[0], "name": f"{cid} demo", "kind": "swap",
                    "points": points if cid != "RUB DURATION" else []} for cid in curves],
        "fx": [{"ccy": "USD", "rate": 80 + rid}],
        "indices": [{"name": "RUONIA", "value": 10 + rid}],
    }
    with con.cursor() as cur:
        cur.executemany("INSERT INTO run_reference(run_id, kind, data) VALUES (%s,%s,%s)",
                        [(rid, kind, Jsonb(data)) for kind, data in refs.items()])
    con.execute("UPDATE run SET status='complete', completed_at=clock_timestamp() WHERE run_id=%s", (rid,))
    return rid


@pytest.fixture
def history(store_url):
    legacy = {"points_source": "futures_prices", "swaps": ["anchor:TOD/TOM"], "futures": ["DEMO1"],
              "dropped": {"DEMO0": "no quote"}, "fx_input_group": {"status": "not_used", "reason": "demo"},
              "last_node": "2027-01-15", "anchor": "TOD/TOM", "extrapolation": "flat-forward",
              "negative_tail_forward": True, "tail_warning": "demo tail", "stale": "demo stale",
              "proxy": True, "source_curve": "demo curve", "status": "ok"}
    spot = {"rate": 80.0, "source": "demo", "value_date": "2026-12-03", "calendar": "DEMO"}
    node = {"label": "DEMO2", "bid": 81.0, "offer": 82.0, "mid": 81.5, "points": 1.5,
            "implied_pct": 5.0, "rub_fwd_pct": 10.0}
    quote = {"tenor": "1Y", "mid": 10.0, "bid": 9.9, "ask": 10.1, "end_date": "2027-12-02"}
    rates = {"quote_set_id": "demo-1", "source": "demo", "fetched_at": "2026-11-27T10:00:00Z",
             "tenors_used": ["1Y"], "last_node": "2027-11-27"}
    with store.connect(store_url) as con:
        old = insert_run(con, "2026-11-02", {"logic_version": "v44"}, ["RUB OFZ"])
        week = insert_run(con, "2026-11-25",
                          {"logic_version": "v45", "fx": {"curves": {
                              "USD FX": legacy, "EUR FX": {"status": "missing", "error": "no usable quotes"}}},
                           "rates": {"ruonia_ois": rates, "status": {"key_rate_swap": "error"},
                                     "key_rate_error": "missing demo fixing"}},
                          ["USD FX", "RUB RUONIA"])
        friday = insert_run(con, "2026-11-27",
                            {"logic_version": "v45", "market_business_date": "2026-11-27",
                             "fx": {"curves": {"USD FX": legacy, "CNY FX": {"status": "ok"}},
                                    "spots": {"USD": "80 demo, value 2026-11-30 (TOM) on DEMO"}},
                             "rates": {"ruonia_ois": rates}},
                            ["USD FX", "CNY FX", "RUB OFZ", "RUB RUONIA", "JPY OIS"])
        intraday = insert_run(con, "2026-11-27", {"logic_version": "v44"}, ["RUB OFZ"], cut="intraday",
                              cut_ts=datetime.fromisoformat("2026-11-27T11:30:00+00:00"))
        prior = insert_run(con, "2026-12-01",
                           {"logic_version": "v45", "market_close": {"date": "2026-11-30", "cut_type": "eod_final"}},
                           ["RUB OFZ"], cut="prev_close")
        latest = insert_run(con, "2026-12-02",
                            {"logic_version": "v46", "market_business_date": "2026-12-02",
                             "fx": {"curves": {"USD FX": {**legacy, "points_source": "fx_input_pairs",
                                                          "spot": spot, "nodes": [node]},
                                               **{cid: {"quotes": [quote], "proxy": cid in ("USD UST", "EUR AAA")}
                                                  for cid in ("USD UST", "EUR AAA", "CNY RUSFAR", "CNY XCCY")}},
                                    "spots": {"USD": "80 demo, value 2026-12-03 (TOM) on DEMO"}},
                             "rates": {"ruonia_ois": {**rates, "quotes": [quote]},
                                       "key_rate": {"quotes": [quote]}}},
                            [*CURVES, "RUB DURATION"])
    return {"old": old, "week": week, "friday": friday, "intraday": intraday, "prior": prior, "latest": latest,
            "legacy": legacy, "spot": spot, "node": node, "quote": quote}


@pytest.fixture
def client(store_url):
    return TestClient(create_app(store_url))


def test_weekend_comparison_curves_and_lineage(client, history):
    r = client.get(PATH, params={"vs": "2026-11-29"})
    assert r.status_code == 200
    data = r.json()
    assert data["runId"] == history["latest"] and data["asOf"] == "2026-12-02"
    assert data["pillars"] == list(RISK_PILLARS) and data["buckets"] == list(RISK_BUCKETS)
    assert data["periodOrder"] == [*PRESETS, "vs"] and data["cmpSlot"] == "vs"
    assert [row["runId"] for row in data["dates"]] == [history[k] for k in ("latest", "prior", "friday", "week", "old")]
    assert [row["logic"] for row in data["dates"]] == ["v46", "v45", "v45", "v45", "v44"]
    slots = data["slots"]
    assert slots["vs"] == {
        "requested": "2026-11-29", "date": "2026-11-27", "runId": history["friday"], "label": "27.11 · закрытие",
        "marketDate": "2026-11-27", "logic": "v45", "why": "нет прогона за 29.11.2026 — показан 27.11.2026",
    }
    assert slots["1D"]["marketDate"] == "2026-11-30"
    assert slots["1D"]["label"] == data["dates"][1]["label"] == "01.12 · закрытие 30.11"
    assert slots["YTD"]["date"] is None and slots["YTD"]["runId"] is None
    assert slots["YTD"]["why"] == "нет прогона на 31.12.2025 или раньше"
    curves = data["curves"]
    assert set(curves) == {*CURVES, "JPY OIS", "RUB DURATION"}
    assert curves["EUR FX"]["status"]["vs"] == "absent"
    assert curves["EUR FX"]["errors"]["1W"] == "no usable quotes"
    assert curves["RUB KEY"]["errors"]["1W"] == "missing demo fixing"
    assert curves["JPY OIS"]["status"]["asOf"] == "absent"
    assert curves["RUB DURATION"]["status"]["asOf"] == "absent"
    assert curves["RUB RUONIA"]["lastNode"]["1W"] == "2027-11-27"
    assert curves["USD UST"]["flags"]["asOf"] == ["proxy"]
    usd = curves["USD FX"]
    assert usd["measure"] == "zero_annual_from_bd"
    assert usd["pts"]["asOf"] == usd["pts"]["vs"] == [0.0, *([None] * 9), 7.25]
    assert usd["pts"]["YTD"] is None and usd["status"]["YTD"] == "no_run"
    assert usd["lastNode"]["vs"] == usd["lastNode"]["1W"] == "2027-01-15"
    assert set(usd["flags"]["vs"]) == set(usd["flags"]["1W"]) == {
        "stale", "proxy", "negative_tail_forward", "extrapolated_beyond_last_node", "points_source:futures_prices",
        "fx_input_group:not_used",
    }
    assert curves["CNY FX"]["status"]["vs"] == "ok"

    inputs = data["inputs"]
    assert set(inputs) == {"asOf", "cmp"}
    assert inputs["asOf"]["USD FX"]["spot"] == history["spot"]
    assert inputs["asOf"]["USD FX"]["spotText"] == "80 demo, value 2026-12-03 (TOM) on DEMO"
    assert inputs["asOf"]["USD FX"]["nodes"] == [history["node"]]
    assert inputs["cmp"]["USD FX"] == {
        **history["legacy"], "spot": None, "spotText": "80 demo, value 2026-11-30 (TOM) on DEMO",
    }
    assert inputs["cmp"]["CNY FX"]["spot"] is None and "spotText" not in inputs["cmp"]["CNY FX"]
    assert inputs["cmp"]["RUB RUONIA"]["quote_set_id"] == "demo-1"
    assert inputs["cmp"]["RUB RUONIA"]["tenors_used"] == ["1Y"]
    assert inputs["cmp"]["EUR FX"] is None
    for cid in ("RUB RUONIA", "RUB KEY", "CNY XCCY", "CNY RUSFAR", "USD UST", "EUR AAA"):
        assert inputs["asOf"][cid]["quotes"] == [history["quote"]]
    for slot, run in (("asOf", "latest"), ("cmp", "friday")):
        rid = history[run]
        assert data["slice"][slot] == {"fx": [{"ccy": "USD", "rate": 80 + rid}],
                                       "indices": [{"name": "RUONIA", "value": 10 + rid}]}
    assert slots["vs"]["why"] in data["notes"]
    assert any("v45" in n and "v46" in n for n in data["notes"])
    assert any("futures_prices → fx_input_pairs" in n for n in data["notes"])
    assert any("без подробных котировок" in n for n in data["notes"])
    assert client.get(PATH, params={"vs": "2026-11-29"}, headers={"If-None-Match": r.headers["etag"]}).status_code == 304


def test_default_presets_legacy_runs_and_no_comparison(client, history):
    default = client.get(PATH).json()
    assert default["cmpSlot"] == "1D" and default["periodOrder"] == PRESETS
    assert default["slots"]["1D"]["runId"] == history["prior"]
    assert default["inputs"]["cmp"] is None
    assert any("входы кривых не сохранены" in n for n in default["notes"])

    week = client.get(PATH, params={"vs": "1W"}).json()
    assert week["cmpSlot"] == "1W" and week["periodOrder"] == PRESETS
    assert week["slots"]["1W"]["runId"] == history["week"]
    assert week["inputs"]["cmp"]["USD FX"]["points_source"] == "futures_prices"

    old = client.get(PATH, params={"as_of": "2026-11-02", "vs": "2026-01-01"}).json()
    assert old["runId"] == history["old"] and [entry["runId"] for entry in old["dates"]] == [history["old"]]
    assert old["inputs"] == {"asOf": None, "cmp": None}
    assert "прогон 2026-11-02: входы кривых не сохранены" in old["notes"]
    assert old["slice"]["cmp"] == {"fx": [], "indices": []}
    assert old["curves"]["RUB OFZ"]["status"]["vs"] == "no_run"


def test_as_of_and_explicit_complete_run_use_the_same_resolver_rules(client, history):
    current = client.get(PATH, params={"as_of": "2026-11-27"}).json()
    assert current["runId"] == history["friday"]
    explicit = client.get(PATH, params={"run_id": history["intraday"], "as_of": "2026-11-25"}).json()
    assert explicit["runId"] == history["intraday"]
    assert explicit["slots"]["asOf"]["label"] == "27.11 14:30 МСК · внутри дня"
    assert explicit["dates"][0]["runId"] == history["friday"]
    morning = client.get(PATH, params={"run_id": history["prior"]}).json()
    assert morning["slots"]["1D"]["requested"] == "2026-11-29"  # the previous close was on 30.11
    assert morning["slots"]["1D"]["runId"] == history["friday"]
    assert client.get(PATH, params={"as_of": "2026-11-29"}).status_code == 404
    missing = client.get(PATH, params={"run_id": 999})
    assert missing.status_code == 404 and missing.json()["details"]["reason"] == "run_not_found"


def test_market_slice_has_three_queries(store_url, client, history):
    queries = []

    class CountCursor(psycopg.Cursor):
        def execute(self, query, params=None, **kwargs):
            queries.append((query, params))
            return super().execute(query, params, **kwargs)

    def counted_db():
        with psycopg.connect(store_url, row_factory=dict_row, cursor_factory=CountCursor, autocommit=True) as con:
            yield con

    client.app.dependency_overrides[db] = counted_db
    for params in ({}, {"vs": "2026-11-29"}, {"run_id": history["intraday"], "vs": "2026-01-01"}):
        queries.clear()
        r = client.get(PATH, params=params)
        assert r.status_code == 200
        catalogue, metadata, references = queries
        assert "business_date <=" in catalogue[0]
        assert metadata[0].count("CASE WHEN with_inputs THEN") == 2
        input_ids, selected_ids = metadata[1]
        data = r.json()
        assert set(input_ids) == {data["runId"], data["slots"][data["cmpSlot"]]["runId"]} - {None}
        assert len(selected_ids) == len(set(selected_ids)) <= 7
        assert "FROM run_reference" in references[0] and references[1] == (selected_ids,)


def test_market_history_routes_are_hidden(client):
    paths = client.get("/openapi.json").json()["paths"]
    assert PATH not in paths and PATH.removesuffix("/slice") not in paths


@pytest.mark.parametrize(("logic", "source", "logic_changed", "source_changed"), [
    ("0.2.38+v45+core0.47.0+build7", "futures_prices_intraday", False, False),
    ("0.2.38+v46+core0.47.0+build7", "futures_prices_intraday", True, False),
    ("0.2.38+v45+core0.47.0+build7", "fx_input_pairs", False, True),
])
def test_comparison_notes_use_calculation_version_and_source_family(
    store_url, client, logic, source, logic_changed, source_changed,
):
    with store.connect(store_url) as con:
        for day, version, points_source in (
            ("2026-11-30", "0.2.37+v45+core0.47.0", "futures_prices"),
            ("2026-12-01", logic, source),
        ):
            insert_run(con, day, {"logic_version": version, "fx": {"curves": {
                "USD FX": {"points_source": points_source},
            }}}, ["USD FX"])
    r = client.get(PATH)
    assert r.status_code == 200
    notes = r.json()["notes"]
    assert any("разные версии расчёта" in note for note in notes) == logic_changed
    assert any("смена points_source" in note for note in notes) == source_changed


def test_cny_eod_and_intraday_with_synchronous_points_have_the_same_source(store_url, client):
    ctx = prepare(SnapshotDir(FIX), DATE)
    rows = [group("CNY", nodes=CNY_NODES[1:])]
    _, _, eod = curves_of(ctx, view(ctx, rows, "eod_final"))
    _, _, intraday = curves_of(ctx, view(ctx, rows, "intraday", mutate=intraday_cut))
    cid = "CNY FX"
    with store.connect(store_url) as con:
        eod_id = insert_run(con, DATE, {"logic_version": logic_version(), "fx": {"curves": {cid: eod[cid]}}}, [cid])
        intraday_id = insert_run(
            con, DATE, {"logic_version": logic_version(), "fx": {"curves": {cid: intraday[cid]}}}, [cid],
            cut="intraday", cut_ts=datetime.fromisoformat(f"{DATE}T16:00:00+00:00"),
        )

    r = client.get(PATH, params={"run_id": intraday_id, "vs": DATE})
    assert r.status_code == 200
    data = r.json()
    assert data["slots"]["asOf"]["runId"] == intraday_id and data["slots"]["vs"]["runId"] == eod_id
    current, previous = (data["inputs"][slot][cid] for slot in ("asOf", "cmp"))
    assert current["swaps"][0] == "anchor:TOD/TOM" and previous["swaps"][:2] == CNY_SWAPS
    assert {points_source_family(info["points_source"]) for info in (current, previous)} == {"fx_input_pairs"}
    assert data["notes"] == []


def test_comparison_date_cannot_be_after_selected_run(client, history):
    # This date has a run, but it is newer than the explicitly selected one.
    r = client.get(PATH, params={"run_id": history["prior"], "vs": "2026-12-02"})
    assert r.status_code == 422 and "позже даты прогона 2026-12-01" in r.json()["message"]
    same = client.get(PATH, params={"run_id": history["prior"], "vs": "2026-12-01"})
    assert same.status_code == 200 and same.json()["slots"]["vs"]["runId"] == history["prior"]


@pytest.mark.parametrize("vs", ["", "2W", "2026-02-29", "20261129", "2026-W48-7"])
def test_invalid_vs(client, vs):
    r = client.get(PATH, params={"vs": vs})
    assert r.status_code == 422 and "YYYY-MM-DD" in r.text
