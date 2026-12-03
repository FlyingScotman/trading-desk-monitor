"""Local Flash PnL email API, validation, redaction and audit."""
from __future__ import annotations

import base64
import json
import os
import smtplib
import stat
import threading
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import timedelta
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from test_auth import ON, add_users, csrf, login
from test_flash_email_delivery import AT_SEND, DESK, Clock, add_report, configure
from test_flash_email_delivery import mail_home as _mail_home

from desk import settings, store
from desk.api import auth, create_app
from desk.mailer import flash_settings
from desk.mailer.flash_delivery import FlashEmail

SETTINGS = "/api/v1/settings/flash-email"
PASSWORD = SETTINGS + "/password"
REPORT = "/api/v1/reports/flash-email"
SEND, HISTORY = REPORT + "/send", REPORT + "/history"
TEST_ADDRESS = "desk@test.example.com"
CC = "desk@cc.example.com"
SMTP = {"host": "smtp.example.com"}
mail_home = _mail_home


def local(app, ip="127.0.0.1"):
    return TestClient(app, base_url="http://127.0.0.1:8000", client=(ip, 50000))


@pytest.fixture
def validation_client(mail_home):
    with local(create_app("postgresql://unused")) as client:
        yield client


@pytest.mark.parametrize(("path", "value"), [
    (("enabled",), 1),
    (("send_time",), "24:00"), (("send_time",), None),
    (("wait_for_close_until",), "18:00"), (("wait_for_close_until",), "20:00"),
    (("wait_for_close_until",), "21:60"), (("if_no_run",), "ignore"),
    (("to",), DESK), (("cc",), None), (("to",), ["desk"]), (("cc",), ["Desk <desk@example.com>"]),
    (("from",), "Desk <desk@example.com>"), (("from",), None),
    (("from",), "x" * 65 + "@example.com"), (("to",), ["desk@" + "x" * 245 + ".example.com"]),
    (("to",), [f"desk+{i}@example.com" for i in range(21)]),
    (("cc",), [DESK.upper()]),
    (("allowed_domains",), "example.com"), (("allowed_domains",), ["https://example.com"]),
    (("allowed_domains",), ["-example.com"]), (("allowed_domains",), ["mail.example.com"]),
    (("from_name",), "x" * 65), (("from_name",), 1),
    (("subject_prefix",), ""), (("subject_prefix",), "x" * 81), (("subject_include_pnl",), 1),
    (("public_url",), "ftp://example.com"), (("public_url",), "https://"),
    (("books",), "BOOK-A"), (("books",), ["BOOK-A"] * 201), (("books",), [1]),
    (("top_n",), -1), (("top_n",), 21), (("top_n",), 1.5), (("top_n",), True),
    (("min_abs_pnl_rub",), -1), (("min_abs_pnl_rub",), "1"), (("min_abs_pnl_rub",), True),
    (("smtp",), []),
    (("smtp", "host"), "https://smtp.example.com"), (("smtp", "host"), "smtp.example.com:25"),
    (("smtp", "host"), "smtp .example.com"), (("smtp", "host"), "smtp..example.com"),
    (("smtp", "host"), "x" * 254), (("smtp", "host"), None),
    (("smtp", "port"), 0), (("smtp", "port"), 65536), (("smtp", "port"), 25.5), (("smtp", "port"), False),
    (("smtp", "security"), "tls"),
    (("smtp", "username"), "desk"), (("smtp", "username"), 42),
    (("smtp", "timeout_s"), 4), (("smtp", "timeout_s"), 121), (("smtp", "timeout_s"), True),
    (("smtp", "host"), ""), (("from",), ""), (("to",), []),
])
def test_invalid_settings_are_422(validation_client, mail_home, path, value):
    initial = configure()
    before = (mail_home / settings.SETTINGS_FILE).read_bytes()
    draft = deepcopy(initial)
    if len(path) == 1:
        draft[path[0]] = value
    else:
        draft[path[0]][path[1]] = value
    response = validation_client.put(SETTINGS, json=draft)
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "invalid_parameter"
    assert (mail_home / settings.SETTINGS_FILE).read_bytes() == before


@pytest.mark.parametrize(("key", "value"), [
    ("send_time", "23:30"), ("send_time", "23:45"),
    ("wait_for_close_until", "23:30"), ("wait_for_close_until", "23:59"),
])
def test_cutoff_settings(validation_client, key, value):
    response = validation_client.put(SETTINGS, json={"wait_for_close_until": None, key: value})
    assert response.status_code == 422 and "раньше 23:30" in response.json()["message"]


@pytest.mark.parametrize(("key", "value"), [
    ("subject_prefix", "Flash\u2028PnL"), ("subject_prefix", "Flash\x0bPnL"),
    ("from_name", "Desk\u2028Monitor"), ("from_name", "Desk\x0bMonitor"),
    ("from", "b\x01x@example.com"), ("to", ["b\x01x@example.com"]),
])
def test_unsafe_headers(validation_client, key, value):
    assert validation_client.put(SETTINGS, json={key: value}).status_code == 422


@pytest.mark.parametrize(("key", "nested", "array"), [
    ("send_time", False, False), ("wait_for_close_until", False, False), ("if_no_run", False, False),
    ("to", False, True), ("cc", False, True), ("from", False, False), ("from_name", False, False),
    ("allowed_domains", False, True), ("subject_prefix", False, False), ("books", False, True),
    ("public_url", False, False), ("host", True, False), ("security", True, False), ("username", True, False),
])
@pytest.mark.parametrize("injection", ["\r\nBcc: desk@example.com", "\0"])
def test_injection_is_rejected_in_every_string_field(validation_client, key, nested, array, injection):
    config = {"smtp": {"security": "starttls"}}
    obj = config["smtp"] if nested else config
    obj[key] = [injection] if array else injection
    response = validation_client.put(SETTINGS, json=config)
    assert response.status_code == 422
    assert "Bcc:" not in response.text and "\\u0000" not in response.text


@pytest.mark.parametrize("bad", [
    {"password": "synthetic-marker"},
    {"smtp": {"password": "synthetic-marker"}},
    {"books": [{"password": "synthetic-marker"}]},
    {"unknown": [{"inner": {"password": "synthetic-marker"}}]},
])
def test_secret_key_rejected_at_every_depth(validation_client, bad):
    for path, body in [(SETTINGS, bad), ("/api/v1/settings", {flash_settings.KEY: bad})]:
        r = validation_client.put(path, json=body)
        assert r.status_code == 422 and f"PUT {PASSWORD}" in r.text and "synthetic-marker" not in r.text


def test_invalid_username_and_nonfinite_threshold(validation_client):
    for user in ("x" * 257, "desk\tuser"):
        assert validation_client.put(SETTINGS, json={"smtp": {"security": "ssl", "username": user}}).status_code == 422
    response = validation_client.put(SETTINGS, content='{"min_abs_pnl_rub":NaN}',
                                     headers={"Content-Type": "application/json"})
    assert response.status_code == 422


@pytest.fixture
def mail_api(store_url, mail_home):
    app = create_app(store_url)
    clock = Clock()
    relay = Mock(spec=smtplib.SMTP, **{"send_message.return_value": {}})
    app.state.flash_email = FlashEmail(store_url, cache=app.state.series_cache, clock=clock,
                                       smtp_factory=lambda *a, **k: relay)
    with local(app) as client:
        yield client, clock, relay


def test_settings_api_default_overlay_replacement_and_schema(mail_api, mail_home):
    client, _, relay = mail_api
    initial = client.get(SETTINGS).json()
    assert initial["stored"] is None and initial["effective"] == flash_settings.DEFAULTS
    assert initial["schedule"] == {"next_at": None, "waiting_for": None, "last": None}
    assert initial["error"] is None and initial["password_source"] == "not set"
    assert client.app.state.flash_email._thread is None
    config = {"smtp": {"host": "2001:db8::1", "port": 587, "security": "starttls", "timeout_s": 5.5},
              "from": DESK, "to": [TEST_ADDRESS], "wait_for_close_until": None, "top_n": 0}
    saved = client.put(SETTINGS, json=config).json()
    assert saved["stored"] == config and saved["effective"]["smtp"]["username"] is None
    assert client.put(SETTINGS, json={"smtp": {"host": "192.0.2.1"}}).json()["effective"]["top_n"] == 5
    assert client.get(SETTINGS).json()["stored"] == {"smtp": {"host": "192.0.2.1"}}
    relay.send_message.assert_not_called()
    assert not any(path.startswith((SETTINGS, REPORT)) for path in client.get("/openapi.json").json()["paths"])
    malformed = {flash_settings.KEY: {"smtp": {"password": "synthetic-marker"}}}
    (mail_home / settings.SETTINGS_FILE).write_text(json.dumps(malformed), encoding="utf-8")
    response = client.get(SETTINGS)
    assert response.json()["stored"] is None and PASSWORD in response.json()["error"]
    assert "synthetic-marker" not in response.text and "synthetic-marker" not in client.get("/api/v1/settings").text


def test_password_storage_permissions_precedence_and_delete(mail_api, mail_home, monkeypatch):
    client, _, _ = mail_api
    file = mail_home / flash_settings.PASSWORD_FILE
    result = client.put(PASSWORD, json={"password": "synthetic-file"})
    assert result.json() == {"password_set": True, "password_source": "file"}
    assert file.read_bytes() == b"synthetic-file\n" and "synthetic-file" not in result.text
    assert not (mail_home / settings.SETTINGS_FILE).exists()
    if os.name == "posix":
        assert stat.S_IMODE(file.stat().st_mode) == 0o600

    (mail_home / ".env").write_text("DESK_SMTP_PASSWORD=synthetic-env-file\n", encoding="utf-8")
    assert flash_settings.read_password() == "synthetic-env-file"
    monkeypatch.setenv(flash_settings.PASSWORD_ENV, "synthetic-process")
    assert flash_settings.read_password() == "synthetic-process"
    assert client.get(SETTINGS).json()["password_source"] == "env"
    assert client.put(PASSWORD, json={"password": None}).json()["password_source"] == "env"
    assert not file.exists()
    monkeypatch.delenv(flash_settings.PASSWORD_ENV)
    (mail_home / ".env").unlink()
    assert client.put(PASSWORD, json={"password": ""}).json() == {"password_set": False, "password_source": "not set"}
    for body in ({}, {"password": 12}, {"password": "line\nline"}, {"password": "a\0b"}, {"password": "a", "extra": 1}):
        assert client.put(PASSWORD, json=body).status_code == 422


def test_auth_failure_does_not_log_or_return_credentials(mail_api, store_url, caplog):
    client, _, relay = mail_api
    user, password = "smtp-synthetic-login", "synthetic-auth-password-marker"
    configure(smtp=SMTP | {"security": "ssl", "username": user})
    b64 = base64.b64encode(password.encode()).decode()
    auth_value = base64.b64encode(f"\0{user}\0{password}".encode()).decode()
    relay.login.side_effect = smtplib.SMTPAuthenticationError(
        535, f"{user} {password} {b64} {auth_value} {DESK}".encode(),
    )
    saved = client.put(PASSWORD, json={"password": password})
    result = client.post(SEND, json={"mode": "now"})
    hist = client.get(HISTORY)
    relay.login.assert_called_once_with(user, password)
    assert result.status_code == 200 and result.json()["status"] == "failed"
    assert "SMTPAuthenticationError" in result.json()["error"]
    assert user not in result.text and DESK not in result.text and DESK not in caplog.text
    with store.connect(store_url) as con:
        audits = auth.list_audit(con)
        deliveries = con.execute("SELECT * FROM email_delivery").fetchall()
    for secret in (password, b64, auth_value):
        assert all(secret not in value for value in (saved.text, result.text, hist.text, client.get(SETTINGS).text,
                                                     repr(deliveries), repr(audits), caplog.text))
    audit = next(row for row in audits if row["action"] == "flash_email")
    assert not audit["ok"] and audit["detail"] == {
        "method": "POST", "mode": "now", "status": "failed", "run_id": None, "recipients": 1,
    }


@pytest.mark.parametrize("body", [{"mode": "now"}, {"mode": "test", "to": [DESK]}])
def test_send_requires_password(mail_api, body):
    client, _, relay = mail_api
    configure(smtp=SMTP | {"security": "starttls", "username": "desk"})
    response = client.post(SEND, json=body)
    assert response.status_code == 422 and response.json()["message"] == "Пароль SMTP не задан."
    payload = client.get(SETTINGS).json()
    assert payload["error"] == "Пароль SMTP не задан." and payload["schedule"]["next_at"] is None
    assert client.get(HISTORY).json()["items"] == []
    relay.login.assert_not_called()
    relay.send_message.assert_not_called()


def test_send_modes_validate_recipients_and_keep_scheduled_delivery_available(mail_api, store_url):
    client, _, relay = mail_api
    assert client.post(SEND, json={"mode": "now"}).status_code == 422
    domain = "test.example.com"
    inside = "desk@sub.test.example.com"
    configure(allowed_domains=[domain], to=[TEST_ADDRESS], cc=[inside])
    run = add_report(store_url)
    for body in ({"mode": "scheduled"}, {"mode": "test"}, {"mode": "test", "to": [DESK]},
                 {"mode": "test", "to": ["desk@notest.example.com"]}, {"mode": "now", "to": []},
                 {"mode": "now", "to": None}, {"mode": "now", "run_id": True},
                 {"mode": "test", "to": ["desk@sub.test.example.com\r\nBcc: desk@example.com"]}):
        assert client.post(SEND, json=body).status_code == 422
    assert client.post(SEND, json={"mode": "test", "run_id": run + 1, "to": [inside]}).status_code == 404
    test = client.post(SEND, json={"mode": "test", "run_id": run, "to": [inside]}).json()
    assert test["status"] == "sent"
    msg, sender, all_recipients = relay.send_message.call_args.args
    assert msg["Subject"].startswith("[ТЕСТ] ") and sender == DESK and all_recipients == [inside]
    assert msg["Cc"] is None

    relay.send_message.return_value = {inside: (550, b"refused")}
    now = client.post(SEND, json={"mode": "now"}).json()
    assert now["status"] == "sent" and now["refused"] == [inside]
    assert relay.send_message.call_args.args[2] == [TEST_ADDRESS, inside]
    assert not relay.send_message.call_args.args[0]["Subject"].startswith("[ТЕСТ] ")
    assert client.app.state.flash_email.tick()["status"] == "sent"
    assert client.app.state.flash_email.tick() is None
    assert len({test["message_id"], now["message_id"]}) == 2
    assert [row["mode"] for row in client.get(HISTORY).json()["items"]] == ["scheduled", "now", "test"]
    with store.connect(store_url) as con:
        aud = auth.list_audit(con, action="flash_email")
    assert [row["detail"] for row in aud] == [
        {"method": "POST", "mode": "now", "status": "sent", "run_id": run, "recipients": 2},
        {"method": "POST", "mode": "test", "status": "sent", "run_id": run, "recipients": 1},
        {"method": "POST", "status": 404},
    ]


def test_history_reports_new_current_run_without_resending(mail_api, store_url):
    client, clock, relay = mail_api
    configure()
    run = add_report(store_url)
    assert client.post(SEND, json={"mode": "now"}).json()["status"] == "sent"
    assert client.get(HISTORY).json()["newer_run"] is None
    clock.now += timedelta(minutes=5)
    updated = add_report(store_url, "eod_final", completed_at=clock.now)
    assert client.post(SEND, json={"mode": "test", "run_id": updated, "to": [DESK]}).json()["status"] == "sent"
    hist = client.get(HISTORY, params={"limit": 1}).json()
    assert len(hist["items"]) == 1 and hist["items"][0]["mode"] == "test"
    assert hist["newer_run"]["run_id"] == updated and hist["newer_run"]["run_id"] != run
    assert hist["newer_run"]["report_date"] == AT_SEND.date().isoformat()
    assert relay.send_message.call_count == 2
    for value in (0, 201, "NaN"):
        assert client.get(HISTORY, params={"limit": value}).status_code == 422


def test_process_wide_lock_rejects_concurrent_api_send(mail_api, store_url):
    client, clock, relay = mail_api
    configure(wait_for_close_until=None)
    entered, finish = threading.Event(), threading.Event()

    def wait_for_test(*args):
        entered.set()
        assert finish.wait(5)
        return {}

    relay.send_message.side_effect = wait_for_test
    other = FlashEmail(store_url, clock=clock, smtp_factory=lambda *a, **k: relay)
    with ThreadPoolExecutor(max_workers=1) as pool:
        running = pool.submit(other.tick)
        try:
            assert entered.wait(5)
            assert client.post(SEND, json={"mode": "now"}).status_code == 409
        finally:
            finish.set()
        assert running.result(timeout=5)["status"] == "sent"
    relay.send_message.assert_called_once()


@pytest.mark.parametrize("signed_in", [False, True])
def test_all_routes_guarded_for_lan_or_non_admin(store_url, mail_home, signed_in):
    app = create_app(store_url, auth=ON if signed_in else None)
    ip = "127.0.0.1" if signed_in else "192.0.2.1"
    with local(app, ip) as c:
        headers = {}
        if signed_in:
            add_users(store_url, "vic")
            assert login(c, "vic").status_code == 200
            headers = csrf(c)
        for method, path in [("GET", SETTINGS), ("PUT", SETTINGS), ("PUT", PASSWORD),
                             ("POST", SEND), ("GET", HISTORY)]:
            assert c.request(method, path, json={} if method != "GET" else None, headers=headers).status_code == 403


def test_all_writes_require_json_and_preview_keeps_audit_unchanged(mail_api, store_url):
    client, _, _ = mail_api
    for method, path in [("PUT", SETTINGS), ("PUT", PASSWORD), ("POST", SEND)]:
        assert client.request(method, path, data={"value": "synthetic"}).status_code == 415
    assert client.post(REPORT + "/preview", json={}).status_code == 200
    with store.connect(store_url) as con:
        assert not auth.list_audit(con, action="flash_email")
