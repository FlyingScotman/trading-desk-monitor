"""Flash PnL email scheduling, SMTP delivery and its PostgreSQL journal."""
from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from email.message import EmailMessage
from typing import Any

import psycopg
from psycopg.rows import dict_row

from .. import autopilot, settings
from ..api.runs import resolve_run, run_slice
from ..api.series_cache import SeriesCache
from ..backup import parse_time
from ..store import MSK
from . import flash_data, flash_render, flash_settings, smtp

log = logging.getLogger(__name__)
CHECK_S = 60
CUTOFF = time(*parse_time(flash_settings.CUTOFF_HHMM))
STALE = timedelta(minutes=15)
RETRY = timedelta(minutes=10)
MAX_ATTEMPTS = 3
_SEND_LOCK = threading.Lock()
_LOCK_NAMESPACE = 0x464C5348  # PostgreSQL advisory lock for one Flash PnL report date
_UNKNOWN = "Не удалось подтвердить, что почтовый сервер принял письмо."
Row = dict[str, Any]

_INSERT = """
INSERT INTO email_delivery
    (report, mode, kind, report_date, run_id, run_label, status, attempt, recipients,
     subject, message_id, bytes, reason, error, actor, created_at, finished_at)
VALUES ('flash_pnl', %(mode)s, %(kind)s, %(report_date)s, %(run_id)s, %(run_label)s, %(status)s,
        %(attempt)s, %(recipients)s, %(subject)s, %(message_id)s, %(bytes)s, %(reason)s, %(error)s,
        %(actor)s, %(created_at)s, %(finished_at)s)
ON CONFLICT (report, report_date)
    WHERE mode = 'scheduled' AND status IN ('sending', 'sent', 'skipped', 'unknown')
DO NOTHING RETURNING delivery_id
"""


class SendBusy(Exception):
    """Another thread in this process is already sending a Flash PnL email."""


class RunNotFound(Exception):
    """The explicitly requested completed run is absent."""


@dataclass
class Prepared:
    row: Row
    message: EmailMessage | None = None


def _at(day: date, hhmm: str) -> datetime:
    return datetime.combine(day, time(*parse_time(hhmm)), MSK)


def _close_wait(cfg: Row, run: Row | None, now: datetime) -> datetime | None:
    close = run and run["run_type"] == "EOD" and run["cut_type"] in ("eod_preliminary", "eod_final")
    if not close and (until := cfg["wait_for_close_until"]):
        deadline = _at(now.date(), until)
        if now < deadline:
            return deadline
    return None


def _last(con, day: date | None = None) -> Row | None:
    where, args = (" AND report_date = %s", (day,)) if day is not None else ("", ())
    return con.execute(
        "SELECT * FROM email_delivery WHERE report = 'flash_pnl' AND mode = 'scheduled'" + where
        + " ORDER BY delivery_id DESC LIMIT 1", args,
    ).fetchone()


def _due(last: Row | None, now: datetime) -> bool:
    return last is None or (
        last["status"] == "failed" and last["retry_at"] is not None
        and last["retry_at"] <= now and last["attempt"] < MAX_ATTEMPTS
    )


def _smtp_password(cfg: Row) -> str | None:
    if not cfg["smtp"]["username"]:
        return None
    try:
        password = flash_settings.read_password()
    except (OSError, UnicodeError):
        raise settings.SettingsError("Не удалось прочитать пароль SMTP.") from None
    if not password:
        raise settings.SettingsError(smtp.PASSWORD_REQUIRED)
    return password


class FlashEmail:
    """One daemon per serving app. PostgreSQL also arbitrates sends across processes."""

    def __init__(self, store_url: str, *, cache: SeriesCache | None = None,
                 clock: Callable[[], datetime] = lambda: datetime.now(MSK),
                 smtp_factory: smtp.SMTPFactory | None = None) -> None:
        self._url, self._cache, self._clock = store_url, cache, clock
        self._smtp_factory = smtp_factory
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread is None or not self._thread.is_alive():
            self._stop.clear()
            self._thread = threading.Thread(target=self._loop, name="desk-flash-email", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        if self._stop.is_set():
            return
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5.0)

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.tick()
            except Exception:
                log.exception("Планировщик Flash PnL")
            self._stop.wait(CHECK_S)

    def _now(self) -> datetime:
        return self._clock().astimezone(MSK)

    def _connect(self, *, write: bool = False) -> psycopg.Connection:
        return psycopg.connect(self._url, row_factory=dict_row, autocommit=True, connect_timeout=5,
                               options=None if write else "-c default_transaction_read_only=on")

    def tick(self) -> Row | None:
        """Check today's window, prepare a message and claim at most one scheduled send."""
        now = self._now()
        day = now.date()
        raw, error = flash_settings.read()
        cfg = flash_settings.from_doc(raw)
        if error or not cfg["enabled"] or now.time() >= CUTOFF or now < _at(day, cfg["send_time"]):
            return None
        if not autopilot.business_day(settings.load(), day) or not _SEND_LOCK.acquire(blocking=False):
            return None
        try:
            with self._connect(write=True) as con:
                con.execute(
                    "UPDATE email_delivery SET status = 'unknown', finished_at = %s, error = %s"
                    " WHERE report = 'flash_pnl' AND status = 'sending' AND created_at < %s",
                    (now, _UNKNOWN, now - STALE),
                )
                last = _last(con, day)
            if not _due(last, now):
                return None
            with self._connect() as con, con.transaction():
                con.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                run = resolve_run(con, as_of=day)
                if _close_wait(cfg, run, now):
                    return None
                try:
                    password = _smtp_password(cfg)
                except settings.SettingsError as exc:
                    log.warning("Настройки рассылки Flash PnL: %s", exc)
                    return None
                prepared = self._prepare(con, run, day, cfg, "scheduled", cfg["to"], cfg["cc"], "scheduler")
            return self._deliver(prepared, cfg, last, password=password)
        finally:
            _SEND_LOCK.release()

    def send(self, mode: str, *, run_id: int | None = None, to: list[str] | None = None,
             actor: str = "local") -> Row:
        """Send a test or a manual report synchronously."""
        if not _SEND_LOCK.acquire(blocking=False):
            raise SendBusy()
        try:
            raw, error = flash_settings.read()
            if error:
                raise settings.SettingsError(error)
            if mode not in ("test", "now"):
                raise settings.SettingsError("Режим отправки — test или now.")
            if mode == "test" and not to:
                raise settings.SettingsError("Для тестового письма нужен адрес «Кому».")
            if mode == "now" and to is not None:
                raise settings.SettingsError("Для ручной отправки используются настроенные адреса «Кому» и «Копия».")
            if errors := flash_settings.check_ready(raw or {}, test=mode == "test"):
                raise settings.SettingsError(" ".join(errors))
            cfg = flash_settings.from_doc(raw)
            recipients, cc = (to, []) if mode == "test" else (cfg["to"], cfg["cc"])
            if errors := flash_settings.check_recipients(recipients, cc, cfg["from"], cfg["allowed_domains"]):
                raise settings.SettingsError(" ".join(errors))
            password = _smtp_password(cfg)
            day = self._now().date()
            with self._connect() as con, con.transaction():
                con.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                run = resolve_run(con, as_of=day if mode == "now" else None, run_id=run_id)
                if run is None and run_id is not None:
                    raise RunNotFound()
                if run is not None:
                    day = run["business_date"]
                prepared = self._prepare(con, run, day, cfg, mode, recipients, cc, actor)
            result = self._deliver(prepared, cfg, password=password)
            assert result is not None  # the partial unique index applies only to scheduled delivery
            return result
        finally:
            _SEND_LOCK.release()

    def _prepare(self, con, run: Row | None, day: date, cfg: Row, mode: str,
                 to: list[str], cc: list[str], actor: str) -> Prepared:
        row = {
            "mode": mode, "report_date": day, "actor": actor, "run_id": run["run_id"] if run else None, "run_label": None,
            "kind": "report" if run else "notice", "status": "sending", "recipients": to + cc, "error": None,
            "reason": None, "subject": None, "message_id": None, "bytes": None,
        }
        try:
            if run is None:
                reason, data = "За эту дату нет завершённого прогона.", None
            else:
                row["run_label"] = run_slice(run)["slice"]
                data = flash_data.build(con, run, cfg, cache=self._cache)
                reason = data["reason"]
            if reason:
                row.update(kind="notice", reason=reason)
                if mode == "scheduled" and cfg["if_no_run"] == "skip":
                    row.update(status="skipped", recipients=[])
                    return Prepared(row)
                data = flash_data.build_notice(con, day, reason, cfg=cfg)
            subject = flash_render.subject(data, test=mode == "test")
            message = smtp.build_message(from_addr=cfg["from"], from_name=cfg["from_name"], to=to, cc=cc,
                                         subject=subject, text=flash_render.text(data), html=flash_render.html(data),
                                         idstring=f"flash-{day}")
            row.update(subject=subject, message_id=str(message["Message-ID"]),
                       bytes=smtp.message_size(message, cfg["from"], row["recipients"]))
            return Prepared(row, message)
        except psycopg.OperationalError:
            raise
        except Exception as exc:
            row.update(status="failed", error=smtp.sanitize_error(exc))
            log.exception("Сборка письма Flash PnL за %s, прогон %s", day, row["run_id"])
            return Prepared(row)

    def _claim(self, con, row: Row, previous: Row | None) -> int | None:
        if row["mode"] != "scheduled":
            return con.execute(_INSERT, row).fetchone()["delivery_id"]
        day = row["report_date"]
        # A failed attempt leaves the partial index. Serialize the recheck with the insert so that a process
        # that built the same attempt cannot claim it after a fast failure in another process.
        with con.transaction():
            con.execute("SET TRANSACTION ISOLATION LEVEL READ COMMITTED")
            con.execute("SELECT pg_advisory_xact_lock(%s, %s)", (_LOCK_NAMESPACE, day.toordinal()))
            last = _last(con, day)
            now = self._now()
            if self._stop.is_set() or now.date() != day or now.time() >= CUTOFF or last != previous or not _due(last, now):
                return None
            row["created_at"] = now
            if row["finished_at"] is not None:
                row["finished_at"] = now
            claimed = con.execute(_INSERT, row).fetchone()
            return claimed["delivery_id"] if claimed else None

    def _deliver(self, prepared: Prepared, cfg: Row, previous: Row | None = None, *,
                 password: str | None) -> Row | None:
        row, message = prepared.row, prepared.message
        now = self._now()
        row.update(attempt=1 if previous is None else previous["attempt"] + 1,
                   created_at=now, finished_at=now if message is None else None)
        with self._connect(write=True) as con:
            delivery_id = self._claim(con, row, previous)
            if delivery_id is None:
                return None
            status, error, refused = row["status"], row["error"], []
            if message is not None:
                status, error, refused = self._transmit(con, delivery_id, row, message, cfg, password)
        return {"status": status, "delivery_id": delivery_id, "message_id": row["message_id"],
                "refused": refused, "error": error}

    def _transmit(self, con, delivery_id: int, row: Row, message: EmailMessage,
                  cfg: Row, password: str | None) -> tuple[str, str | None, list[str]]:
        user = cfg["smtp"]["username"]
        error = retry_at = None
        refused = []
        status = "sent"
        try:
            result = smtp.send_message(message, **cfg["smtp"], password=password, from_addr=cfg["from"],
                                       recipients=row["recipients"], smtp_factory=self._smtp_factory)
            refused = result["refused"]
        except Exception as exc:  # noqa: BLE001 - reply and auth errors must never reach an unsanitized exception log
            status = "unknown" if isinstance(exc, smtp.DeliveryUncertain) else "failed"
            plain_auth = smtp.auth_plain(user, password) if user else None
            error = smtp.sanitize_error(
                exc, secrets=(user, password, plain_auth, cfg["from"], *row["recipients"]),
            )
            if (status == "failed" and row["mode"] == "scheduled" and row["attempt"] < MAX_ATTEMPTS
                    and smtp.classify_error(exc) == "transient"):
                retry_at = self._now() + RETRY
        if not con.execute(
            "UPDATE email_delivery SET status = %s, refused = %s, error = %s, retry_at = %s, finished_at = %s"
            " WHERE delivery_id = %s AND status = 'sending'",
            (status, refused, error, retry_at, self._now(), delivery_id),
        ).rowcount:
            status, error = "unknown", _UNKNOWN
        log.log(logging.WARNING if error else logging.INFO, "Flash PnL %s, прогон %s, адресов %s, байт %s: %s%s",
                row["report_date"], row["run_id"], len(row["recipients"]), row["bytes"], status,
                f" ({error})" if error else "")
        return status, error, refused

    def schedule_info(self, *, password_set: bool | None = None) -> Row:
        raw, error = flash_settings.read()
        cfg, now = flash_settings.from_doc(raw), self._now()
        day = now.date()
        info: Row = {"next_at": None, "waiting_for": None, "last": None}
        with self._connect() as con:
            last = info["last"] = _last(con)
            if error or not cfg["enabled"]:
                return info
            if cfg["smtp"]["username"] and not (
                password_set if password_set is not None else flash_settings.password_status()["password_set"]
            ):
                return info
            st = settings.load()
            if now.time() < CUTOFF and autopilot.business_day(st, day):
                today = last if last and last["report_date"] == day else _last(con, day)
                if today is None or _due(today, now):
                    send_at = _at(day, cfg["send_time"])
                    if now < send_at:
                        info["next_at"] = send_at
                        return info
                    deadline = _close_wait(cfg, resolve_run(con, as_of=day), now)
                    if deadline:
                        info["waiting_for"] = "close"
                        info["next_at"] = deadline
                        return info
                    else:
                        info["next_at"] = now
                        return info
                if (today and today["status"] == "failed" and today["attempt"] < MAX_ATTEMPTS
                        and (retry := today["retry_at"]) and now < retry < datetime.combine(day, CUTOFF, MSK)):
                    info["next_at"] = retry
                    return info
        day += timedelta(days=1)
        while not autopilot.business_day(st, day):
            day += timedelta(days=1)
        info["next_at"] = _at(day, cfg["send_time"])
        return info

    def history(self, limit: int = 30) -> Row:
        with self._connect() as con, con.transaction():
            con.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            items = con.execute(
                "SELECT * FROM email_delivery WHERE report = 'flash_pnl'"
                " ORDER BY created_at DESC, delivery_id DESC LIMIT %s", (limit,),
            ).fetchall()
            sent = con.execute(
                "SELECT run_id, report_date, created_at FROM email_delivery"
                " WHERE report = 'flash_pnl' AND status = 'sent' AND mode <> 'test'"
                " ORDER BY created_at DESC, delivery_id DESC LIMIT 1",
            ).fetchone()
            newer = None
            if (sent and (run := resolve_run(con, as_of=sent["report_date"])) and run["run_id"] != sent["run_id"]
                    and run["completed_at"] and run["completed_at"] > sent["created_at"]):
                newer = {"run_id": run["run_id"], "report_date": run["business_date"],
                         "run_label": run_slice(run)["slice"], "completed_at": run["completed_at"]}
        return {"items": items, "newer_run": newer}
