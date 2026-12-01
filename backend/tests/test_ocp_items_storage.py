"""Full OCP contributions in PostgreSQL, using synthetic data."""

# ruff: noqa: F811 - ctx is imported as a pytest fixture
import math
from datetime import date

import psycopg
import pytest
from test_ocp_run import CASH, _fresh_process, _scan, ctx  # noqa: F401 - pytest fixtures
from test_store import _run

from desk import backup, store
from desk.orchestrator import value
from desk.publish import desk_run
from desk.settings import Settings
from desk.valuation.positions import merge, plan


def _publish(con, ctx, day):
    inputs = store.positions_for(con, day)
    p = plan(ctx, inputs)
    pos = merge(p, value(ctx, p.requests, position_ids=p.position_ids))
    rid, status, _ = desk_run.publish(con, ctx, pos, prev=None, inputs=inputs, business_date=day)
    assert status == "complete"
    block, = con.execute("SELECT data FROM run_reference WHERE run_id = %s AND kind = 'ocp'", (rid,)).fetchone()
    return rid, block["published"]["by_book"]


POLICY = "policy_id;valid_from;published;report_max_age_bd\ntest;;report_base_plus_day;1\n"


def test_publish_stores_full_items_and_keeps_the_compact_reference(store_url, ctx, tmp_path):
    day = date(2026, 10, 16)
    amounts = [(i + 1) * (-0.25 if i % 2 else 0.25) for i in range(16)]
    trades = ("trade_id;trade_version;status;trade_date;book_id;position_id;asset_class;source_instrument_id;side;"
              "amount_ccy;ccy;settle_date\n")
    for i, amount in enumerate(amounts):
        side = "buy" if amount > 0 else "sell"
        trades += f"TST-{i:02};1;live;{day};D1;D1|TST-{i:02};fx;SYNTH-FX;{side};{abs(amount)};USD;2026-10-19\n"
    cash = CASH + "ENT1;X1;USD;TEST;12.5\n"
    with store.connect(store_url) as con:
        _scan(con, tmp_path, policy=POLICY, cash=cash, more=(("trades_20261016_1100.csv", trades),))
        rid, lines = _publish(con, ctx, day)
        assert store.read_ocp_items(con, []) == []
        rows = store.read_ocp_items(con, [rid])

    line_no, line = next((i, x) for i, x in enumerate(lines) if (x["book_id"], x["ccy"]) == ("D1", "USD"))
    compact_items = [
        {"kind": "trade", "trade_id": f"TST-{i:02}", "book_id": "D1", "leg": "fx", "trade_date": day.isoformat(),
         "amount": amount, "asset": "fx", "value_date": "2026-10-19"}
        for i, amount in enumerate(amounts)
    ]
    compact = line["contributions"]["trades"]
    assert compact == {
        "items": list(reversed(compact_items[-10:])), "rest": {"count": 6, "amount": math.fsum(amounts[:-10])},
    }
    assert line["amount"] == 150_000 + math.fsum(amounts)
    assert {(r["line_no"], r["part"]) for r in rows} == {
        (i, part) for i, line in enumerate(lines) for part in line.get("contributions", {})
    }
    for i, published in enumerate(lines):
        for part, amount in published.get("parts", {}).items():
            assert math.fsum(r["amount"] for r in rows if (r["line_no"], r["part"]) == (i, part)) == amount
    details = [r for r in rows if (r["line_no"], r["part"]) == (line_no, "trades")]
    assert len(details) == 16
    compact_total = math.fsum([*(i["amount"] for i in compact["items"]), compact["rest"]["amount"]])
    assert compact_total == math.fsum(r["amount"] for r in details)
    for i, row in enumerate(details):
        pid = f"D1|TST-{i:02}"
        assert row == {"run_id": rid, "line_no": line_no, "part": "trades", "seq": i, "ref": pid, "book_id": "D1",
                       "amount": amounts[i], "item": {**compact_items[i], "position_id": pid}}
    base, = [r for r in rows if (r["line_no"], r["part"]) == (line_no, "base")]
    assert base["ref"] == str(line["set_id"])
    balance_line_no, balance_line = next(
        (i, x) for i, x in enumerate(lines) if (x["book_id"], x["ccy"]) == ("X1", "USD")
    )
    balance, = [r for r in rows if (r["line_no"], r["part"]) == (balance_line_no, "balances")]
    assert balance_line["parts"]["balances"] == balance["amount"] == 12.5
    assert balance["ref"] == balance["item"]["key"] == "CASH|X1|USD"

    settings = Settings(home=tmp_path / "home", backup_dir=tmp_path / "backups")
    dump = backup.create(settings, store_url)
    assert dump.meta["tables"]["run_ocp_item"] == len(rows)
    restored = backup.restore_check(settings, store_url, dump.path)
    assert restored["ok"], restored["problems"]
    assert restored["tables"]["run_ocp_item"] == len(rows)


@pytest.mark.parametrize(("report", "source"), [(False, "derived"), (True, "derived_stale_report")])
def test_lines_without_parts_have_no_items(store_url, ctx, tmp_path, report, source):
    with store.connect(store_url) as con:
        _scan(con, tmp_path, report=report, policy=POLICY)
        rid, lines = _publish(con, ctx, date(2026, 10, 19))
        assert any(line["source"] == source for line in lines)
        assert all("parts" not in line for line in lines)
        assert store.read_ocp_items(con, [rid]) == []


def _run_with_item(con, *, run_type="EOD", cut="eod_final", age=0):
    rid = _run(con, date(2026, 10, 16), run_type=run_type, cut=cut, status="loading")
    con.execute("INSERT INTO run_ocp_item (run_id, line_no, part, seq, amount, item)"
                " VALUES (%s, 0, 'base', 0, 5, '{\"amount\": 5}')", (rid,))
    con.execute("UPDATE run SET status = 'complete', completed_at = now() - make_interval(days => %s)"
                " WHERE run_id = %s", (age, rid))
    return rid


def test_ocp_items_are_frozen_and_follow_the_run_on_delete(store_url):
    with store.connect(store_url) as con:
        intraday = _run_with_item(con, run_type="INTRADAY", cut="intraday")
        superseded = _run_with_item(con, age=3)
        current = _run_with_item(con, age=2)
        assert len(store.read_ocp_items(con, [intraday, superseded, current])) == 3
        for sql in ("UPDATE run_ocp_item SET amount = 0", "DELETE FROM run_ocp_item"):
            with pytest.raises(psycopg.errors.RaiseException, match="frozen"):
                con.execute(f"{sql} WHERE run_id = %s", (current,))
        with pytest.raises(psycopg.errors.RaiseException, match="append-only"):
            con.execute("TRUNCATE run_ocp_item")
        con.execute("DELETE FROM run WHERE run_id = %s", (intraday,))
        assert store.read_ocp_items(con, [intraday]) == []
        assert store.prune_superseded(con, 1)["runs"] == [superseded]
        assert "run_ocp_item" in store.compact_runs(con)
        assert [r["run_id"] for r in store.read_ocp_items(con, [superseded, current])] == [current]
