"""Scheduler transitions against a migrated PostgreSQL database and a fake relay."""
from __future__ import annotations

import shutil
import smtplib
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from unittest.mock import Mock

import pytest
from test_flash_email_data import DAY, _complete, _position, _seed_run

from desk import settings, store
from desk.mailer import flash_delivery, flash_settings
from desk.mailer.flash_delivery import FlashEmail

DESK = "desk@example.com"
AT_SEND = datetime(2026, 10, 15, 17, tzinfo=UTC)  # 20:00 in Moscow


def configure(**changes):
    cfg = {"enabled": True, "from": DESK, "to": [DESK], "smtp": {"host": "smtp.example.com"}} | changes
    settings.update_settings_json({flash_settings.KEY: cfg})
    return cfg


def add_report(url, cut="eod_preliminary", *, pnl=True, completed_at=None):
    with store.connect(url) as con:
        rid = _seed_run(con, cut=cut)
        _position(con, rid, "BOND", "BOOK-A", {"other": 1_000_000} if pnl else None)
        if completed_at is None:
            _complete(con, rid)
        else:
            con.execute("UPDATE run SET status = 'complete', completed_at = %s WHERE run_id = %s", (completed_at, rid))
        return rid


class Clock:
    now = AT_SEND

    def __call__(self):
        return self.now


@pytest.fixture
def mail_home(tmp_path, monkeypatch):
    monkeypatch.setenv("DESK_HOME", str(tmp_path))
    monkeypatch.setenv("DESK_ENV_FILE", str(tmp_path / ".env"))
    monkeypatch.delenv(flash_settings.PASSWORD_ENV, raising=False)
    return tmp_path


@pytest.fixture
def scheduler(store_url, mail_home):
    configure()
    clock = Clock()
    relay = Mock(spec=smtplib.SMTP, **{"send_message.return_value": {}})
    service = FlashEmail(store_url, clock=clock, smtp_factory=Mock(return_value=relay))
    return service, clock, relay


def test_before_send_non_business_day_and_after_cutoff(scheduler, store_url):
    service, clock, relay = scheduler
    add_report(store_url)
    clock.now -= timedelta(minutes=1)
    assert service.tick() is None
    assert service.schedule_info()["next_at"] == AT_SEND
    clock.now = AT_SEND + timedelta(days=2)
    assert service.tick() is None  # Saturday at 20:00
    assert service.schedule_info()["next_at"] == AT_SEND + timedelta(days=4)
    clock.now = AT_SEND + timedelta(hours=3, minutes=30)
    assert service.tick() is None  # The same Thursday at 23:30, with a run still available
    assert service.schedule_info()["next_at"] == AT_SEND + timedelta(days=1)
    assert service.history()["items"] == []
    relay.send_message.assert_not_called()


def test_waits_until_close_arrives_and_restart_is_silent(scheduler, store_url):
    service, clock, relay = scheduler
    add_report(store_url, "intraday")
    assert service.tick() is None
    assert service.schedule_info() == {"next_at": AT_SEND + timedelta(hours=1), "waiting_for": "close", "last": None}

    close = add_report(store_url)
    clock.now += timedelta(minutes=1)
    result = service.tick()
    assert result["status"] == "sent"
    assert service.tick() is None
    restarted = FlashEmail(store_url, clock=clock, smtp_factory=service._smtp_factory)
    assert restarted.tick() is None
    relay.send_message.assert_called_once()
    [item] = restarted.history()["items"]
    assert (item["run_id"], item["kind"], item["report_date"], item["actor"]) == (close, "report", DAY, "scheduler")
    assert item["delivery_id"] == result["delivery_id"] and item["status"] == "sent"
    assert restarted.schedule_info()["last"] == item


@pytest.mark.parametrize("wait", ["21:00", None])
def test_intraday_fallback(scheduler, store_url, wait):
    service, clock, relay = scheduler
    configure(wait_for_close_until=wait)
    run = add_report(store_url, "intraday")
    if wait:
        clock.now += timedelta(minutes=59)
        assert service.tick() is None
        clock.now += timedelta(minutes=1)
    assert service.tick()["status"] == "sent"
    [item] = service.history()["items"]
    assert item["run_id"] == run and "внутри дня" in item["subject"]
    relay.send_message.assert_called_once()


@pytest.mark.parametrize("mode", ["notice", "skip"])
@pytest.mark.parametrize("cut", [None, "prev_close", "eod_final"])
def test_missing_pnl_sends_notice_or_skips(scheduler, store_url, mode, cut):
    service, clock, relay = scheduler
    configure(if_no_run=mode)
    if cut is not None:
        add_report(store_url, cut, pnl=False)
    clock.now += timedelta(hours=1)
    assert service.tick()["status"] == ("sent" if mode == "notice" else "skipped")
    assert service.tick() is None
    [item] = service.history()["items"]
    assert item["kind"] == "notice" and item["reason"]
    if mode == "skip":
        assert item["recipients"] == [] and item["message_id"] is None
        relay.send_message.assert_not_called()
    else:
        msg = relay.send_message.call_args.args[0]
        assert "не готов" in msg["Subject"]
        assert item["reason"] in msg.get_body(preferencelist=("plain",)).get_content().replace("\r", "")


def test_three_transient_attempts_survive_restart(scheduler, store_url):
    service, clock, relay = scheduler
    configure(wait_for_close_until=None)
    relay.send_message.side_effect = smtplib.SMTPDataError(451, b"try later")
    for attempt in range(1, 4):
        service = FlashEmail(store_url, clock=clock, smtp_factory=service._smtp_factory)
        assert service.tick()["status"] == "failed"
        row = service.history()["items"][0]
        assert row["attempt"] == attempt
        assert row["retry_at"] == (clock.now + timedelta(minutes=10) if attempt < 3 else None)
        clock.now += timedelta(minutes=9, seconds=59)
        assert service.tick() is None
        clock.now += timedelta(seconds=1)
    assert service.tick() is None and relay.send_message.call_count == 3


@pytest.mark.parametrize(("exc", "status"), [
    (smtplib.SMTPDataError(550, b"refused"), "failed"),
    (smtplib.SMTPServerDisconnected("reply lost"), "unknown"),
])
def test_no_retry_after_permanent_failure_or_uncertain_acceptance(scheduler, exc, status):
    service, clock, relay = scheduler
    configure(wait_for_close_until=None)
    relay.send_message.side_effect = exc
    assert service.tick()["status"] == status
    clock.now += timedelta(minutes=10)
    assert service.tick() is None and service.history()["items"][0]["retry_at"] is None
    relay.send_message.assert_called_once()


def test_retry_due_at_cutoff_is_not_sent(scheduler):
    service, clock, relay = scheduler
    configure(wait_for_close_until=None)
    relay.send_message.side_effect = smtplib.SMTPDataError(450, b"try later")
    clock.now += timedelta(hours=3, minutes=20)
    assert service.tick()["status"] == "failed"
    clock.now += timedelta(minutes=10)
    assert service.tick() is None
    relay.send_message.assert_called_once()


def test_scheduler_requires_password_and_resumes_when_set(scheduler, caplog):
    service, _, relay = scheduler
    configure(wait_for_close_until=None, smtp={"host": "smtp.example.com", "security": "starttls", "username": "desk"})
    assert service.tick() is None
    assert "Пароль SMTP не задан." in caplog.text
    assert service.history()["items"] == []
    relay.login.assert_not_called()
    flash_settings.write_password("synthetic")
    assert service.tick()["status"] == "sent"
    relay.login.assert_called_once_with("desk", "synthetic")


def test_stale_sending_becomes_unknown_at_more_than_fifteen_minutes(scheduler, store_url):
    service, clock, relay = scheduler
    with store.connect(store_url) as con:
        con.execute("INSERT INTO email_delivery (report, mode, kind, report_date, status, actor, created_at)"
                    " VALUES ('flash_pnl', 'scheduled', 'report', %s, 'sending', 'scheduler', %s)",
                    (DAY, clock.now - timedelta(minutes=15)))
    assert service.tick() is None and service.history()["items"][0]["status"] == "sending"
    clock.now += timedelta(seconds=1)
    assert service.tick() is None
    [item] = service.history()["items"]
    assert item["status"] == "unknown" and item["finished_at"] == clock.now and item["retry_at"] is None
    assert service.tick() is None
    relay.send_message.assert_not_called()


@pytest.mark.parametrize("first_fails", [False, True])
def test_database_claim_covers_a_race_even_when_the_first_attempt_fails_fast(
    scheduler, store_url, monkeypatch, first_fails,
):
    first, clock, relay = scheduler
    configure(wait_for_close_until=None)
    other_relay = Mock(spec=smtplib.SMTP, **{"send_message.return_value": {}})
    other = FlashEmail(store_url, clock=clock, smtp_factory=lambda *a, **k: other_relay)
    if first_fails:
        relay.send_message.side_effect = smtplib.SMTPDataError(451, b"try later")

    # The schedulers share a database and each behaves as if it has its own process lock.
    monkeypatch.setattr(flash_delivery, "_SEND_LOCK", Mock(acquire=Mock(return_value=True)))
    both_prepared = threading.Barrier(2, timeout=5)
    first_finished = threading.Event()
    original = FlashEmail._deliver

    def deliver(self, *args, **kwargs):
        both_prepared.wait()
        if self is other and first_fails:
            assert first_finished.wait(5)
        try:
            return original(self, *args, **kwargs)
        finally:
            if self is first:
                first_finished.set()

    monkeypatch.setattr(FlashEmail, "_deliver", deliver)
    with ThreadPoolExecutor(max_workers=2) as pool:
        a = pool.submit(first.tick)
        b = pool.submit(other.tick)
        outcomes = [a.result(timeout=10), b.result(timeout=10)]
    [item] = first.history()["items"]
    assert item["attempt"] == 1
    assert sum(result is not None for result in outcomes) == 1
    assert relay.send_message.call_count + other_relay.send_message.call_count == 1
    assert item["status"] == ("failed" if first_fails else "sent")


def test_render_failure_is_recorded_without_smtp_or_retry(scheduler, store_url, monkeypatch):
    service, clock, relay = scheduler
    add_report(store_url)
    monkeypatch.setattr(flash_delivery.flash_render, "html", Mock(side_effect=RuntimeError("synthetic render error")))
    result = service.tick()
    assert result["status"] == "failed" and "synthetic render error" in result["error"]
    clock.now += timedelta(minutes=15)
    assert service.tick() is None
    [item] = service.history()["items"]
    assert item["retry_at"] is None
    relay.send_message.assert_not_called()


def test_scheduler_daemon_starts_and_stops(scheduler, monkeypatch):
    service, _, _ = scheduler
    ticked = threading.Event()
    monkeypatch.setattr(service, "tick", ticked.set)
    service.start()
    try:
        service.start()
        assert ticked.wait(5)
        assert service._thread.is_alive() and service._thread.daemon
    finally:
        service.stop()
    assert not service._thread.is_alive()


def test_stop_bounds_the_wait_for_a_busy_daemon(scheduler):
    service, _, _ = scheduler
    service._thread = Mock()
    service.stop()
    service.stop()
    assert service._stop.is_set()
    service._thread.join.assert_called_once_with(timeout=5.0)


def test_upgrade_store_from_0031(pg_server, tmp_path, monkeypatch):
    database = "desk_" + uuid.uuid4().hex[:12]
    pg_server.psql(f"CREATE DATABASE {database};")
    url = pg_server.get_uri(database)
    migrations = sorted(store.MIGRATIONS.glob("*.sql"))
    migration_32 = "0032_email_delivery.sql"
    previous = [migration for migration in migrations if migration.name != migration_32]
    for migration in previous:
        shutil.copyfile(migration, tmp_path / migration.name)
    with monkeypatch.context() as patch:
        patch.setattr(store, "MIGRATIONS", tmp_path)
        assert store.migrate(url) == [migration.stem for migration in previous]
    run_id = add_report(url)
    assert store.migrate(url) == ["0032_email_delivery"]
    assert store.migrate(url) == []
    with store.connect(url) as con:
        assert con.execute("SELECT run_id FROM run").fetchone() == (run_id,)
        assert con.execute("SELECT count(*) FROM email_delivery").fetchone() == (0,)
