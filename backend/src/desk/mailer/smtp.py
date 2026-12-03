"""SMTP transport shared by email reports and alerts."""
from __future__ import annotations

import base64
import re
import smtplib
import socket
import ssl
from collections.abc import Callable, Iterable, Sequence
from contextlib import suppress
from email import policy
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from typing import Literal, TypedDict

from ..marketdata.hub import tls_context

SMTPFactory = Callable[..., smtplib.SMTP]
PASSWORD_REQUIRED = "Пароль SMTP не задан."


class SendResult(TypedDict):
    message_id: str
    bytes: int
    refused: list[str]


class DeliveryUncertain(Exception):
    """The SMTP session ended with no definite acceptance or rejection of the message."""


class _DataPhase:
    def data(self, msg: bytes | str) -> tuple[int, bytes]:
        try:
            return super().data(msg)
        except OSError as exc:
            if _data_connection_error(exc):
                raise DeliveryUncertain(str(exc)) from exc
            raise


class _SMTP(_DataPhase, smtplib.SMTP):
    pass


class _SMTP_SSL(_DataPhase, smtplib.SMTP_SSL):
    pass


def _address(value: str) -> Address:
    local, domain = value.rsplit("@", 1)
    return Address(username=local, domain=domain)


def build_message(*, from_addr: str, to: Sequence[str], subject: str, text: str, html: str,
                  cc: Sequence[str] = (), from_name: str = "", idstring: str = "") -> EmailMessage:
    sender = _address(from_addr)
    msg = EmailMessage(policy=policy.SMTP)
    # formataddr itself only accepts ASCII addr-specs. Unicode local parts use SMTPUTF8.
    msg["From"] = (formataddr((from_name, sender.addr_spec)) if sender.addr_spec.isascii()
                   else Address(from_name, sender.username, sender.domain))
    msg["To"] = tuple(map(_address, to))
    if cc:
        msg["Cc"] = tuple(map(_address, cc))
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(idstring=idstring, domain=sender.domain)
    msg["Auto-Submitted"] = "auto-generated"
    msg["X-Auto-Response-Suppress"] = "All"
    msg.set_content(text, charset="utf-8", cte="quoted-printable")
    msg.add_alternative(html, subtype="html", charset="utf-8", cte="quoted-printable")
    msg["Content-Language"] = "ru"
    return msg


def message_size(msg: EmailMessage, from_addr: str, recipients: Sequence[str]) -> int:
    """Size of the MIME message using the same SMTPUTF8 choice as smtplib."""
    utf8 = not all(addr.isascii() for addr in (from_addr, *recipients))
    return len(msg.as_bytes(policy=msg.policy.clone(utf8=True) if utf8 else msg.policy))


def send_message(msg: EmailMessage, *, host: str, port: int, security: str, from_addr: str,
                 recipients: Sequence[str], timeout_s: float = 20, username: str | None = None,
                 password: str | None = None, smtp_factory: SMTPFactory | None = None) -> SendResult:
    if security not in ("none", "starttls", "ssl"):
        raise ValueError("Неизвестный режим шифрования SMTP.")
    if username and not password:
        raise ValueError(PASSWORD_REQUIRED)
    size = message_size(msg, from_addr, recipients)
    factory = smtp_factory or (_SMTP_SSL if security == "ssl" else _SMTP)
    tls = {"context": tls_context()} if security == "ssl" else {}
    client = factory(host, port, timeout=timeout_s, local_hostname=socket.gethostname(), **tls)
    try:
        client.set_debuglevel(0)
        client.ehlo_or_helo_if_needed()
        if security == "starttls":
            client.starttls(context=tls_context())
            client.ehlo()
        if username and security != "none":
            client.login(username, password)
        try:
            refused = client.send_message(msg, _address(from_addr).addr_spec,
                                          [_address(address).addr_spec for address in recipients])
        except OSError as exc:  # SMTPException also inherits OSError
            if not isinstance(client, _DataPhase) and _data_connection_error(exc):
                # With an injected client, send_message may not expose where the connection was lost.
                raise DeliveryUncertain(str(exc)) from exc
            raise
        # A QUIT failure after acceptance carries no information about the message.
        with suppress(OSError):
            client.quit()
    finally:
        with suppress(OSError):
            client.close()
    return {"message_id": str(msg["Message-ID"]), "bytes": size,
            "refused": [address for address in recipients if _address(address).addr_spec in refused]}


def _connection_error(exc: Exception) -> bool:
    return isinstance(exc, smtplib.SMTPServerDisconnected) or (
        isinstance(exc, OSError) and not isinstance(exc, (smtplib.SMTPException, ssl.SSLError)))


def _data_connection_error(exc: Exception) -> bool:
    return _connection_error(exc) or isinstance(exc, (ssl.SSLEOFError, ssl.SSLZeroReturnError))


def classify_error(exc: Exception) -> Literal["transient", "permanent"]:
    if isinstance(exc, (smtplib.SMTPAuthenticationError, smtplib.SMTPRecipientsRefused)):
        return "permanent"
    if isinstance(exc, smtplib.SMTPResponseException):
        return "transient" if 400 <= exc.smtp_code < 500 else "permanent"
    if _data_connection_error(exc) or isinstance(exc, DeliveryUncertain):
        return "transient"
    return "permanent"


def auth_plain(username: str | None, password: str | None) -> str:
    """The cleartext payload of SMTP AUTH PLAIN, for redacting relay replies."""
    return f"\0{username or ''}\0{password or ''}"


def sanitize_error(exc: Exception, *, secrets: Iterable[str | None] = ()) -> str:
    """Scrub credential literals and common SMTP encodings before logging or storing."""
    hidden = set()
    for secret in filter(None, secrets):
        assert secret is not None
        raw = secret.encode("utf-8", errors="surrogatepass")
        encoded = base64.b64encode(raw).decode("ascii")
        hidden.update((secret, repr(secret)[1:-1], repr(raw)[2:-1], encoded, encoded.rstrip("=")))
    message = f"{type(exc).__name__}: {exc}"
    if hidden:
        pattern = "|".join(re.escape(s) for s in sorted(hidden, key=len, reverse=True))
        message = re.sub(pattern, "[…]", message)
    return message[:500]
