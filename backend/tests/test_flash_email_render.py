"""Golden email, Outlook markup and escaping with entirely synthetic report data."""
from __future__ import annotations

import math
from pathlib import Path

import pytest
from test_flash_email_data import _complete, _position, _read, _reference, _seed_run, report_runs  # noqa: F401

from desk import store
from desk.mailer import flash_render, flash_settings

GOLDEN = Path(__file__).with_name("fixtures") / "flash_email"


def test_html_and_text_golden(store_url, report_runs):  # noqa: F811
    data = _read(store_url, report_runs[0], books=["BOOK-A", "BOOK-B"], public_url="https://example.com/monitor")
    data["footer"].update(version="0.0.0", generated_at="2026-10-15T20:00:00+03:00")
    html = flash_render.html(data)
    plain = flash_render.text(data)
    assert flash_render.subject(data, test=True) == "[ТЕСТ] Flash PnL 15.10.2026 · закрытие предв. · +0,99 mm ₽"
    assert html.replace("><", ">\n<") + "\n" == (GOLDEN / "report.html").read_text(encoding="utf-8")
    assert plain == (GOLDEN / "report.txt").read_text(encoding="utf-8")


def test_books_table_reconciles_every_row_with_separate_carry_and_funding(store_url, report_runs):  # noqa: F811
    data = _read(store_url, report_runs[0])
    total = flash_render._desk_book(data)
    for book in [*data["books"], total]:
        day, *factors = flash_render._book_values(book)
        assert len(factors) == 7
        amounts = [v for v, _ in factors]
        assert amounts == [book["factors"][k] for k in ("carry", "funding", "rates", "spread", "fx", "trading", "other")]
        if day[0] is None:
            assert all(v is None for v in amounts)
        else:
            explained = math.fsum(v for v in [*amounts, book["factors"]["yield_move"]] if v is not None)
            assert explained == pytest.approx(day[0], rel=0, abs=1e-6)
    a, b = data["books"][:2]
    assert flash_render._book_values(a)[1:3] == [(1_000_000, True), (None, False)]
    assert flash_render._book_values(b)[1:3] == [(50_000, True), (-25_000, True)]
    assert flash_render._book_values(total)[1:3] == [(1_050_000, True), (-25_000, True)]
    plain = flash_render.text(data).split("Книги · mm ₽", 1)[1].split("Главные движения", 1)[0]
    assert "Кэрри" in plain and "Фонд." in plain
    assert "+1,00*" in plain and "−0,03*" in plain


def test_plain_book_columns_keep_large_amounts_on_one_line(store_url):
    with store.connect(store_url) as con:
        rid = _seed_run(con)
        _position(con, rid, "P", "BOOK-A", {"carry": 50_000, "fx_gross": -1_500_000_000})
        _complete(con, rid)
    plain = flash_render.text(_read(store_url, rid))
    books = plain.split("Книги · mm ₽", 1)[1].split("Главные движения", 1)[0]
    row = next(line for line in books.splitlines() if line.startswith("BOOK-A"))
    assert "−1 500,00" in row
    assert max(map(len, plain.splitlines())) <= 100


def test_html_escapes_all_dynamic_fields_and_validates_the_footer_link(store_url):
    hostile = "<script>&\"'"
    with store.connect(store_url) as con:
        rid = _seed_run(con, lineage={"pnl_basis": {"label": hostile}})
        _position(con, rid, "P", hostile, {"carry": 200_000}, name=hostile)
        _reference(con, rid, "books", [{"book_id": hostile, "name": hostile, "entity": hostile}])
        _reference(con, rid, "fx", [{"ccy": "EUR", "rate": 101.0, "move_pct": -1.0, "rate_source": hostile}])
        _complete(con, rid)
    url = "https://example.com/?q=" + hostile
    data = _read(store_url, rid, books=[hostile], public_url=url, subject_prefix=hostile)
    html = flash_render.html(data)
    encoded = "&lt;script&gt;&amp;&quot;&#x27;"
    assert hostile not in html and html.count(encoded) >= 7
    assert f'href="https://example.com/?q={encoded}"' in html
    assert hostile in flash_render.text(data)
    assert 'EUR/RUB 101,0000 (−1,00%)' in html
    assert 'Открыть в Desk Monitor →' in html
    for invalid in ("javascript:alert(1)", "data:text/html,test", "file:///test", "//example.com",
                    "https://", "https://example.com\r\n"):
        assert flash_settings.check_draft({"public_url": invalid})
        data["footer"]["public_url"] = invalid  # The renderer also protects its direct callers.
        assert 'href=' not in flash_render.html(data)
        assert "Открыть в Desk Monitor" not in flash_render.text(data)


def test_outlook_markup_and_size_for_thirty_books_and_forty_top_positions(store_url):
    with store.connect(store_url) as con:
        rid = _seed_run(con)
        books = [f"BOOK-{i:02}" for i in range(30)]
        _reference(con, rid, "books", [{"book_id": b, "name": b, "entity": "Организация А"} for b in books])
        for i in range(40):
            amount = (i + 1) * 103_000 * (1 if i < 20 else -1)
            _position(con, rid, f"P{i}", books[i % len(books)], {"other": amount},
                      name=f"Синтетический инструмент {i} с длинным нейтральным названием для проверки переноса")
        _complete(con, rid)
    data = _read(store_url, rid, top_n=20)
    assert len(data["books"]) == 30
    assert len(data["top"]["gainers"]) == len(data["top"]["losers"]) == 20
    html = flash_render.html(data)
    assert html.startswith('<!DOCTYPE html><html lang="ru"')
    for token in ('bgcolor="#F4F5F7"', 'width="680"', 'bgcolor="#0F172A"', 'cellpadding="0"',
                  "#15803D", "#B91C1C", "▲ Лидеры дня", "▼ Аутсайдеры дня", "MTD ", 'bgcolor="#FFFBEB"'):
        assert token in html
    for token in ("<style", "<script", "<img", "<svg", "display:flex", "display:grid", "var(--"):
        assert token not in html.lower()
    assert len(html.encode("utf-8")) < 150_000
    plain = flash_render.text(data)
    assert max(map(len, plain.splitlines())) <= 100
    assert "тыс ₽" in plain and "mm ₽" in plain
    assert "Рынок за день" not in html and "Рынок за день" not in plain
