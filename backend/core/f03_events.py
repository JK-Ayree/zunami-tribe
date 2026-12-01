"""F3 — события.

Для остальных модулей публичная часть одна:

    from backend.core.f03_events import add_event
    add_event(host_id, "warning", "CPU 92% на web-01", source="alerts")

Если вызываете внутри своей транзакции — передайте conn=, тогда событие
сохранится/откатится вместе с вашими данными:

    with db() as conn:
        ...ваш INSERT...
        add_event(host_id, "critical", "...", conn=conn)
"""
import sqlite3
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from backend.db import db

SEVERITIES = ("info", "warning", "critical")
Severity = Literal["info", "warning", "critical"]
MAX_MESSAGE_LEN = 500

_INSERT = "INSERT INTO events (host_id, severity, source, message) VALUES (?, ?, ?, ?)"
_COLUMNS = "id, ts, host_id, severity, source, message"


def add_event(
    host_id: int | None,
    severity: str,
    message: str,
    source: str = "system",
    conn: sqlite3.Connection | None = None,
) -> int:
    """Записывает событие, возвращает его id.

    ValueError при неверном severity или пустом message: это ошибка
    программиста, её нужно увидеть сразу, а не молча потерять событие.
    """
    if severity not in SEVERITIES:
        raise ValueError(f"severity должен быть одним из {SEVERITIES}, получено {severity!r}")
    message = (message or "").strip()[:MAX_MESSAGE_LEN]
    if not message:
        raise ValueError("message не может быть пустым")

    args = (host_id, severity, source, message)
    if conn is not None:
        return conn.execute(_INSERT, args).lastrowid
    with db() as own:
        return own.execute(_INSERT, args).lastrowid


# ---------------------------------------------------------------- API

router = APIRouter(tags=["events"])



class EventIn(BaseModel):
    host_id: int | None = None
    severity: Severity
    message: str = Field(min_length=1, max_length=MAX_MESSAGE_LEN)

    @field_validator("message", mode="before")
    @classmethod
    def _strip_message(cls, v):
        return v.strip() if isinstance(v, str) else v


@router.get("/events")
def list_events(
    severity: Severity | None = None,
    host_id: int | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """Новые сверху. Ответ: {"items": [...], "total": N}."""
    where, params = [], []
    if severity:
        where.append("severity = ?")
        params.append(severity)
    if host_id is not None:
        where.append("host_id = ?")
        params.append(host_id)
    clause = f" WHERE {' AND '.join(where)}" if where else ""

    with db() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM events{clause}", params).fetchone()[0]
        rows = conn.execute(
            f"SELECT {_COLUMNS} FROM events{clause} ORDER BY id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
    return {"items": [dict(r) for r in rows], "total": total}


@router.post("/events", status_code=201)
def create_event(body: EventIn):
    """Ручное событие (для демо и проверки). Модули пишут через add_event()."""
    with db() as conn:
        if body.host_id is not None:
            host = conn.execute("SELECT 1 FROM hosts WHERE id = ?", (body.host_id,)).fetchone()
            if host is None:
                raise HTTPException(status_code=404, detail="Host not found")

        event_id = add_event(body.host_id, body.severity, body.message, source="manual", conn=conn)
        row = conn.execute(f"SELECT {_COLUMNS} FROM events WHERE id = ?", (event_id,)).fetchone()
    return dict(row)