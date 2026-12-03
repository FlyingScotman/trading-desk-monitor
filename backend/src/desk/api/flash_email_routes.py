"""Read-only local preview of a Flash PnL email."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, Request

from ..mailer import flash_data, flash_render, flash_settings
from ..settings import SettingsError, read_settings_json
from ..store import MSK
from .app import RUN_NOT_FOUND, ApiError, Con, run_missing
from .runs import resolve_run
from .settings_routes import JsonBody, local_only

router = APIRouter(dependencies=[Depends(local_only)])


@router.post("/api/v1/reports/flash-email/preview")
def preview(request: Request, body: JsonBody, con: Con) -> dict[str, Any]:
    draft = body.get("draft", {})
    if errors := flash_settings.check_draft(draft):
        raise ApiError(422, "invalid_parameter", " ".join(errors))
    run_id = body.get("run_id")
    if run_id is not None:
        if type(run_id) is not int:
            raise ApiError(422, "invalid_parameter", "Идентификатор прогона должен быть целым числом.")
        if not 0 < run_id < 2**63:
            raise ApiError(404, "not_found", "Запрошенный прогон не найден.",
                           {"reason": RUN_NOT_FOUND, "run_id": run_id})

    try:
        cfg = flash_settings.from_doc(read_settings_json().get(flash_settings.KEY))
    except SettingsError:
        raise ApiError(422, "invalid_parameter", "Не удалось прочитать настройки письма.") from None
    cfg.update({k: draft[k] for k in flash_settings.PREVIEW_FIELDS if k in draft})
    if errors := flash_settings.check_draft(cfg):
        raise ApiError(422, "invalid_parameter", " ".join(errors))

    with con.transaction():
        # A run can be pruned while the preview is reading its positions, references and periods.
        con.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        run = resolve_run(con, run_id=run_id)
        if run is None:
            if run_id is not None:
                raise run_missing(run_id)
            data = flash_data.build_notice(con, datetime.now(MSK).date(), "В мониторе нет завершённых прогонов.", cfg=cfg)
        else:
            data = flash_data.build(con, run, cfg, cache=request.app.state.series_cache)
    rendered = flash_render.html(data)
    return {"subject": flash_render.subject(data), "html": rendered, "text": flash_render.text(data),
            "data": data, "warnings": data["warnings"], "bytes": len(rendered.encode("utf-8")), "run": data["run"]}
