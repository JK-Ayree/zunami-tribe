"""F02 — регистрация и список хостов (контракт: F2_API_Contract.md)."""
import secrets
import sqlite3

from fastapi import APIRouter, Path
from pydantic import BaseModel, Field, field_validator

from backend.db import db
from backend.errors import ApiError

router = APIRouter()

class HostCreate(BaseModel):
    name: str = Field(max_length=100)
    description: str | None = Field(default=None, max_length=500)

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Название не может быть пустым")
        return value

    @field_validator("description")
    @classmethod
    def clean_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None

@router.post("/hosts", status_code=201)
def create_host(payload: HostCreate):
    token = secrets.token_urlsafe(32)
    try:
        with db() as conn:
            cur = conn.execute(
                "INSERT INTO hosts (name, description, api_token) VALUES (?, ?, ?)",
                (payload.name, payload.description, token),
            )
            row = conn.execute(
                "SELECT id, name, description, api_token, status, last_seen_at "
                "FROM hosts WHERE id = ?",
                (cur.lastrowid,),
            ).fetchone()
    except sqlite3.IntegrityError as exc:
        if "hosts.name" in str(exc):
            raise ApiError("conflict", "Хост с таким названием уже существует", 409) from exc
        raise
    return dict(row)

METRIC_FIELDS = ("cpu_percent", "ram_percent", "disk_percent", "collected_at")

# Один запрос: каждый хост вместе с его самой свежей метрикой
LIST_SQL = """
SELECT h.id, h.name, h.status, h.last_seen_at,
       m.id AS metric_id, m.cpu_percent, m.ram_percent, m.disk_percent, m.collected_at
FROM hosts AS h
LEFT JOIN metrics AS m ON m.id = (
    SELECT id FROM metrics
    WHERE host_id = h.id
    ORDER BY collected_at DESC, id DESC
    LIMIT 1
)
ORDER BY h.id
"""

def _host_item(row: sqlite3.Row) -> dict:
    metrics = None
    if row["metric_id"] is not None:
        metrics = {field: row[field] for field in METRIC_FIELDS}
    return {
        "id": row["id"],
        "name": row["name"],
        "status": row["status"],
        "last_seen_at": row["last_seen_at"],
        "last_metrics": metrics,
    }

@router.get("/hosts")
def list_hosts():
    with db() as conn:
        items = [_host_item(row) for row in conn.execute(LIST_SQL)]
    return {"items": items, "total": len(items)}

@router.delete("/hosts/{host_id}")
def delete_host(host_id: int = Path(ge=1, le=2**63 - 1)):
    # Метрики, правила и уведомления удаляет SQLite (ON DELETE CASCADE в schema.sql)
    with db() as conn:
        cur = conn.execute("DELETE FROM hosts WHERE id = ?", (host_id,))
        if cur.rowcount == 0:
            raise ApiError("not_found", "Хост не найден", 404)
    return {"ok": True}