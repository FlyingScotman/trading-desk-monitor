"""Flash email settings, validation and on-demand SMTP password access."""
from __future__ import annotations

import math
import os
import re
from copy import deepcopy
from ipaddress import ip_address
from pathlib import Path
from typing import Any, TypeGuard
from unicodedata import category
from urllib.parse import urlsplit

KEY = "flash_email"
PASSWORD_FILE = "smtp_password"
PASSWORD_ENV = "DESK_SMTP_PASSWORD"
PASSWORD_ROUTE = "/api/v1/settings/flash-email/password"
CUTOFF_HHMM = "23:30"
EMAIL_RE = re.compile(r'[^@\s<>,;"()\[\]\x00-\x1f\x7f]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+')
HOST_RE = re.compile(r"[A-Za-z0-9.-]{1,253}")
DEFAULTS = {
    "enabled": False,
    "send_time": "20:00",
    "wait_for_close_until": "21:00",
    "if_no_run": "notice",
    "to": ["desk@example.com"],
    "cc": [],
    "from": "desk-monitor@example.com",
    "from_name": "Desk Monitor",
    "allowed_domains": [],
    "subject_prefix": "Flash PnL",
    "subject_include_pnl": True,
    "books": [],
    "top_n": 5,
    "min_abs_pnl_rub": 0,
    "public_url": "",
    "smtp": {"host": "smtp.example.com", "port": 25, "security": "none", "username": None, "timeout_s": 20},
}
PREVIEW_FIELDS = ("books", "top_n", "min_abs_pnl_rub", "subject_prefix", "subject_include_pnl", "public_url")


def _safe_string(value: object) -> TypeGuard[str]:
    return isinstance(value, str) and all(category(c) not in ("Cc", "Cs", "Zl", "Zp") for c in value)


def safe_public_url(value: object) -> str:
    """A URL that can be used as an email link, or an empty string."""
    if not _safe_string(value) or not value.lower().startswith(("http://", "https://")):
        return ""
    if any(c.isspace() or ord(c) < 32 or ord(c) == 127 or c == "\\" for c in value):
        return ""
    try:
        parts = urlsplit(value)
        return value if parts.hostname and (parts.port is None or parts.port > 0) else ""
    except ValueError:
        return ""


def from_doc(doc: object) -> dict[str, Any]:
    """Overlay the stored flash_email section on independent copies of the defaults."""
    stored = doc if isinstance(doc, dict) else {}
    cfg = deepcopy(DEFAULTS)
    cfg.update({k: deepcopy(stored[k]) for k in cfg if k != "smtp" and k in stored})
    smtp = stored.get("smtp")
    if isinstance(smtp, dict):
        cfg["smtp"].update({k: deepcopy(smtp[k]) for k in DEFAULTS["smtp"] if k in smtp})
    return cfg


def check_draft(draft: object) -> list[str]:
    """Validate presentation overrides. Other fields, including SMTP, are ignored."""
    if not isinstance(draft, dict):
        return ["Черновик письма должен быть объектом JSON."]
    errors = []
    if "books" in draft:
        books = draft["books"]
        if not isinstance(books, list) or len(books) > 200 or any(not _safe_string(b) or not b for b in books):
            errors.append("Книги — список до 200 непустых строк без управляющих символов и переводов строк.")
    if "top_n" in draft:
        n = draft["top_n"]
        if type(n) is not int or not 0 <= n <= 20:
            errors.append("Размер топа — целое число от 0 до 20.")
    if "min_abs_pnl_rub" in draft:
        minimum = draft["min_abs_pnl_rub"]
        if (type(minimum) not in (int, float) or minimum < 0
                or (isinstance(minimum, float) and not math.isfinite(minimum))):
            errors.append("Порог PnL — конечное число от 0 рублей.")
    if "subject_prefix" in draft:
        prefix = draft["subject_prefix"]
        if not _safe_string(prefix) or not prefix.strip() or len(prefix) > 80:
            errors.append("Префикс темы — от 1 до 80 символов без управляющих символов и переводов строк.")
    if "subject_include_pnl" in draft and type(draft["subject_include_pnl"]) is not bool:
        errors.append("Показывать PnL в теме — да или нет.")
    if "public_url" in draft:
        url = draft["public_url"]
        if url != "" and not safe_public_url(url):
            errors.append("Ссылка на монитор должна начинаться с http:// или https:// и содержать имя хоста.")
    return errors


def _password_key(value: object) -> bool:
    if isinstance(value, dict):
        return "password" in value or any(_password_key(v) for v in value.values())
    return isinstance(value, list) and any(_password_key(v) for v in value)


def _email(value: object) -> TypeGuard[str]:
    return _safe_string(value) and len(value) <= 254 and EMAIL_RE.fullmatch(value) is not None


def check_recipients(to: object, cc: object, sender: str, domains: list[str]) -> list[str]:
    if not isinstance(to, list) or not isinstance(cc, list):
        return ["«Кому» и «Копия» должны быть списками адресов."]
    recipients = to + cc
    if len(recipients) > 20:
        return ["Всего в «Кому» и «Копия» может быть не больше 20 адресов."]
    if not all(_email(address) for address in recipients):
        return ["В «Кому» и «Копия» нужны адреса без имён длиной до 254 символов."]
    if len({address.casefold() for address in recipients}) != len(recipients):
        return ["Адреса в «Кому» и «Копия» не должны повторяться."]
    allowed = [domain.lower().rstrip(".") for domain in domains]
    if not allowed and sender:
        allowed = [sender.rsplit("@", 1)[-1].lower()]
    for address in recipients:
        domain = address.rsplit("@", 1)[-1].lower()
        if not any(domain == base or domain.endswith("." + base) for base in allowed):
            return ["Адрес получателя должен быть в разрешённом домене или его поддомене."]
    return []


def _domain(value: object) -> bool:
    return _safe_string(value) and len(value) <= 253 and all(
        re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", label)
        for label in value.rstrip(".").split(".")
    ) and not value.endswith("..")


def _host(value: object) -> bool:
    if not _safe_string(value):
        return False
    if HOST_RE.fullmatch(value) and _domain(value):
        return True
    if "%" in value:  # an IPv6 scope can contain arbitrary text in ipaddress
        return False
    try:
        ip_address(value)
    except ValueError:
        return False
    return True


def _check_smtp(cfg: dict[str, Any]) -> list[str]:
    errors = []
    if cfg["host"] != "" and not _host(cfg["host"]):
        errors.append("Сервер SMTP — имя хоста, IPv4 или IPv6 без схемы, порта и пробелов.")
    if type(cfg["port"]) is not int or not 1 <= cfg["port"] <= 65535:
        errors.append("Порт SMTP — целое число от 1 до 65535.")
    if cfg["security"] not in ("none", "starttls", "ssl"):
        errors.append("Шифрование SMTP — none, starttls или ssl.")
    user = cfg["username"]
    if user is not None and (not _safe_string(user) or len(user) > 256 or (user and not user.isprintable())):
        errors.append("Логин SMTP — до 256 печатных символов.")
    if user and cfg["security"] == "none":
        errors.append("Логин SMTP разрешён только с STARTTLS или SSL.")
    timeout = cfg["timeout_s"]
    if type(timeout) not in (int, float) or not 5 <= timeout <= 120:
        errors.append("Таймаут SMTP — от 5 до 120 секунд.")
    return errors


def _check_times(cfg: dict[str, Any]) -> list[str]:
    from ..backup import parse_time
    from ..settings import SettingsError

    cutoff = parse_time(CUTOFF_HHMM)
    times = {}
    errors = []
    for key, label in (("send_time", "Время отправки"), ("wait_for_close_until", "Срок ожидания закрытия")):
        value = cfg[key]
        if value is None and key == "wait_for_close_until":
            continue
        try:
            if not _safe_string(value):
                raise SettingsError()
            times[key] = parse_time(value)
        except SettingsError:
            errors.append(f"{label} — в формате ЧЧ:ММ.")
        else:
            if times[key] >= cutoff:
                errors.append(f"{label} — строго раньше {CUTOFF_HHMM} МСК.")
    if len(times) == 2 and times["wait_for_close_until"] <= times["send_time"]:
        errors.append("Срок ожидания закрытия должен быть позже времени отправки.")
    return errors


def check(raw: object) -> list[str]:
    """Validate a stored section. Missing fields take the same defaults as the preview."""
    if _password_key(raw):
        return [f"Пароль SMTP — отдельный секрет. Используйте PUT {PASSWORD_ROUTE}."]
    if raw is None:
        return []
    if not isinstance(raw, dict):
        return ["Настройки рассылки должны быть объектом JSON."]
    smtp = raw.get("smtp", {})
    if not isinstance(smtp, dict):
        return ["Настройки SMTP должны быть объектом JSON."]
    if raw.keys() - DEFAULTS.keys() or smtp.keys() - DEFAULTS["smtp"].keys():
        return ["В настройках рассылки есть неизвестные поля."]

    cfg = from_doc(raw)
    errors = check_draft(cfg) + _check_times(cfg) + _check_smtp(cfg["smtp"])
    if type(cfg["enabled"]) is not bool:
        errors.append("Включить рассылку — да или нет.")
    if cfg["if_no_run"] not in ("notice", "skip"):
        errors.append("Если прогона нет, выберите notice или skip.")
    sender, name, domains = cfg["from"], cfg["from_name"], cfg["allowed_domains"]
    if not _safe_string(name) or len(name) > 64:
        errors.append("Имя отправителя — до 64 символов без управляющих символов и переводов строк.")
    if sender != "" and not _email(sender):
        errors.append("«От кого» — адрес без имени длиной до 254 символов.")
    elif not isinstance(domains, list) or not all(_domain(domain) for domain in domains):
        errors.append("Разрешённые домены — список имён доменов без схемы, порта и пробелов.")
    else:
        errors.extend(check_recipients(cfg["to"], cfg["cc"], sender, domains))
    if cfg["enabled"] is True:
        errors.extend(check_ready(raw))
    return errors


def check_ready(raw: dict[str, Any], *, test: bool = False) -> list[str]:
    """The example defaults describe the form. Sending needs explicitly configured addresses and server."""
    if not raw.get("smtp", {}).get("host") or not raw.get("from"):
        return ["Для отправки заполните сервер SMTP и адрес «От кого»."]
    if not test and not raw.get("to"):
        return ["Для отправки заполните хотя бы один адрес «Кому»."]
    return []


def read() -> tuple[dict[str, Any] | None, str | None]:
    """Return the stored section only if safe to use and expose through the settings API."""
    from ..settings import SettingsError, read_settings_json

    try:
        raw = read_settings_json().get(KEY)
    except SettingsError:
        return None, "Не удалось прочитать настройки письма."
    errors = check(raw)
    return (None, " ".join(errors)) if errors else (raw, None)


def _password_env() -> str | None:
    from ..settings import _env_file, read_env_file

    if value := os.environ.get(PASSWORD_ENV):
        return value
    env_file = _env_file(os.environ)
    return read_env_file(env_file).get(PASSWORD_ENV) if env_file.is_file() else None


def _password_path(home: Path | None) -> Path:
    from ..settings import desk_home

    return (home or desk_home()) / PASSWORD_FILE


def read_password(home: Path | None = None) -> str | None:
    if value := _password_env():
        return value
    try:
        return _password_path(home).read_text(encoding="utf-8-sig").rstrip("\r\n") or None
    except FileNotFoundError:
        return None


def password_status(home: Path | None = None) -> dict[str, str | bool]:
    if _password_env():
        return {"password_set": True, "password_source": "env"}
    path = _password_path(home)
    try:
        present = path.stat().st_size > 0
    except FileNotFoundError:
        present = False
    return {"password_set": present, "password_source": "file" if present else "not set"}


def write_password(password: str | None, home: Path | None = None) -> None:
    from ..settings import SettingsError, atomic_write_text

    if password is not None and (not _safe_string(password) or (password and not password.isprintable())):
        raise SettingsError("Пароль SMTP должен быть одной строкой печатных символов.")
    path = _password_path(home)
    if password:
        atomic_write_text(path, password + "\n", private=True)
    else:
        path.unlink(missing_ok=True)
