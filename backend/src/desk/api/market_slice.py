"""Published market references for the selected run and its comparison dates."""

from __future__ import annotations

from bisect import bisect_right
from datetime import date
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import Response
from rub_fixed_income import RISK_BUCKETS, RISK_PILLARS

from ..backfill import same_logic
from ..curves.fx import points_source_family
from ..store import slice_label
from . import runs
from .app import ApiError, Con, run_missing
from .market_history import PERIODS, _json, period_targets

router = APIRouter()

# Only the two compared runs return their full curve inputs. Other slots need just their chart diagnostics.
_METADATA_SQL = """
WITH selected AS (
    SELECT run_id, lineage, run_id = ANY(%s) AS with_inputs FROM run WHERE run_id = ANY(%s)
)
SELECT run_id, lineage->>'logic_version' AS logic, lineage->'market_close' AS market_close,
       lineage->>'market_business_date' AS market_business_date,
       CASE WHEN with_inputs THEN lineage->'fx' END AS fx,
       CASE WHEN with_inputs THEN lineage->'rates' END AS rates,
       lineage->'rates'->'status' AS rates_status,
       lineage->'rates'->>'curve_error' AS curve_error,
       lineage->'rates'->>'key_rate_error' AS key_rate_error,
       CASE WHEN NOT with_inputs THEN (
           SELECT jsonb_object_agg(cid, jsonb_build_object(
               'last_node', info->'last_node', 'status', info->'status', 'error', info->'error',
               'proxy', info->'proxy', 'stale', info->'stale', 'stale_reasons', info->'stale_reasons',
               'negative_tail_forward', info->'negative_tail_forward', 'provisional', info->'provisional',
               'points_source', info->'points_source', 'fx_input_group', jsonb_build_object(
                   'status', info->'fx_input_group'->'status')
           ))
           FROM (
               SELECT key, value FROM jsonb_each(NULLIF(lineage->'fx'->'curves', 'null'))
               UNION ALL
               SELECT field, value FROM (VALUES
                   ('ruonia_ois', lineage->'rates'->'ruonia_ois'),
                   ('key_rate', lineage->'rates'->'key_rate')
               ) AS rates(field, value) WHERE NULLIF(value, 'null') IS NOT NULL
           ) AS c(cid, info)
       ) END AS diagnostics
FROM selected
"""

_RATE_KEYS = (("RUB RUONIA", "ruonia_ois", "ruonia_ois", "curve_error"),
              ("RUB KEY", "key_rate", "key_rate_swap", "key_rate_error"))
_BUCKET_DAYS = tuple(max(1, round(t * 365.25)) for t in RISK_PILLARS)
Row = dict[str, Any]


def _comparison(vs: str | None) -> tuple[str, date | None]:
    if vs is None or vs in PERIODS:
        return vs or "1D", None
    try:
        day = date.fromisoformat(vs)
        if day.isoformat() == vs:
            return "vs", day
    except ValueError:
        pass
    raise ApiError(422, "invalid_parameter", "vs: expected 1D, 1W, 1M, 3M, YTD or a date YYYY-MM-DD")


def _date_entry(row: Row) -> Row:
    return {"date": row["business_date"].isoformat(), "runId": row["run_id"],
            "label": slice_label(row["business_date"], row["cut_type"], row["cut_ts"], row["run_type"],
                                 row["market_close"]),
            "logic": row["logic"]}


def _slot(requested: date, row: Row | None, metadata: dict[int, Row]) -> Row:
    slot: Row = {"requested": requested.isoformat(), "date": None, "runId": None}
    if row is None:
        slot["why"] = f"нет прогона на {requested:%d.%m.%Y} или раньше"
        return slot
    day = row["business_date"]
    meta = metadata.get(row["run_id"], {})
    header = runs.run_slice(row | {"lineage": meta})
    slot.update(date=day.isoformat(), runId=row["run_id"], label=header["slice"],
                marketDate=header["marketDate"], logic=meta.get("logic"))
    if day != requested:
        slot["why"] = f"нет прогона за {requested:%d.%m.%Y} — показан {day:%d.%m.%Y}"
    return slot


def _curve_info(meta: Row) -> Row:
    """Map the rates datasets and FX lineage to the published curve IDs."""
    fx = meta.get("fx") or {}
    rates = meta.get("rates") or {}
    info = dict(fx.get("curves") or meta.get("diagnostics") or {})
    spots = fx.get("spots") or {}
    for cid, details in info.items():
        if cid.endswith(" FX") or "spot" in details:
            legacy_spot = spots.get(cid.removesuffix(" FX"))
            spot = details.get("spot", legacy_spot)
            info[cid] = {**details, "spot": spot if isinstance(spot, dict) else None}
            if isinstance(legacy_spot, str):
                info[cid]["spotText"] = legacy_spot
    for cid, field, dataset, error_key in _RATE_KEYS:
        details = rates.get(field) or info.pop(field, None)
        status = (meta.get("rates_status") or {}).get(dataset)
        if details or status:
            info[cid] = dict(details or {})
            if status and status != "ok":
                info[cid].update(status=status, error=meta.get(error_key))
    return info


def _points(curve: Row) -> list[float | None] | None:
    by_bucket = {p["bucket"]: p.get("rate") for p in curve.get("points") or []
                 if isinstance(p, dict) and p.get("bucket")}
    pts = [float(v) if (v := by_bucket.get(bucket)) is not None else None for bucket in RISK_BUCKETS]
    return pts if any(v is not None for v in pts) else None


def _flags(info: Row, day: date | None, pts: list[float | None] | None) -> list[str]:
    flags = [key for key in ("proxy", "stale", "negative_tail_forward", "provisional") if info.get(key)]
    if info.get("stale_reasons") and "stale" not in flags:
        flags.append("stale")
    if (source := info.get("points_source")):
        flags.append(f"points_source:{source}")
    if (group := (info.get("fx_input_group") or {}).get("status")):
        flags.append(f"fx_input_group:{group}")
    if day and pts and (last := info.get("last_node")):
        last_days = (date.fromisoformat(last) - day).days
        if any(value is not None and days > last_days for value, days in zip(pts, _BUCKET_DAYS, strict=True)):
            flags.append("extrapolated_beyond_last_node")
    return flags


def _curves(slots: dict[str, Row], refs: dict[int, Row], info_by_run: dict[int, Row]) -> dict[str, Row]:
    published = {rid: {c["curve_id"]: c for c in ref.get("curves") or []
                       if isinstance(c, dict) and c.get("curve_id")} for rid, ref in refs.items()}
    # Prefer the anchor's descriptors and keep curves published only on older comparison dates.
    descriptors: dict[str, Row] = {}
    for curves in published.values():
        for cid, curve in curves.items():
            descriptors.setdefault(cid, curve)
    days = {key: date.fromisoformat(slot["marketDate"] or slot["date"])
            for key, slot in slots.items() if slot["runId"] is not None}
    out = {}
    for cid, curve in descriptors.items():
        entry = out[cid] = {"name": curve.get("name") or cid, "ccy": curve.get("ccy"), "kind": curve.get("kind"),
                            "measure": "zero_annual_from_bd", "pts": {}, "status": {}, "lastNode": {}, "flags": {}}
        for key, slot in slots.items():
            rid = slot["runId"]
            info = info_by_run.get(rid, {}).get(cid) or {}
            pts = _points(published.get(rid, {}).get(cid, {}))
            entry["pts"][key] = pts
            entry["status"][key] = "no_run" if rid is None else ("absent" if pts is None else "ok")
            entry["lastNode"][key] = info.get("last_node")
            entry["flags"][key] = _flags(info, days.get(key), pts)
            if (status := info.get("status")) and status != "ok":
                entry.setdefault("errors", {})[key] = info.get("error") or status
    return out


def _notes(slots: dict[str, Row], cmp_slot: str, inputs: dict[str, Row | None]) -> list[str]:
    anchor, cmp = slots["asOf"], slots[cmp_slot]
    notes = [cmp["why"]] if "why" in cmp else []
    if anchor["logic"] and cmp.get("logic") and not same_logic(anchor["logic"], cmp["logic"]):
        notes.append(f"разные версии расчёта: {anchor['date']} — {anchor['logic']}, {cmp['date']} — {cmp['logic']}")
    current_inputs, prior_inputs = inputs["asOf"] or {}, inputs["cmp"] or {}
    for cid, info in current_inputs.items():
        source = (info or {}).get("points_source")
        previous = (prior_inputs.get(cid) or {}).get("points_source")
        if source and previous and points_source_family(source) != points_source_family(previous):
            notes.append(f"{cid}: смена points_source ({previous} → {source})")
    for slot, details in ((anchor, current_inputs), (cmp, prior_inputs)):
        if slot["runId"] is None:
            continue
        if not any(details.values()):
            note = f"прогон {slot['date']}: входы кривых не сохранены"
        elif not any(info and ("nodes" in info or "quotes" in info) for info in details.values()):
            note = f"прогон {slot['date']}: история расчёта без подробных котировок и узлов"
        else:
            continue
        if note not in notes:
            notes.append(note)
    return notes


@router.get("/api/v1/history/market/slice")
def history_market_slice(con: Con, request: Request, run_id: int | None = None, as_of: date | None = None,
                         vs: str | None = None) -> Response:
    cmp_slot, custom = _comparison(vs)
    anchor = runs.resolve_run(con, as_of, run_id, with_dates=True)
    if anchor is None:
        raise run_missing(run_id)

    day = anchor["business_date"]
    if custom is not None and custom > day:
        raise ApiError(422, "invalid_parameter", f"vs: дата сравнения {custom} позже даты прогона {day}")
    market_date = (anchor["market_close"] or {}).get("date") or anchor["market_business_date"]
    targets = period_targets(date.fromisoformat(market_date) if market_date else day)
    if custom is not None:
        targets["vs"] = custom
    catalogue = anchor["dates"]
    ascending = catalogue[::-1]
    days = [row["business_date"] for row in ascending]
    selected: dict[str, Row | None] = {"asOf": anchor}
    for key, target in targets.items():
        i = bisect_right(days, target)
        selected[key] = ascending[i - 1] if i else None

    ids = list(dict.fromkeys(row["run_id"] for row in selected.values() if row is not None))
    cmp = selected[cmp_slot]
    compared = {"asOf": anchor["run_id"], "cmp": cmp["run_id"] if cmp is not None else None}
    input_ids = list(dict.fromkeys(rid for rid in compared.values() if rid is not None))
    metadata = {r["run_id"]: r for r in con.execute(_METADATA_SQL, (input_ids, ids))}
    refs: dict[int, Row] = {rid: {} for rid in ids}
    for r in con.execute("SELECT run_id, kind, data FROM run_reference"
                         " WHERE run_id = ANY(%s) AND kind = ANY('{curves,fx,indices}')", (ids,)):
        refs[r["run_id"]][r["kind"]] = r["data"]

    slots = {key: _slot(target, selected[key], metadata) for key, target in {"asOf": day, **targets}.items()}
    info_by_run = {rid: _curve_info(meta) for rid, meta in metadata.items()}
    curves = _curves(slots, refs, info_by_run)
    inputs: dict[str, Row | None] = {}
    for key, rid in compared.items():
        inputs[key] = None
        if rid is not None and (meta := metadata.get(rid)) and (meta["fx"] is not None or meta["rates"] is not None):
            inputs[key] = {cid: info_by_run[rid].get(cid) for cid in curves}
    market = {key: {kind: refs.get(rid, {}).get(kind) or [] for kind in ("fx", "indices")}
              for key, rid in compared.items()}
    return _json(request, {
        "runId": anchor["run_id"], "asOf": day.isoformat(),
        "dates": [_date_entry(row) for row in catalogue],
        "pillars": list(RISK_PILLARS), "buckets": list(RISK_BUCKETS), "periodOrder": list(targets),
        "cmpSlot": cmp_slot, "slots": slots, "curves": curves, "inputs": inputs, "slice": market,
        "notes": _notes(slots, cmp_slot, inputs),
    })
