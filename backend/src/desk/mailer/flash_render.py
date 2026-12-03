"""Pure renderers for the plain-text and Outlook versions of Flash PnL."""
from __future__ import annotations

from datetime import date, datetime
from html import escape
from itertools import zip_longest
from textwrap import wrap
from typing import Any

from .flash_settings import safe_public_url

Row = dict[str, Any]
DASH = "—"
INK, SLATE, MUTED = "#0F172A", "#334155", "#6B7280"
POSITIVE, NEGATIVE = "#15803D", "#B91C1C"
FONT = "'Segoe UI',Arial,sans-serif"
NUMERIC = "Consolas,'Courier New',monospace"
BOOK_FIELDS = ("carry", "funding", "rates", "spread", "fx", "trading", "other")
BOOK_COLUMNS = ("Книга", "PnL день", "Кэрри", "Фонд.", "Ставки", "Спред", "FX", "Сделки", "Прочее")
BOOK_WIDTHS = (94, 83, 65, 65, 65, 65, 65, 65, 65)
BOOK_NUMERIC = "font-size:11px;white-space:nowrap;"
BOOK_PARTIAL_NOTE = "* Частичный расчёт: учтены позиции, по которым фактор посчитан."
TEXT_WIDTH = 100


def esc(value: object) -> str:
    return escape(str(value), quote=True)


def _number(value: float | None, decimals: int, *, signed: bool = True) -> str:
    if value is None:
        return DASH
    magnitude = f"{abs(value):,.{decimals}f}".translate(str.maketrans(",.", " ,"))
    sign = "−" if value < 0 else "+" if signed and value > 0 else ""
    return sign + magnitude


def _money(value: float | None, *, position: bool = False, unit: bool = False) -> str:
    if value is None:
        return DASH
    scale, decimals, units = (1_000, 0, "тыс ₽") if position else (1_000_000, 2, "mm ₽")
    return _number(value / scale, decimals) + (f" {units}" if unit else "")


def _date(value: str) -> str:
    return f"{date.fromisoformat(value):%d.%m.%Y}"


def _time(value: str | None) -> str:
    return f"{datetime.fromisoformat(value):%d.%m.%Y %H:%M} МСК" if value else DASH


def subject(data: Row, *, test: bool = False) -> str:
    title = f'{data["subject_prefix"]} {_date(data["date"])}'
    if data["kind"] == "notice":
        title += " · не готов"
    else:
        title += f' · {data["cut_label"]}'
        if data["totals"]["day"] is None:
            title += " · PnL не посчитан"
        elif data["subject_include_pnl"]:
            title += " · " + _money(data["totals"]["day"], unit=True)
    return ("[ТЕСТ] " if test else "") + title.translate(str.maketrans("", "", "\r\n\0"))


def _pnl(value: float | None, *, position: bool = False, unit: bool = False, partial: bool = False) -> str:
    color = MUTED if value is None else NEGATIVE if value < 0 else POSITIVE if value > 0 else SLATE
    amount = _money(value, position=position, unit=unit) + ("*" if partial else "")
    return (f'<span style="color:{color};font-family:{NUMERIC};white-space:nowrap;">'
            f'{esc(amount)}</span>')


def _table(rows: str, *, width: str = "100%", bg: str = "#FFFFFF", style: str = "", data: bool = False) -> str:
    role = '' if data else ' role="presentation"'
    return (f'<table{role} width="{width}" cellpadding="0" cellspacing="0" border="0" bgcolor="{bg}"'
            f' style="background-color:{bg};border-collapse:collapse;font:13px/1.45 {FONT};{style}">{rows}</table>')


def _cell(value: str, *, align: str = "left", style: str = "", heading: bool = False,
          width: int | None = None, padding: str = "5px 4px") -> str:
    tag = "th" if heading else "td"
    scope = ' scope="col"' if heading else ""
    size = f' width="{width}"' if width is not None else ""
    return (f'<{tag}{scope}{size} valign="top" align="{align}" style="padding:{padding};'
            f'border-bottom:1px solid #E5E7EB;{style}">{value}</{tag}>')


def _columns(labels: tuple[str, ...], *, align: tuple[str, ...] | None = None,
             widths: tuple[int, ...] | None = None) -> str:
    sides = align or ("left",) + ("right",) * (len(labels) - 1)
    padding = "6px 4px" if widths else "5px 4px"
    style = f"color:{SLATE};" + (BOOK_NUMERIC if widths else "font-size:11px;")
    return "<tr bgcolor=\"#F1F5F9\">" + "".join(
        _cell(esc(label), align=side, style=style, heading=True, width=width, padding=padding)
        for label, side, width in zip(labels, sides, widths or (None,) * len(labels), strict=True)) + "</tr>"


def _section(label: str, body: str) -> str:
    return ('<tr><td style="padding:8px 24px 12px;">'
            f'<h2 style="margin:0 0 7px;font-size:15px;color:{INK};">{esc(label)}</h2>{body}</td></tr>')


def _small(value: str) -> str:
    return f'<span style="font-size:11px;color:{MUTED};">{esc(value)}</span>'


def _timestamp_info(data: Row) -> list[str]:
    parts = []
    basis = data["pnl_basis"]
    if basis["prev_date"]:
        parts.append(f'База PnL {_date(basis["prev_date"])}')
    if data["completed_at"]:
        parts.append(f'Прогон готов {_time(data["completed_at"])}')
    return parts


def _book_scope(data: Row) -> str:
    selected = data["selected_books"]
    return f"Выбрано книг: {len(selected)}" if selected else "Все книги"


def _header(data: Row) -> str:
    badge = data["badge"] if data["kind"] == "report" else "НЕ ГОТОВ"
    bg, color = {
        "eod_preliminary": ("#FFFBEB", "#B45309"), "intraday": ("#EFF6FF", "#1D4ED8"),
        "notice": ("#FFFBEB", "#B45309"),
    }.get(data.get("cut_type", data["kind"]), ("#F1F5F9", INK))
    caption = _date(data["date"])
    if data["kind"] == "report":
        weekdays = ("пн", "вт", "ср", "чт", "пт", "сб", "вс")
        caption += f', {weekdays[date.fromisoformat(data["date"]).weekday()]} · {_book_scope(data)}'
    row = ('<tr><td style="color:#FFFFFF;font-size:15px;font-weight:bold;">Desk Monitor · Flash PnL'
           f'<br><span style="color:#94A3B8;font-size:12px;">{esc(caption)}</span></td>'
           f'<td align="right" valign="middle"><span style="background-color:{bg};color:{color};'
           f'font-size:11px;font-weight:bold;padding:4px 8px;white-space:nowrap;">{esc(badge)}</span></td></tr>')
    return f'<tr><td bgcolor="{INK}" style="padding:14px 24px;">{_table(row, bg=INK)}</td></tr>'


def _kpis(data: Row) -> str:
    totals = data["totals"]
    carry = data["factors"]["carry"]["day"]
    net = totals["net_carry"]
    missing = totals["net_carry_missing"]
    note = ""
    if net is None and carry is not None:
        net, note = carry, "Кэрри без фондирования"
    elif net is not None and missing:
        note = f'без {missing} из {data["coverage"]["positions"]} поз.'
    cells = [("PnL за день", totals["day"], ""), ("Кэрри нетто", net, note)]
    cells.extend((k.upper(), totals[k], "частичный" if not data["periods"][k]["complete"] else "")
                 for k in ("mtd", "ytd") if totals[k] is not None)
    width = 100 // len(cells)
    row = "<tr>" + "".join(
        f'<td width="{width}%" valign="top" style="padding:7px 10px;border-right:1px solid #E5E7EB;">'
        f'{_small(label)}<br><strong style="font-size:19px;">{_pnl(value)}</strong><br>'
        f'{_small("mm ₽" if value is not None else "")}{("<br>" + _small(hint)) if hint else ""}</td>'
        for label, value, hint in cells) + "</tr>"
    meta = " · ".join(_timestamp_info(data))
    basis = data["pnl_basis"]["label"]
    basis_note = f'<p style="margin:5px 0;color:#B45309;">{esc(basis)}</p>' if basis else ""
    reason = f'<p style="margin:8px 0 0;"><strong>PnL не посчитан.</strong> {esc(data["reason"])}</p>' if data["reason"] else ""
    return (f'<tr><td style="padding:12px 24px;">{_small(meta)}{basis_note}{reason}'
            f'{_table(row, bg="#F8FAFC", style="margin-top:8px;")}</td></tr>')


def _bar(value: float | None, scale: float) -> str:
    left = right = "&nbsp;"
    if value:
        width = max(4, round(abs(value) / scale * 100))
        color = NEGATIVE if value < 0 else POSITIVE
        fill = _table(f'<tr><td width="{width}%" height="8" bgcolor="{color}"'
                      ' style="font-size:1px;line-height:8px;">&nbsp;</td></tr>', width=f"{width}%", bg=color)
        if value < 0:
            left = fill
        else:
            right = fill
    return _table(f'<tr><td width="59" align="right">{left}</td>'
                  '<td width="2" height="12" bgcolor="#CBD5E1" style="font-size:1px;">&nbsp;</td>'
                  f'<td width="59" align="left">{right}</td></tr>', width="120")


def _factor_note(f: Row) -> str:
    if f["reason"]:
        return f["reason"]
    return f'без {f["missing"]} из {f["positions"]} поз.' if f["missing"] else ""


def _funding_note(data: Row) -> list[tuple[str, float | None]]:
    totals = data["funding"]["totals"]
    return [("Всего", totals["total"]), ("В PnL позиций", totals["in_positions"]),
            ("Вне позиций", totals["book_level"])]


def _factor_rows(data: Row):
    return [f for k, f in data["factors"].items() if k != "yield_move" or data["show_yield_move"]]


def _explain(data: Row) -> str:
    factors = _factor_rows(data)
    scale = max((abs(f["day"] or 0) for f in factors), default=0)
    rows = [_columns(("Фактор", "", "День, mm ₽", "MTD, mm ₽", "Доля"))]
    for f in factors:
        note = _factor_note(f)
        rows.append("<tr>" + _cell(esc(f["label"]) + ("<br>" + _small(note) if note else ""))
                    + _cell(_bar(f["day"], scale)) + _cell(_pnl(f["day"]), align="right")
                    + _cell(_pnl(f["mtd"]), align="right")
                    + _cell(esc(_number(f["share_pct"], 1) + "%" if f["share_pct"] is not None else DASH),
                            align="right", style=f"color:{SLATE};") + "</tr>")
    t = data["totals"]
    rows.append('<tr bgcolor="#F1F5F9">' + _cell("<strong>Итого</strong>") + _cell("")
                + _cell(_pnl(t["day"]), align="right") + _cell(_pnl(t["mtd"]), align="right") + _cell("") + "</tr>")
    parts = data["carry_parts"]
    detail = ('<p style="margin:8px 0 0;">Кэрри · купон/доход ' + _pnl(parts["carry"], unit=True)
              + ' · roll-down ' + _pnl(parts["rolldown"], unit=True) + '</p>')
    if data["rates"]:
        details = " · ".join(f'{esc(r["label"])} {_pnl(r["day"], unit=True)}' for r in data["rates"])
        detail += f'<p style="margin:5px 0 0;">Ставки по кривым · {details}</p>'
    if data["funding"]["status"] == "computed":
        details = " · ".join(f"{esc(k)} {_pnl(v, unit=True)}" for k, v in _funding_note(data))
        detail += f'<p style="margin:5px 0 0;">Фондирование · {details}</p>'
    return _section("Разложение PnL", _table("".join(rows), data=True) + detail)


def _market_rows(data: Row) -> list[list[str]]:
    market = data["market"]
    rows = [[f'{r["label"]} {_number(r["value"], 2, signed=False)}%' for r in market["indices"]]]
    for c in market["curves"]:
        rows.append([c["label"], *(f"{bucket} {_number(value, 1)} б.п." for bucket, value in c["moves"].items()
                                   if value is not None)])
    fx = []
    for r in market["fx"]:
        quote = f'{r["ccy"]}/RUB {_number(r["rate"], 4, signed=False)}'
        if r["move_pct"] is not None:
            quote += f' ({_number(r["move_pct"], 2)}%)'
        if r["rate_source"]:
            quote += f' · {r["rate_source"]}'
        fx.append(quote)
    return [r for r in [*rows, fx] if r]


def _market(data: Row) -> str:
    rows = _market_rows(data)
    if not rows:
        return ""
    return _section("Рынок за день", _table("".join(
        f'<tr><td style="padding:6px 9px;color:{SLATE};">{" &nbsp;·&nbsp; ".join(map(esc, r))}</td></tr>'
        for r in rows), bg="#F8FAFC"))


def _book_values(book: Row) -> list[tuple[float | None, bool]]:
    values = [(book["day"], False)]
    for key in BOOK_FIELDS:
        value = book["factors"][key]
        values.append((value, value is not None and book["factor_missing"].get(key, 0) > 0))
    return values


def _desk_book(data: Row) -> Row:
    return {**data["totals"], "name": "Итого", "entity": None,
            "factor_missing": {k: data["factors"][k]["missing"] for k in ("carry", "funding")},
            "factors": {k: v["day"] for k, v in data["factors"].items()}}


def _book_cell(book: Row) -> str:
    name = esc(book["name"])
    if book["entity"] and book["entity"] != DASH:
        name += "<br>" + _small(book["entity"])
    if book["factors"]["yield_move"] not in (0, None):
        name += "<br>" + _small("Доходность") + " " + _pnl(book["factors"]["yield_move"])
    return name


def _books(data: Row) -> str:
    rows = [_columns(BOOK_COLUMNS, widths=BOOK_WIDTHS)]
    partial = False
    for i, b in enumerate([*data["books"], _desk_book(data)]):
        total = i == len(data["books"])
        bg = "#F1F5F9" if total else "#F9FAFB" if i % 2 else "#FFFFFF"
        style = "border-top:2px solid #0F172A;font-weight:bold;" if total else ""
        (day, _), *factors = _book_values(b)
        partial |= any(mark for _, mark in factors)
        mtd = '<br>' + _small(f'MTD {_money(b["mtd"])}') if b["mtd"] is not None else ""
        numeric = BOOK_NUMERIC + style
        rows.append(f'<tr bgcolor="{bg}">' + _cell(_book_cell(b), style=style, padding="6px 4px")
                    + _cell(_pnl(day) + mtd, align="right", style=numeric, padding="6px 4px")
                    + "".join(_cell(_pnl(v, partial=mark), align="right", style=numeric, padding="6px 4px")
                              for v, mark in factors) + "</tr>")
    return _section("Книги · mm ₽", _table("".join(rows), data=True) + (_small(BOOK_PARTIAL_NOTE) if partial else ""))


def _position_name(p: Row) -> str:
    return " · ".join(dict.fromkeys(x for x in (p["name"], p["issuer"]) if x))


def _price_move(p: Row) -> str:
    return " → ".join(_number(v, 4, signed=False) for v in p["prices"]) if p["prices"] else DASH


def _spread_move(p: Row) -> str:
    move = p["spread_change_bp"]
    return f"{_number(move, 1)} б.п." if move is not None else DASH


TOP_GROUPS = (("gainers", "▲ Лидеры дня", "Нет позиций в плюсе"),
              ("losers", "▼ Аутсайдеры дня", "Нет позиций в минусе"))


def _top(data: Row) -> str:
    top = data["top"]
    if not top["limit"]:
        return ""
    groups = []
    for key, label, empty in TOP_GROUPS:
        groups.append(f'<h3 style="margin:8px 0 4px;font-size:13px;color:{SLATE};">{esc(label)}</h3>')
        if not top[key]:
            groups.append(_small(empty))
            continue
        rows = [_columns(("Инструмент / книга", "PnL, тыс ₽", "Главный фактор", "Цена / ΔZ"))]
        for p in top[key]:
            rows.append("<tr>" + _cell(esc(_position_name(p)) + "<br>" + _small(p["book_name"]))
                        + _cell(_pnl(p["day"], position=True), align="right")
                        + _cell(esc(p["factor_label"]) + "<br>" + _pnl(p["factor_day"], position=True), align="right")
                        + _cell(esc(_price_move(p)) + '<br>' + _small(f'ΔZ {_spread_move(p)}'), align="right") + "</tr>")
        groups.append(_table("".join(rows), data=True))
    groups.append(_small(_top_count(top)))
    return _section("Главные движения", "".join(groups))


def _top_count(top: Row) -> str:
    return f'Показано {len(top["gainers"])} в плюс и {len(top["losers"])} в минус из {top["eligible"]} поз.'


def _footer_lines(data: Row) -> list[str]:
    footer = data["footer"]
    version = f'Desk Monitor v{footer["version"]}'
    if data["run"]:
        version += f' · прогон #{data["run"]["id"]}'
    return [version, f'Сформировано {_time(footer["generated_at"])}',
            "Письмо сформировано автоматически, отвечать не нужно."]


def _footer(data: Row) -> str:
    line = "<br>".join(map(esc, _footer_lines(data)))
    row = f'<tr><td valign="middle" style="font-size:11px;color:{MUTED};">{line}</td>'
    if url := safe_public_url(data["footer"]["public_url"]):
        link = (f'<tr><td bgcolor="{INK}" style="padding:7px 10px;"><a href="{esc(url)}"'
                ' style="color:#FFFFFF;font-weight:bold;font-size:11px;text-decoration:none;">'
                'Открыть в Desk Monitor →</a></td></tr>')
        row += f'<td align="right" valign="middle" width="170">{_table(link, width="170", bg=INK)}</td>'
    return ('<tr><td bgcolor="#F8FAFC" style="padding:14px 24px;border-top:1px solid #E5E7EB;">'
            + _table(row + "</tr>", bg="#F8FAFC") + "</td></tr>")


def _notice_lines(data: Row) -> list[str]:
    lines = [data["reason"]]
    if latest := data["latest_run"]:
        lines += [f'Последний прогон в мониторе · {latest["label"]} (#{latest["id"]})',
                  f'Прогон готов {_time(latest["completed_at"])}']
    return lines


def html(data: Row) -> str:
    content = _header(data)
    if data["kind"] == "notice":
        content += _section("Flash PnL не готов", "<br>".join(map(esc, _notice_lines(data))))
    else:
        content += _kpis(data) + _explain(data) + _market(data) + _books(data) + _top(data)
    if data["warnings"]:
        lines = "<br>".join("• " + esc(w) for w in data["warnings"])
        banner = ('<tr><td style="padding:10px 12px;border-left:3px solid #D97706;color:#78350F;">'
                  f'{lines}</td></tr>')
        content += _section("Замечания по качеству данных", _table(banner, bg="#FFFBEB"))
    content += _footer(data)
    card = _table(content, width="680", style="width:100%;max-width:680px;border:1px solid #E2E6EC;")
    ghost = ('<!--[if mso]><table role="presentation" width="680" align="center" cellpadding="0" cellspacing="0"'
             ' border="0"><tr><td><![endif]-->' + card + '<!--[if mso]></td></tr></table><![endif]-->')
    outer = _table('<tr><td align="center" style="padding:20px 10px 28px;">' + ghost + "</td></tr>", bg="#F4F5F7")
    return ('<!DOCTYPE html><html lang="ru" xmlns:o="urn:schemas-microsoft-com:office:office"><head>'
            '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            '<meta name="color-scheme" content="light only"><title>' + esc(subject(data)) + '</title>'
            '<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch>'
            '</o:OfficeDocumentSettings></xml><![endif]--></head>'
            f'<body style="margin:0;background-color:#F4F5F7;color:{INK};font:13px/1.45 {FONT};">'
            + outer + "</body></html>")


def _text_row(values: list[str], widths: tuple[int, ...], *, left: int = 1) -> list[str]:
    wrapped = [wrap(v, width=w, break_on_hyphens=False, break_long_words=i < left) or [""]
               for i, (v, w) in enumerate(zip(values, widths, strict=True))]
    return ["  ".join(v.ljust(w) if i < left else v.rjust(w)
                      for i, (v, w) in enumerate(zip(row, widths, strict=True))).rstrip()
            for row in zip_longest(*wrapped, fillvalue="")]


def _text_books(data: Row) -> list[str]:
    books = [*data["books"], _desk_book(data)]
    amounts = [_book_values(b) for b in books]
    cells = [[_money(v) + ("*" if mark else "") for v, mark in row] for row in amounts]
    mtd = [f'MTD {_money(b["mtd"])}' if b["mtd"] is not None else "" for b in books]
    headings = BOOK_COLUMNS[1:]
    numeric = [max(map(len, col)) for col in zip(headings, *cells, strict=True)]
    numeric[0] = max(numeric[0], *(len(s) for s in mtd))
    name_width = min(22, TEXT_WIDTH - sum(numeric) - 2 * len(numeric))
    widths = (name_width, *numeric)
    table_fits = name_width >= len(BOOK_COLUMNS[0])
    lines = ["", "Книги · mm ₽"]
    if table_fits:
        lines += _text_row(list(BOOK_COLUMNS), widths)
    for book, values, month in zip(books, cells, mtd, strict=True):
        entity = book["entity"] if book["entity"] and book["entity"] != DASH else ""
        if table_fits:
            lines += _text_row([book["name"], *values], widths)
            if entity or month:
                lines += _text_row([entity, month, *([""] * len(BOOK_FIELDS))], widths)
        else:
            lines += [book["name"], " · ".join(v for v in (entity, month) if v),
                      " · ".join(f"{label} {value}" for label, value in zip(headings, values, strict=True))]
        if (y := book["factors"]["yield_move"]) not in (0, None):
            lines.append(f'  Доходность {_money(y, unit=True)}')
    if any(mark for row in amounts for _, mark in row):
        lines.append(BOOK_PARTIAL_NOTE)
    return lines


def _text_report(data: Row) -> list[str]:
    totals = data["totals"]
    lines = [f'{data["badge"]} · {_book_scope(data)}', *_timestamp_info(data)]
    if basis := data["pnl_basis"]["label"]:
        lines.append(basis)
    lines.append("")
    lines.append("PnL за день " + _money(totals["day"], unit=True))
    if data["reason"]:
        lines.append(f'PnL не посчитан. {data["reason"]}')
    carry = data["factors"]["carry"]["day"]
    if totals["net_carry"] is None and carry is not None:
        lines.append("Кэрри без фондирования " + _money(carry, unit=True))
    else:
        note = (f' · без {totals["net_carry_missing"]} из {data["coverage"]["positions"]} поз.'
                if totals["net_carry_missing"] and totals["net_carry"] is not None else "")
        lines.append("Кэрри нетто " + _money(totals["net_carry"], unit=True) + note)
    for k in ("mtd", "ytd"):
        if totals[k] is not None:
            note = " · частичный" if not data["periods"][k]["complete"] else ""
            lines.append(k.upper() + " " + _money(totals[k], unit=True) + note)
    lines += ["", "Разложение PnL"]
    widths = (38, 17, 17, 18)
    lines += _text_row(["Фактор", "День, mm ₽", "MTD, mm ₽", "Доля"], widths)
    for f in _factor_rows(data):
        share = DASH if f["share_pct"] is None else _number(f["share_pct"], 1) + "%"
        lines += _text_row([f["label"], _money(f["day"]), _money(f["mtd"]), share], widths)
        if note := _factor_note(f):
            lines.append("  " + note)
    lines += _text_row(["Итого", _money(totals["day"]), _money(totals["mtd"]), ""], widths)
    parts = data["carry_parts"]
    lines.append(f'Кэрри · купон/доход {_money(parts["carry"], unit=True)}'
                 f' · roll-down {_money(parts["rolldown"], unit=True)}')
    if data["rates"]:
        lines += ["Ставки по кривым", *(f'  {r["label"]} {_money(r["day"], unit=True)}' for r in data["rates"])]
    if data["funding"]["status"] == "computed":
        lines += ["Фондирование", *("  " + k + " " + _money(v, unit=True) for k, v in _funding_note(data))]
    if market := _market_rows(data):
        lines += ["", "Рынок за день", *(" · ".join(r) for r in market)]
    lines += _text_books(data)
    top = data["top"]
    if top["limit"]:
        lines += ["", "Главные движения"]
        for key, label, empty in TOP_GROUPS:
            lines.append(label)
            if not top[key]:
                lines.append(empty)
                continue
            widths = (34, 12, 24, 24)
            lines += _text_row(["Инструмент / книга", "PnL, тыс ₽", "Главный фактор", "Цена / ΔZ"], widths)
            for p in top[key]:
                lines += _text_row([_position_name(p), _money(p["day"], position=True),
                                    p["factor_label"], _price_move(p)], widths)
                lines += _text_row([p["book_name"], "", _money(p["factor_day"], position=True),
                                    f'ΔZ {_spread_move(p)}'], widths)
        lines.append(_top_count(top))
    return lines


def text(data: Row) -> str:
    lines = [f'Desk Monitor · Flash PnL · {_date(data["date"])}']
    if data["kind"] == "notice":
        lines += ["Flash PnL не готов", *_notice_lines(data)]
    else:
        lines += _text_report(data)
    if data["warnings"]:
        lines += ["", "Замечания по качеству данных", *("• " + w for w in data["warnings"])]
    lines += ["", *_footer_lines(data)]
    if url := safe_public_url(data["footer"]["public_url"]):
        lines += ["Открыть в Desk Monitor →", url]
    return "\n".join(part for line in lines for part in (
        wrap(line, width=TEXT_WIDTH, break_on_hyphens=False) if len(line) > TEXT_WIDTH else [line])) + "\n"
