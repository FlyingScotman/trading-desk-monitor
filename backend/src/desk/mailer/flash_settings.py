"""Flash email defaults and validation of fields used by the preview."""
from __future__ import annotations

import math
from copy import deepcopy
from typing import Any, TypeGuard
from urllib.parse import urlsplit

KEY = "flash_email"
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
    return isinstance(value, str) and not any(c in value for c in "\r\n\0") and all(
        not 0xD800 <= ord(c) <= 0xDFFF for c in value)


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
            errors.append("Книги — список до 200 непустых строк без переводов строк и нулевого символа.")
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
            errors.append("Префикс темы — от 1 до 80 символов без переводов строк и нулевого символа.")
    if "subject_include_pnl" in draft and type(draft["subject_include_pnl"]) is not bool:
        errors.append("Показывать PnL в теме — да или нет.")
    if "public_url" in draft:
        url = draft["public_url"]
        if url != "" and not safe_public_url(url):
            errors.append("Ссылка на монитор должна начинаться с http:// или https:// и содержать имя хоста.")
    return errors
