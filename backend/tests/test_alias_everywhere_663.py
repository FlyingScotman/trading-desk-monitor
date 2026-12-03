"""A security alias is applied when displaying names; run and history rows retain their source names."""
from __future__ import annotations

from fastapi.testclient import TestClient
from test_alias import ISIN, LOCAL, local, put  # noqa: F401
from test_concepts import desk, extras  # noqa: F401
from test_pnl_checks import get as checks
from test_pnl_period import get as period
from test_pnl_period import seed_period
from test_short_name import put as put_short

from desk.api import create_app

INPUT_ISIN = "XS0000000001"


def test_history_names_stay_original_but_search_uses_names_in_force(store_url, local):  # noqa: F811
    def identify(con, rid, day):
        con.execute("UPDATE run_position SET fact = jsonb_set(fact, '{isin}', to_jsonb(%s::text))"
                    " WHERE run_id = %s AND position_id IN ('A1', 'C1')", (ISIN, rid))
        con.execute("UPDATE run_position SET fact = NULL WHERE run_id = %s AND position_id = 'N1'", (rid,))
    seed_period(store_url, more=identify, input_isins={"N1": INPUT_ISIN})
    before = period(local)
    rows = {r["positionId"]: r for r in before["positions"]}
    assert (rows["A1"]["isin"], rows["A1"]["name"]) == (ISIN, "Synthetic A1")
    assert (rows["N1"]["isin"], rows["N1"]["name"]) == (INPUT_ISIN, "Synthetic N1")
    assert period(local, "position", position_book="DEMO-A", position_id="A1")["position"]["isin"] == ISIN
    finding = next(f for f in checks(local)["findings"] if f["check"] == "recon")
    assert (finding["isin"], finding["name"]) == (ISIN, "Synthetic A1")
    closed = {r["positionId"]: r for r in extras(local)["pnlClosed"]}
    assert closed["C1"]["isin"] == ISIN

    assert put(local, ISIN, "Example custom alias").json()["changed"]
    assert put_short(local, ISIN, "Example short").json()["changed"]
    assert period(local) == before
    for q in ["CUSTOM ALIAS", "example short", "Synthetic A1", ISIN, "SYN-1", "DEMO-A"]:
        assert "A1" in {r["positionId"] for r in period(local, q=q)["positions"]}, q
    assert [r["positionId"] for r in period(local, q=INPUT_ISIN)["positions"]] == ["N1"]
    assert put(local, ISIN, None).json()["changed"]
    assert period(local, q="custom alias")["positions"] == []


def test_reading_an_alias_does_not_change_frozen_bodies(store_url, desk, local, monkeypatch, tmp_path):  # noqa: F811
    monkeypatch.setenv("DESK_SNAPSHOT_CACHE", str(tmp_path / "cache"))
    rid = extras(desk)["runId"]
    movers = extras(desk)["marketMovers"]
    assert movers and all(r["id"] and "isin" in r for r in movers)
    isin = next(r["isin"] for r in movers if r["isin"])
    urls = [
        f"/concepts-data.js?run_id={rid}",
        f"/concepts-run.js?run_id={rid}",
        f"/api/v1/runs/{rid}/ocp",
        f"/api/v1/history/positions?run_id={rid}&ids=P1",
        f"/api/v1/concepts/carry?run={rid}",
        f"/api/v1/calendar/market?run_id={rid}",
    ]

    def responses(client):
        out = {}
        for url in urls:
            r = client.get(url)
            assert r.status_code == 200, (url, r.text)
            out[url] = r.content, r.headers.get("ETag")
        return out

    before = responses(local)
    assert all(etag for url, (_, etag) in before.items() if not url.startswith("/concepts-run.js"))
    assert put(local, isin, "Example custom alias").json()["changed"]
    assert responses(local) == before
    assert responses(TestClient(create_app(store_url), **LOCAL)) == before
