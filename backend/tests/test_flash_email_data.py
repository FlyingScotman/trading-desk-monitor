"""Flash PnL uses the published desk and period sums, and only reads the store."""
from __future__ import annotations

import json
from datetime import UTC, date, datetime
from types import SimpleNamespace

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from test_alias import put
from test_series_cache_736 import add_run, scaled

from desk import autopilot, store
from desk.api import create_app, pnl_mtd
from desk.api.runs import resolve_run
from desk.api.series_cache import SeriesCache
from desk.mailer import flash_data, flash_render, flash_settings
from desk.publish import funding_run, summary

DAY, PREV = date(2026, 10, 15), date(2026, 10, 14)
AT = datetime(2026, 10, 15, 14, 45, tzinfo=UTC)
PATH = "/api/v1/reports/flash-email/preview"
MOVER_ISIN = "XS0000000001"


def _seed_run(con, on=DAY, prev=PREV, *, cut="eod_final", lineage=None):
    return con.execute(
        """INSERT INTO run (run_type, business_date, prev_date, cut_type, cut_ts,
                            market_snapshot_id, static_snapshot_id, private_inputs_hash, position_set_ids,
                            positions_known_at, core_version, backend_version, lineage, coverage)
           VALUES (%s, %s, %s, %s, %s, 'market', 'static', 'inputs', '{}', %s, '0', '0', %s, %s)
           RETURNING run_id""",
        ("INTRADAY" if cut in ("intraday", "prev_close") else "EOD", on, prev, cut, AT, AT, Jsonb(lineage or {}),
         Jsonb({"BOOK-A": {"stale_price": 1}, "BOOK-B": {"model_price": 1},
                "_total": {"stale_price": 1, "model_price": 1}})),
    ).fetchone()[0]


def _position(con, run_id, pid, book, pnl, *, price=101.12345, spread=102.111, name=None):
    fact = {"name": name or f"Инструмент {pid}", "issuer": "Эмитент А", "instr_type": "BOND",
            "instrument_id": f"BOND-{pid}", "ccy": "RUB", "spread_curve": "RUB OFZ",
            "price": price, "spread_bp": spread}
    if pid in ("UP", "DOWN"):
        fact["isin"] = MOVER_ISIN
    con.execute("INSERT INTO run_position (run_id, position_id, ord, book_id, secid, quantity, fact, pnl)"
                " VALUES (%s, %s, 1, %s, %s, 1, %s, %s)",
                (run_id, pid, book, f"BOND-{pid}", Jsonb(fact), Jsonb(pnl) if pnl is not None else None))


def _reference(con, run_id, kind, value):
    con.execute("INSERT INTO run_reference (run_id, kind, data) VALUES (%s, %s, %s)"
                " ON CONFLICT (run_id, kind) DO UPDATE SET data = excluded.data", (run_id, kind, Jsonb(value)))


def _complete(con, *ids):
    con.execute("UPDATE run SET status = 'complete', completed_at = %s WHERE run_id = ANY(%s)", (AT, list(ids)))
    summary.ensure(con, ids)


@pytest.fixture
def report_runs(store_url):
    with store.connect(store_url) as con:
        earlier = _seed_run(con, date(2026, 9, 29), date(2026, 9, 28))
        _position(con, earlier, "SOLD", "BOOK-C", {"other": 310_000})
        main = _seed_run(con, cut="eod_preliminary", lineage={"pnl_basis": {"label": "к предварительному закрытию"}})
        previous = _seed_run(con, PREV, date(2026, 10, 13))
        positions = [
            ("UP", "BOOK-A", {"carry": 800_000.0, "rolldown": 200_000.0, "rates": 300_000.0,
                              "convexity": 30_000.0, "fx_gross": 20_000.0, "yield_move": 10_000.0,
                              "extra": {"rates_linear_ruonia": 100_000.0, "rates_linear_basis": 200_000.0}}),
            ("UP2", "BOOK-A", {"other": 200_000.0}),
            ("DOWN", "BOOK-B", {"spread": -500_000.0, "carry": 50_000.0, "funding": -25_000.0}),
            ("DOWN2", "BOOK-B", {"other": -90_000.0}),
            ("NULL", "BOOK-B", None),
            ("ZERO", "BOOK-B", {"other": 0.0, "funding": 0.0}),
        ]
        for pid, book, pnl in positions:
            _position(con, main, pid, book, pnl)
            _position(con, previous, pid, book, scaled(pnl, 0.5), price=100.01234, spread=101.222)
        _position(con, previous, "CLOSED", "BOOK-C", {"carry": 120_000})
        books = [{"book_id": k, "name": k, "entity": "Организация А"} for k in ("BOOK-A", "BOOK-B", "BOOK-C")]
        _reference(con, main, "books", books[:2])
        _reference(con, earlier, "books", books)
        _reference(con, previous, "books", books)
        _reference(con, main, "curves", [
            {"curve_id": "RUB OFZ", "name": "КБД", "points": [{"bucket": "5Y", "rate": 12, "move_bp": -2}]},
            {"curve_id": "RUB KEY", "name": "Кривая КС", "points": []},
        ])
        _reference(con, main, "fx", [{"ccy": "USD", "rate": 91.25, "move_pct": 1.5, "rate_source": "close"}])
        _reference(con, main, "indices", [{"index_name": "КС", "value": 15}, {"index_name": "RUONIA", "value": 14.5}])
        _reference(con, main, "funding", {"status": "computed",
                                          "totals": {"total": -525_000, "in_positions": -25_000, "book_level": -500_000},
                                          "by_book": {"BOOK-A": {"total": 0, "in_positions": 0, "book_level": 0},
                                                      "BOOK-B": {"total": -525_000, "in_positions": -25_000,
                                                                 "book_level": -500_000}},
                                          "problems": [{"book_id": "BOOK-B"}]})
        _complete(con, main, earlier, previous)
    return main, previous


def _read(store_url, rid, **cfg):
    with psycopg.connect(store_url, autocommit=True, row_factory=dict_row,
                         options="-c default_transaction_read_only=on") as con:
        return flash_data.build(con, resolve_run(con, run_id=rid), flash_settings.from_doc(cfg), SeriesCache())


def test_report_reconciles_to_published_day_and_period_including_closed(store_url, report_runs):
    rid, _ = report_runs
    data = _read(store_url, rid)
    json.dumps(data, allow_nan=False)
    with psycopg.connect(store_url, autocommit=True, row_factory=dict_row) as con:
        desk = con.execute("SELECT data FROM run_summary WHERE run_id = %s", (rid,)).fetchone()["data"]
        run = resolve_run(con, run_id=rid)
        period = pnl_mtd.totals(con, run, DAY)["positions"]
    assert {k: v["day"] for k, v in data["factors"].items()} | {"total": data["totals"]["day"]} == desk["pnl"]
    assert data["totals"]["net_carry"] == desk["netCarry"]
    closed = pnl_mtd.closed(period)
    assert {r["positionId"] for r in closed} == {"CLOSED", "SOLD"}
    for key in ("mtd", "ytd"):
        expected = sum(getattr(x, key).value() or 0 for x in period.values() if x.open)
        expected += sum(r[key] or 0 for r in closed)
        assert data["totals"][key] == pytest.approx(expected)
    for k in ("day", "mtd", "ytd"):
        assert sum(b[k] or 0 for b in data["books"]) == pytest.approx(data["totals"][k])
    assert [b["id"] for b in data["books"]] == ["BOOK-A", "BOOK-B", "BOOK-C"]
    assert data["books"][-1]["day"] is None and data["books"][-1]["mtd"] == 120_000
    for key in pnl_mtd.FACTORS:
        known = [x.parts[key].value() for x in period.values() if x.parts[key].n]
        assert data["factors"][key]["mtd"] == (pytest.approx(sum(known)) if known else None)
    assert {r["id"]: r["day"] for r in data["rates"]} == {"ruonia": 100_000, "basis": 200_000, "convexity": 30_000}
    assert sum(r["day"] for r in data["rates"]) == data["factors"]["rates"]["day"]
    assert data["funding"]["totals"]["book_level"] == -500_000
    assert data["totals"]["day"] == 995_000
    assert data["market"]["curves"][0]["moves"] == {"1Y": None, "3Y": None, "5Y": -2, "10Y": None}
    assert data["market"]["fx"] == [{"ccy": "USD", "rate": 91.25, "move_pct": 1.5, "rate_source": "close"}]
    assert data["coverage"] == {"positions": 6, "with_pnl": 5, "fx_partial": 1}
    assert "старая цена: 1" in data["warnings"]


def test_book_filter_includes_closed_positions_and_names_unknown_books(store_url, report_runs):
    rid, _ = report_runs
    data = _read(store_url, rid, books=["BOOK-A", "BOOK-C", "BOOK-Z", "BOOK-A"])
    assert data["selected_books"] == ["BOOK-A", "BOOK-C", "BOOK-Z"]
    assert [b["id"] for b in data["books"]] == ["BOOK-A", "BOOK-C"]
    assert data["books"][0]["entity"] == "Организация А"
    assert data["totals"]["day"] == 1_560_000
    assert data["totals"]["mtd"] == 2_460_000
    assert data["factors"]["funding"]["day"] is None
    assert data["funding"]["totals"]["book_level"] == 0
    assert "Не найдены в прогоне: BOOK-C, BOOK-Z" in data["warnings"]
    missing = _read(store_url, rid, books=["BOOK-Z"])
    assert missing["totals"]["day"] is None
    assert not missing["books"]


def test_top_order_threshold_and_prices_use_only_the_previous_close(store_url, report_runs):
    rid, _ = report_runs
    data = _read(store_url, rid, top_n=2)
    assert [p["id"] for p in data["top"]["gainers"]] == ["UP", "UP2"]
    assert [p["id"] for p in data["top"]["losers"]] == ["DOWN", "DOWN2"]
    best = data["top"]["gainers"][0]
    assert (best["factor"], best["factor_day"], best["prices"]) == ("carry", 1_000_000, [100.0123, 101.1235])
    assert best["spread_change_bp"] == pytest.approx(0.89)
    data = _read(store_url, rid, min_abs_pnl_rub=200_000)
    assert [p["id"] for p in data["top"]["gainers"]] == ["UP", "UP2"]
    assert [p["id"] for p in data["top"]["losers"]] == ["DOWN"]
    assert "Главные движения" not in flash_render.html(_read(store_url, rid, top_n=0))
    intraday = add_run(store_url, rid, day="2026-10-19", intraday=True, prev=PREV.isoformat())
    data = _read(store_url, intraday)
    assert all(p["prices"] is None and p["spread_change_bp"] is None for p in data["top"]["gainers"])
    assert "ΔZ —" in flash_render.text(data)
    assert data["period_separate"] == {"mtd": True, "ytd": True}
    assert any("не вошёл в MTD" in w for w in data["warnings"])


def test_top_movers_use_the_alias_in_force(store_url, report_runs):
    rid, _ = report_runs
    before = _read(store_url, rid)["top"]
    with _client(store_url) as client:
        assert put(client, MOVER_ISIN, "Пример своего названия").json()["changed"]
        response = client.post(PATH, json={"run_id": rid, "draft": {"top_n": 5}})
        assert response.status_code == 200
        aliased = response.json()
        for movers in ("gainers", "losers"):
            assert aliased["data"]["top"][movers][0]["name"] == "Пример своего названия"
        assert "Пример своего названия" in aliased["html"]
        assert put(client, MOVER_ISIN, None).json()["changed"]
        assert _read(store_url, rid)["top"] == before


def test_partial_and_absent_funding_and_absent_previous_market(store_url, report_runs):
    rid, _ = report_runs
    data = _read(store_url, rid)
    assert (data["factors"]["funding"]["missing"], data["factors"]["funding"]["positions"]) == (4, 6)
    assert "Проблемы с фондированием: 1." in data["warnings"]
    assert "без 4 из 6 поз." in flash_render.html(data)
    with store.connect(store_url) as con:
        unfunded = _seed_run(con, date(2026, 9, 2), date(2026, 9, 1))
        _position(con, unfunded, "P", "BOOK-A", {"carry": 50_000})
        _reference(con, unfunded, "funding", {"status": "not_configured", "problems": [{"book_id": "BOOK-A"}]})
        no_prev = _seed_run(con, prev=None)
        _position(con, no_prev, "P", "BOOK-A", None)
        _complete(con, unfunded, no_prev)
    data = _read(store_url, unfunded)
    funding = data["factors"]["funding"]
    assert funding["day"] is None and funding["reason"] == funding_run.STATUS_TEXT[funding_run.NOT_CONFIGURED]
    assert [w for w in data["warnings"] if funding["reason"] in w] == [funding["reason"]]
    rendered = flash_render.html(data)
    row = rendered.split("Фондирование<br>", 1)[1].split("Ставки</td>", 1)[0]
    assert funding["reason"] in row
    assert ">—</span>" in row
    assert "0,00" not in row
    assert funding["reason"] in flash_render.text(data).replace("\n", " ")
    data = _read(store_url, no_prev)
    assert data["totals"]["day"] is None
    assert "PnL не посчитан" in flash_render.subject(data)
    assert "нет финального среза рынка" in flash_render.html(data)
    assert "PnL не посчитан" in flash_render.text(data)


def _client(store_url, *, ip="127.0.0.1"):
    return TestClient(create_app(store_url), base_url="http://127.0.0.1:8000", client=(ip, 50000))


def test_preview_latest_explicit_read_only_and_credentials_ignored(store_url, report_runs, tmp_path, monkeypatch):
    rid, previous = report_runs
    monkeypatch.setenv("DESK_HOME", str(tmp_path))
    settings = tmp_path / "settings.json"
    settings.write_text('{"flash_email":{"subject_prefix":"Flash · desk","top_n":0}}', encoding="utf-8")
    initial = settings.read_bytes()
    with store.connect(store_url) as con:
        # Force the missing-summary read path for the requested price/spread.
        con.execute("DELETE FROM run_summary WHERE run_id = %s", (rid,))
        unfinished = _seed_run(con)
    with _client(store_url) as client:
        assert PATH not in client.get("/openapi.json").json()["paths"]
        result = client.post(PATH, json={}).json()
        assert result["run"] == {"id": rid, "date": DAY.isoformat(), "label": "15.10 · закрытие предв."}
        assert result["subject"].startswith("Flash · desk ")
        assert result["data"]["top"]["limit"] == 0
        assert result["warnings"] == result["data"]["warnings"]
        assert result["bytes"] == len(result["html"].encode())
        default = client.post(PATH, json={"run_id": None})
        assert default.status_code == 200 and default.json()["run"] == result["run"]
        explicit = client.post(PATH, json={"run_id": previous, "draft": {"top_n": 1, "subject_include_pnl": False,
                               "smtp": {"password": "SYNTHETIC-MARKER"}, "password": "SYNTHETIC-MARKER"}})
        assert explicit.status_code == 200 and explicit.json()["run"]["id"] == previous
        assert "mm ₽" not in explicit.json()["subject"]
        assert "SYNTHETIC-MARKER" not in explicit.text
        assert client.post(PATH, json={"draft": {"top_n": 1}}).json()["data"]["top"]["gainers"][0]["prices"]
        for run_id in (unfinished, 9999, 0):
            missing = client.post(PATH, json={"run_id": run_id})
            assert missing.status_code == 404
            assert missing.json()["details"] == {"reason": "run_not_found", "run_id": run_id}
    assert settings.read_bytes() == initial
    with store.connect(store_url) as con:
        assert con.execute("SELECT 1 FROM run_summary WHERE run_id = %s", (rid,)).fetchone() is None


def test_preview_local_guard_and_notice(store_url, tmp_path, monkeypatch):
    monkeypatch.setenv("DESK_HOME", str(tmp_path))
    with _client(store_url, ip="192.0.2.1") as remote:
        assert remote.post(PATH, json={}).status_code == 403
    with _client(store_url) as local:
        assert local.post(PATH, data={"draft": "invalid"}).status_code == 415
        assert local.post(PATH, json={}, headers={"Origin": "https://example.com"}).status_code == 403
        response = local.post(PATH, json={})
    assert response.status_code == 200
    body = response.json()
    assert body["run"] is None
    assert body["data"]["kind"] == "notice" and body["data"]["latest_run"] is None
    assert body["subject"].endswith(" · не готов") and "нет завершённых прогонов" in body["text"]


@pytest.mark.parametrize("draft", [
    {"top_n": -1}, {"top_n": 21}, {"top_n": True}, {"top_n": 2.5}, {"min_abs_pnl_rub": -1},
    {"subject_prefix": "Flash\r\nBcc: other@example.com"}, {"subject_prefix": ""}, {"books": ["BOOK-A\0"]},
    {"books": "BOOK-A"}, {"books": ["BOOK-A"] * 201}, {"subject_include_pnl": 0},
    {"public_url": "javascript:alert(1)"}, {"public_url": "//example.com"}, {"public_url": "https://"}, [],
])
def test_preview_rejects_bad_draft(store_url, draft):
    with _client(store_url) as client:
        assert client.post(PATH, json={"draft": draft}).status_code == 422


@pytest.mark.parametrize(("cut", "badge", "title"), [
    ("eod_final", "EOD FINAL", "закрытие"), ("eod_preliminary", "PRELIM", "закрытие предв."),
    ("intraday", "INTRADAY 17:45 МСК", "внутри дня"), ("prev_close", "УТРЕННИЙ СРЕЗ", "закрытие пред. дня"),
])
def test_cut_labels_and_basis(store_url, cut, badge, title):
    with store.connect(store_url) as con:
        rid = _seed_run(con, cut=cut, lineage={"pnl_basis": {"label": "База PnL для теста"}})
        _position(con, rid, "P", "BOOK-A", {"other": 0, "funding": 0})
        _complete(con, rid)
    data = _read(store_url, rid)
    assert data["pnl_basis"]["label"] == "База PnL для теста"
    assert data["badge"] == badge and data["cut_label"] == title
    assert badge in flash_render.html(data)
    assert "База PnL для теста" in flash_render.text(data)
    if cut != "prev_close":
        assert "0,00 mm ₽" in flash_render.subject(data)
        assert data["factors"]["funding"]["day"] == 0


def test_notice_latest_run_and_settings_defaults(store_url):
    with store.connect(store_url) as con:
        rid = _seed_run(con)
        _complete(con, rid)
    with psycopg.connect(store_url, row_factory=dict_row) as con:
        data = flash_data.build_notice(con, date(2026, 10, 16), "Нет прогона за дату.")
    assert data["latest_run"]["id"] == rid
    assert "Последний прогон в мониторе" in flash_render.html(data)
    assert "Разложение" not in flash_render.text(data)
    cfg = flash_settings.from_doc({"smtp": {"port": 587, "password": "SYNTHETIC-MARKER"}, "books": ["BOOK-A"]})
    assert cfg["smtp"]["port"] == 587 and cfg["smtp"]["timeout_s"] == 20
    assert "password" not in cfg["smtp"]
    cfg["to"].clear()
    assert flash_settings.from_doc(None)["to"] == ["desk@example.com"]


def test_business_day_latest_static_cached_and_weekday_fallback(tmp_path, monkeypatch):
    holiday, saturday = date(2026, 10, 16), date(2026, 10, 17)
    sources, reads = {}, []

    class Snapshots:
        def __init__(self, path):
            assert path == tmp_path

        def ids(self):
            return sources.keys()

        def manifest(self, sid):
            return sources[sid]

        def get(self, sid):
            reads.append(sid)
            if sid == "broken":
                raise ValueError("unreadable synthetic calendar")
            return sid

    class Static:
        def __init__(self, sid):
            self.sid = sid

        def business_calendar(self, name):
            assert name == "MOEX_STOCK"
            cal = SimpleNamespace(is_business_day=lambda d: d == saturday and self.sid == "new")
            return cal, holiday, saturday

    settings = SimpleNamespace(snapshot_cache=tmp_path)
    monkeypatch.setattr(autopilot, "SnapshotDir", Snapshots)
    monkeypatch.setattr(autopilot, "StaticView", Static)
    assert autopilot.business_day(settings, holiday)
    assert not autopilot.business_day(settings, saturday)
    sources.update({"old": {"kind": "static", "business_date": "2026-10-13"},
                    "new": {"kind": "static", "business_date": "2026-10-15"},
                    "market": {"kind": "market", "business_date": "2026-10-17"}})
    assert not autopilot.business_day(settings, holiday)
    assert autopilot.Autopilot._business_day(None, settings, saturday)
    assert autopilot.business_day(settings, date(2026, 10, 19))
    assert reads == ["new"]
    sources["broken"] = {"kind": "static", "business_date": "2026-10-17"}
    assert autopilot.business_day(settings, holiday)
    assert not autopilot.business_day(settings, saturday)
    assert reads == ["new", "broken"]
