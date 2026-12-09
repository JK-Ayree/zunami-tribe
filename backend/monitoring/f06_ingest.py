
from datetime import datetime, timedelta

from fastapi import APIRouter, Header
from pydantic import BaseModel, Field

from backend.db import db
from backend.errors import ApiError

router = APIRouter()


class MetricsIn(BaseModel):
    cpu_percent: float = Field(ge=0, le=100)
    ram_percent: float = Field(ge=0, le=100)
    disk_percent: float = Field(ge=0, le=100)
    collected_at: datetime


@router.post("/ingest", status_code=202)
def ingest(
    metrics: MetricsIn,
    x_api_token: str = Header(..., alias="X-Api-Token"),
):
    # Проверяем время получения метрик
    if metrics.collected_at.tzinfo is None:
        raise ApiError(
            "validation_error",
            "collected_at must include a timezone",
            400,
        )

    now = datetime.now().astimezone()
    time_difference = metrics.collected_at - now

    if time_difference > timedelta(minutes=5):
        raise ApiError(
            "validation_error",
            "collected_at is too far in the future",
            400,
        )

    if time_difference < -timedelta(hours=24):
        raise ApiError(
            "validation_error",
            "collected_at is too old",
            400,
        )

    # Проверяем токен и сохраняем показатели
    with db() as conn:
        host = conn.execute(
            "SELECT id FROM hosts WHERE api_token = ?",
            (x_api_token,),
        ).fetchone()

        if host is None:
            raise ApiError("unauthorized", "Invalid API token", 401)

        conn.execute(
            """
            INSERT INTO metrics
            (host_id, cpu_percent, ram_percent, disk_percent, collected_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                host["id"],
                metrics.cpu_percent,
                metrics.ram_percent,
                metrics.disk_percent,
                metrics.collected_at.isoformat(),
            ),
        )

        conn.execute(
            """
            UPDATE hosts
            SET status = 'online', last_seen_at = ?
            WHERE id = ?
            """,
            (now.isoformat(), host["id"]),
        )

    return {"message": "Metrics received"}


