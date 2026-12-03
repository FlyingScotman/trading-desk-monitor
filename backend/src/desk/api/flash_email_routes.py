"""Local administration and preview of Flash PnL email."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request

from ..mailer import flash_data, flash_render, flash_settings, smtp
from ..mailer.flash_delivery import RunNotFound, SendBusy
from ..settings import SettingsError, read_settings_json, update_settings_json
from ..store import MSK
from .app import RUN_NOT_FOUND, ApiError, Con, run_missing
from .auth import actor
from .runs import resolve_run
from .settings_routes import JsonBody, local_only

router = APIRouter(dependencies=[Depends(local_only)])


def _run_id(body: dict[str, Any]) -> int | None:
    run_id = body.get("run_id")
    if run_id is not None:
        if type(run_id) is not int:
            raise ApiError(422, "invalid_parameter", "Идентификатор прогона должен быть целым числом.")
        if not 0 < run_id < 2**63:
            raise ApiError(404, "not_found", "Запрошенный прогон не найден.",
                           {"reason": RUN_NOT_FOUND, "run_id": run_id})
    return run_id


@router.get("/api/v1/settings/flash-email")
def get_settings(request: Request) -> dict[str, Any]:
    stored, error = flash_settings.read()
    effective, password = flash_settings.from_doc(stored), flash_settings.password_status()
    password_set = bool(password["password_set"])
    if effective["smtp"]["username"] and not password_set:
        error = smtp.PASSWORD_REQUIRED
    return {"stored": stored, "effective": effective, **password,
            "schedule": request.app.state.flash_email.schedule_info(password_set=password_set), "error": error}


@router.put("/api/v1/settings/flash-email")
def put_settings(request: Request, body: JsonBody) -> dict[str, Any]:
    try:
        update_settings_json({flash_settings.KEY: body})
    except SettingsError as exc:
        raise ApiError(422, "invalid_parameter", str(exc)) from None
    return get_settings(request)


@router.put("/api/v1/settings/flash-email/password")
def put_password(body: JsonBody) -> dict[str, str | bool]:
    if body.keys() != {"password"}:
        raise ApiError(422, "invalid_parameter", "Укажите только поле password.")
    password = body["password"]
    if password is not None and not isinstance(password, str):
        raise ApiError(422, "invalid_parameter", "Пароль SMTP должен быть строкой или null.")
    try:
        flash_settings.write_password(password)
    except SettingsError as exc:
        raise ApiError(422, "invalid_parameter", str(exc)) from None
    return flash_settings.password_status()


@router.post("/api/v1/reports/flash-email/send")
def send(request: Request, body: JsonBody) -> dict[str, Any]:
    mode = body.get("mode")
    if body.keys() - {"mode", "run_id", "to"} or mode not in ("test", "now"):
        raise ApiError(422, "invalid_parameter", "Укажите режим test или now и параметры отправки.")
    if mode == "now" and "to" in body:
        raise ApiError(422, "invalid_parameter", "Для ручной отправки используются настроенные получатели.")
    run_id = _run_id(body)
    try:
        result = request.app.state.flash_email.send(mode, run_id=run_id, to=body.get("to"), actor=actor(request))
    except SendBusy:
        raise ApiError(409, "invalid_parameter", "Письмо Flash PnL уже отправляется.") from None
    except SettingsError as exc:
        raise ApiError(422, "invalid_parameter", str(exc)) from None
    except RunNotFound:
        raise run_missing(run_id) from None
    request.state.flash_email_delivery_id = result["delivery_id"]
    return result


@router.get("/api/v1/reports/flash-email/history")
def history(request: Request, limit: Annotated[int, Query(ge=1, le=200)] = 30) -> dict[str, Any]:
    return request.app.state.flash_email.history(limit)


@router.post("/api/v1/reports/flash-email/preview")
def preview(request: Request, body: JsonBody, con: Con) -> dict[str, Any]:
    draft = body.get("draft", {})
    if errors := flash_settings.check_draft(draft):
        raise ApiError(422, "invalid_parameter", " ".join(errors))
    run_id = _run_id(body)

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
