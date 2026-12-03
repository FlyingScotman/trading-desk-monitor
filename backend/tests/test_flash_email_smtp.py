"""SMTP negotiation, secrecy and on-the-wire MIME, with no external mail server."""
from __future__ import annotations

import base64
import smtplib
import socket
import socketserver
import ssl
import threading
from email import policy
from email.parser import BytesParser
from unittest.mock import Mock, call

import pytest

from desk.mailer import smtp

SENDER = "desk@example.com"
TO = "desk@to.example.com"
CC = "desk@cc.example.com"
SUBJECT = "Flash PnL · закрытие"


def build():
    return smtp.build_message(from_addr=SENDER, from_name="Монитор", to=[TO], cc=[CC], subject=SUBJECT,
                              text="Письмо за рабочий день.", html="<p>Письмо за рабочий день.</p>", idstring="test")


@pytest.mark.parametrize(("security", "username", "login"), [
    ("none", None, False), ("none", "desk", False), ("starttls", None, False),
    ("starttls", "desk", True), ("ssl", "desk", True),
])
def test_smtp_modes(security, username, login, monkeypatch):
    context = object()
    tls = Mock(return_value=context)
    monkeypatch.setattr(smtp, "tls_context", tls)
    client = Mock(spec=smtplib.SMTP, **{"send_message.return_value": {CC: (550, b"refused")}})
    factory = Mock(return_value=client)
    msg = build()
    result = smtp.send_message(msg, host="smtp.example.com", port=25, security=security, from_addr=SENDER,
                               recipients=[TO, CC], username=username, password="synthetic", smtp_factory=factory)
    kwargs = {"context": context} if security == "ssl" else {}
    factory.assert_called_once_with("smtp.example.com", 25, local_hostname=socket.gethostname(), timeout=20, **kwargs)
    assert tls.call_count == (security != "none")
    expected = [call.set_debuglevel(0), call.ehlo_or_helo_if_needed()]
    if security == "starttls":
        expected += [call.starttls(context=context), call.ehlo()]
    if login:
        expected += [call.login(username, "synthetic")]
    expected += [call.send_message(msg, SENDER, [TO, CC]), call.quit(), call.close()]
    assert client.mock_calls == expected
    assert result == {"message_id": msg["Message-ID"], "bytes": len(msg.as_bytes()), "refused": [CC]}


@pytest.mark.parametrize("password", [None, ""])
def test_transport_requires_password_before_connect(password):
    factory = Mock()
    with pytest.raises(ValueError, match="Пароль SMTP не задан"):
        smtp.send_message(build(), host="smtp.example.com", port=587, security="starttls", from_addr=SENDER,
                          recipients=[TO, CC], username="desk", password=password, smtp_factory=factory)
    factory.assert_not_called()


@pytest.mark.parametrize(("error", "classification"), [
    (TimeoutError(), "transient"),
    (ConnectionRefusedError(), "transient"),
    (smtplib.SMTPServerDisconnected(), "transient"),
    (smtplib.SMTPConnectError(421, b"unavailable"), "transient"),
    (smtplib.SMTPConnectError(554, b"refused"), "permanent"),
    (smtplib.SMTPDataError(451, b"try later"), "transient"),
    (smtplib.SMTPDataError(550, b"refused"), "permanent"),
    (smtplib.SMTPSenderRefused(550, b"refused", SENDER), "permanent"),
    (smtplib.SMTPAuthenticationError(454, b"auth unavailable"), "permanent"),
    (smtplib.SMTPAuthenticationError(535, b"bad credentials"), "permanent"),
    (smtplib.SMTPRecipientsRefused({TO: (450, b"refused")}), "permanent"),
    (ssl.SSLCertVerificationError(), "permanent"),
    (ssl.SSLEOFError(), "transient"),
])
def test_classification(error, classification):
    assert smtp.classify_error(error) == classification


def test_error_sanitization():
    username, password = "desk-user", "Mark€r-'password"
    plain = smtp.auth_plain(username, password)
    encoded = [base64.b64encode(value.encode()).decode() for value in (username, password, plain)]
    raw = f"{username} {password!r} {password.encode()!r} " + " ".join(encoded + [encoded[1].rstrip("=")])
    error = smtp.sanitize_error(RuntimeError(raw + " " + "z" * 1000), secrets=(username, password, plain))
    assert error.startswith("RuntimeError: ")
    assert all(value not in error for value in (username, password, *encoded, encoded[1].rstrip("=")))
    assert len(error) == 500


def test_lost_data_reply_and_quit_failure():
    client = Mock(spec=smtplib.SMTP)
    kwargs = {"host": "smtp.example.com", "port": 25, "security": "none", "from_addr": SENDER, "recipients": [TO, CC],
              "smtp_factory": lambda *a, **k: client}
    client.send_message.side_effect = smtplib.SMTPServerDisconnected("lost the reply")
    with pytest.raises(smtp.DeliveryUncertain, match="lost the reply"):
        smtp.send_message(build(), **kwargs)
    client.close.assert_called_once()
    client.send_message.side_effect = None
    client.send_message.return_value = {}
    client.quit.side_effect = smtplib.SMTPServerDisconnected("closed after acceptance")
    assert smtp.send_message(build(), **kwargs)["refused"] == []


class SMTPHandler(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(5)
        self.wfile.write(b"220 example.com SMTP\r\n")
        for line in self.rfile:
            command = line.split(maxsplit=1)[0].upper()
            self.server.commands.append(line)
            if command == b"DATA":
                self.wfile.write(b"354 end with a dot\r\n")
                for part in self.rfile:
                    if part == b".\r\n":
                        break
                    self.server.data.extend(part[1:] if part.startswith(b"..") else part)
            elif command == b"QUIT":
                self.wfile.write(b"221 bye\r\n")
                break
            if command == self.server.disconnect_at:
                break
            self.wfile.write(b"250 example.com\r\n")


@pytest.mark.parametrize(("disconnect_at", "error"), [
    (b"MAIL", smtplib.SMTPServerDisconnected), (b"DATA", smtp.DeliveryUncertain), (None, None),
])
def test_smtp_on_a_local_socket(disconnect_at, error):
    with socketserver.TCPServer(("127.0.0.1", 0), SMTPHandler) as server:
        server.commands, server.data, server.disconnect_at = [], bytearray(), disconnect_at
        thread = threading.Thread(target=server.handle_request, daemon=True)
        thread.start()
        params = {"host": "127.0.0.1", "port": server.server_address[1], "security": "none",
                  "from_addr": SENDER, "recipients": [TO, CC], "timeout_s": 5}
        try:
            if error:
                with pytest.raises(error) as raised:
                    smtp.send_message(build(), **params)
                assert type(raised.value) is error
                assert bool(server.data) == (disconnect_at == b"DATA")
                return
            result = smtp.send_message(build(), **params)
        finally:
            thread.join(timeout=5)

    commands = [line.decode().lower().strip() for line in server.commands]
    assert commands == [f"ehlo {socket.gethostname().lower()}", f"mail from:<{SENDER}>",
                        f"rcpt to:<{TO}>", f"rcpt to:<{CC}>", "data", "quit"]
    wire = bytes(server.data)
    assert b"Subject:" in wire and b"=?utf-8?" in wire.lower()
    message = BytesParser(policy=policy.default).parsebytes(wire)
    assert message["Subject"] == SUBJECT
    assert message["From"].addresses[0].display_name == "Монитор"
    assert message["From"].addresses[0].addr_spec == SENDER
    assert message["To"].addresses[0].addr_spec == TO
    assert message["Cc"].addresses[0].addr_spec == CC
    assert message["Date"].datetime.tzinfo is not None
    assert message["Message-ID"].endswith(".test@example.com>")
    assert message["Auto-Submitted"] == "auto-generated"
    assert message["X-Auto-Response-Suppress"] == "All"
    assert message["Content-Language"] == "ru"
    assert message.get_content_type() == "multipart/alternative"
    plain, html = message.iter_parts()
    for part in (plain, html):
        assert part["Content-Transfer-Encoding"] == "quoted-printable"
        assert part.get_content_charset() == "utf-8"
        assert "Письмо за рабочий день." in part.get_content()
    assert (plain.get_content_type(), html.get_content_type()) == ("text/plain", "text/html")
    assert result == {"message_id": message["Message-ID"], "bytes": len(wire), "refused": []}
