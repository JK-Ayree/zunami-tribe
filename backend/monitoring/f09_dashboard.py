from fastapi import APIRouter
from backend.db import db
from backend.errors import ApiError

router = APIRouter()

@router.get("/dashboard/summary")
def dashboard_summary():
    with db() as conn:
        row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_hosts,
                COUNT(CASE WHEN status = 'online' THEN 1 END) AS online_hosts,
                COUNT(CASE WHEN status = 'offline' THEN 1 END) AS offline_hosts
            FROM hosts
            """
        ).fetchone()

    return dict(row)

@router.get("/hosts/{host_id}/metrics")
def host_metrics(host_id: int, minutes: int = 60):
    if minutes <= 0:
        raise ApiError(
            "validation_error",
            "Invalid minutes parameter",
            status=400
        )

    with db() as conn:
        host = conn.execute(
            "SELECT id FROM hosts WHERE id = ?",
            (host_id,)
        ).fetchone()

        if host is None:
            raise ApiError(
                "not_found",
                "Host not found",
                status=404
            )

        rows = conn.execute(
            """
            SELECT *
            FROM (
                SELECT
                    strftime('%Y-%m-%dT%H:%M:00Z', collected_at) AS minute,
                    AVG(cpu_percent) AS cpu_percent,
                    AVG(ram_percent) AS ram_percent,
                    AVG(disk_percent) AS disk_percent
                FROM metrics
                WHERE host_id = ?
                  AND datetime(collected_at) >= datetime('now', ?)
                GROUP BY minute
                ORDER BY minute DESC
                LIMIT 60
            )
            ORDER BY minute ASC
            """,
            (host_id, f"-{minutes} minutes")
        ).fetchall()

    return {
        "host_id": host_id,
        "items": [
            {
                "collected_at": row["minute"],
                "cpu_percent": row["cpu_percent"],
                "ram_percent": row["ram_percent"],
                "disk_percent": row["disk_percent"]
            }
            for row in rows
        ]
    }