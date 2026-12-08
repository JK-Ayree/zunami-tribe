from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from backend.db import db
from backend.errors import ApiError

router = APIRouter()

MetricType = Literal["cpu_percent", "ram_percent", "disk_percent"]
OperatorType = Literal[">", "<"]
SeverityType = Literal["low", "medium", "high"]


class AlertRuleCreate(BaseModel):
    name: str = Field(..., min_length=1)
    host_id: int | None = None
    metric: MetricType
    operator: OperatorType
    threshold: float = Field(..., ge=0, le=100)
    severity: SeverityType


class AlertRuleUpdate(BaseModel):
    name: str = Field(..., min_length=1)
    host_id: int | None = None
    metric: MetricType
    operator: OperatorType
    threshold: float = Field(..., ge=0, le=100)
    severity: SeverityType
    is_enabled: bool


def _row_to_out(row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "host_id": row["host_id"],
        "metric": row["metric"],
        "operator": row["operator"],
        "threshold": row["threshold"],
        "severity": row["severity"],
        "is_enabled": bool(row["is_enabled"]),
    }


def _check_host_exists(conn, host_id: int | None) -> None:
    if host_id is None:
        return
    row = conn.execute("SELECT 1 FROM hosts WHERE id = ?", (host_id,)).fetchone()
    if row is None:
        raise ApiError("not_found", "Host not found", 404)


def _get_rule_or_404(conn, rule_id: int):
    row = conn.execute("SELECT * FROM alert_rules WHERE id = ?", (rule_id,)).fetchone()
    if row is None:
        raise ApiError("not_found", "Alert rule not found", 404)
    return row


@router.post("/alert-rules", status_code=201)
def create_alert_rule(payload: AlertRuleCreate):
    with db() as conn:
        _check_host_exists(conn, payload.host_id)
        cur = conn.execute(
            """
            INSERT INTO alert_rules (name, host_id, metric, operator, threshold, severity, is_enabled)
            VALUES (?, ?, ?, ?, ?, ?, 1)
            """,
            (
                payload.name,
                payload.host_id,
                payload.metric,
                payload.operator,
                payload.threshold,
                payload.severity,
            ),
        )
        rule_id = cur.lastrowid
        row = conn.execute("SELECT * FROM alert_rules WHERE id = ?", (rule_id,)).fetchone()
        return _row_to_out(row)


@router.get("/alert-rules")
def list_alert_rules():
    with db() as conn:
        rows = conn.execute("SELECT * FROM alert_rules ORDER BY id").fetchall()
        items = [_row_to_out(r) for r in rows]
        return {"items": items, "total": len(items)}


@router.put("/alert-rules/{rule_id}")
def update_alert_rule(rule_id: int, payload: AlertRuleUpdate):
    with db() as conn:
        _get_rule_or_404(conn, rule_id)
        _check_host_exists(conn, payload.host_id)
        conn.execute(
            """
            UPDATE alert_rules
            SET name = ?, host_id = ?, metric = ?, operator = ?, threshold = ?, severity = ?, is_enabled = ?
            WHERE id = ?
            """,
            (
                payload.name,
                payload.host_id,
                payload.metric,
                payload.operator,
                payload.threshold,
                payload.severity,
                1 if payload.is_enabled else 0,
                rule_id,
            ),
        )
        row = conn.execute("SELECT * FROM alert_rules WHERE id = ?", (rule_id,)).fetchone()
        return _row_to_out(row)


@router.delete("/alert-rules/{rule_id}")
def delete_alert_rule(rule_id: int):
    with db() as conn:
        _get_rule_or_404(conn, rule_id)
        conn.execute(
            """
            UPDATE alerts
            SET status = 'resolved',
                resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
            WHERE rule_id = ? AND status = 'firing'
            """,
            (rule_id,),
        )
        conn.execute("DELETE FROM alert_rules WHERE id = ?", (rule_id,))
        return {"ok": True}