"""F14 — уведомления и контроль доступности хостов (контракт: F14_API_Contract.md)."""
import logging
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter

from backend.db import db
from backend.errors import ApiError

log = logging.getLogger("f14_alerts")

router = APIRouter()

CHECK_INTERVAL_SEC = 10
OFFLINE_THRESHOLD_SEC = 30

METRIC_LABELS = {
    "cpu_percent": "CPU",
    "ram_percent": "RAM",
    "disk_percent": "Disk",
}
OPERATOR_LABELS = {
    ">": "выше",
    "<": "ниже",
}

_stop_event = threading.Event()
_thread: threading.Thread | None = None
_state_lock = threading.Lock()
# Ключ threshold — (host_id: int, rule_id: int).
# Ключ offline   — ("offline", host_id: int). Префикс-строка, чтобы не пересекаться.
_manually_resolved: set[tuple] = set()


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_iso(value: str | None) -> datetime | None:
    if value is None:
        return None
    try:
        dt = datetime.fromisoformat(value)
    except (ValueError, TypeError):
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _threshold_message(metric: str, operator: str, value: float, threshold: float) -> str:
    label = METRIC_LABELS.get(metric, metric)
    word = OPERATOR_LABELS.get(operator, operator)
    return f"{label} {word} установленного порога: {value:.0f}% (порог {threshold:.0f}%)"


def _check_threshold_rules(conn) -> None:
    rules = conn.execute(
        "SELECT id, host_id, metric, operator, threshold, severity "
        "FROM alert_rules WHERE is_enabled = 1"
    ).fetchall()

    for rule in rules:
        rule_id = rule["id"]
        target_host = rule["host_id"]

        if target_host is None:
            host_ids = [row["id"] for row in conn.execute("SELECT id FROM hosts").fetchall()]
        else:
            host_ids = [target_host]

        for host_id in host_ids:
            metric_row = conn.execute(
                f"SELECT {rule['metric']} AS value FROM metrics "
                "WHERE host_id = ? ORDER BY collected_at DESC, id DESC LIMIT 1",
                (host_id,),
            ).fetchone()

            if metric_row is None or metric_row["value"] is None:
                continue

            value = metric_row["value"]
            threshold = rule["threshold"]
            violated = (
                (rule["operator"] == ">" and value > threshold)
                or (rule["operator"] == "<" and value < threshold)
            )

            active = conn.execute(
                "SELECT id FROM alerts WHERE host_id = ? AND rule_id = ? "
                "AND kind = 'threshold' AND status = 'firing' LIMIT 1",
                (host_id, rule_id),
            ).fetchone()

            if violated:
                if active is not None:
                    continue
                with _state_lock:
                    if (host_id, rule_id) in _manually_resolved:
                        continue
                message = _threshold_message(rule["metric"], rule["operator"], value, threshold)
                try:
                    conn.execute(
                        "INSERT INTO alerts (host_id, rule_id, kind, status, message, severity, started_at) "
                        "VALUES (?, ?, 'threshold', 'firing', ?, ?, ?)",
                        (host_id, rule_id, message, rule["severity"], _now_iso()),
                    )
                except sqlite3.IntegrityError:
                    continue
            else:
                if active is not None:
                    conn.execute(
                        "UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE id = ?",
                        (_now_iso(), active["id"]),
                    )
                with _state_lock:
                    _manually_resolved.discard((host_id, rule_id))


def _check_offline_hosts(conn) -> None:
    now = datetime.now(timezone.utc)
    threshold = now - timedelta(seconds=OFFLINE_THRESHOLD_SEC)

    hosts = conn.execute(
        "SELECT id, name, status, last_seen_at FROM hosts WHERE last_seen_at IS NOT NULL"
    ).fetchall()

    for host in hosts:
        host_id = host["id"]
        last_seen = _parse_iso(host["last_seen_at"])
        if last_seen is None:
            continue

        active = conn.execute(
            "SELECT id FROM alerts WHERE host_id = ? AND kind = 'offline' "
            "AND status = 'firing' LIMIT 1",
            (host_id,),
        ).fetchone()

        if last_seen < threshold:
            # Хост недоступен
            if host["status"] != "offline":
                conn.execute("UPDATE hosts SET status = 'offline' WHERE id = ?", (host_id,))
            if active is None:
                with _state_lock:
                    if ("offline", host_id) in _manually_resolved:
                        continue
                conn.execute(
                    "INSERT INTO alerts (host_id, rule_id, kind, status, message, severity, started_at) "
                    "VALUES (?, NULL, 'offline', 'firing', ?, 'high', ?)",
                    (host_id, f"Хост {host['name']} недоступен более 30 секунд", _now_iso()),
                )
        else:
            # Хост снова на связи — снимаем блокировку ручного resolve
            with _state_lock:
                _manually_resolved.discard(("offline", host_id))
            if host["status"] == "online" and active is not None:
                conn.execute(
                    "UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE id = ?",
                    (_now_iso(), active["id"]),
                )


def _run_check_once() -> None:
    with db() as conn:
        _check_threshold_rules(conn)
        _check_offline_hosts(conn)


def _background_loop() -> None:
    while not _stop_event.is_set():
        try:
            _run_check_once()
        except Exception:
            log.exception("F14: ошибка фоновой проверки")
        _stop_event.wait(CHECK_INTERVAL_SEC)


def start_background() -> None:
    global _thread
    if _thread is not None and _thread.is_alive():
        return
    _stop_event.clear()
    _thread = threading.Thread(target=_background_loop, name="f14-alerts", daemon=True)
    _thread.start()
    log.info("F14: фоновая проверка запущена")


def stop_background() -> None:
    _stop_event.set()
    if _thread is not None:
        _thread.join(timeout=5)
    log.info("F14: фоновая проверка остановлена")


# ===== API =====

ALERTS_SQL = """
SELECT a.id, a.host_id, h.name AS host_name, a.rule_id, a.kind, a.status,
       a.message, a.severity, a.started_at, a.resolved_at
FROM alerts a
JOIN hosts h ON h.id = a.host_id
"""


def _alert_item(row) -> dict:
    return {
        "id": row["id"],
        "host_id": row["host_id"],
        "host_name": row["host_name"],
        "rule_id": row["rule_id"],
        "kind": row["kind"],
        "status": row["status"],
        "message": row["message"],
        "severity": row["severity"],
        "started_at": row["started_at"],
        "resolved_at": row["resolved_at"],
    }


@router.get("/alerts")
def list_alerts(status: Literal["firing", "resolved"] | None = None):
    with db() as conn:
        if status is None:
            rows = conn.execute(ALERTS_SQL + " ORDER BY a.id DESC").fetchall()
        else:
            rows = conn.execute(
                ALERTS_SQL + " WHERE a.status = ? ORDER BY a.id DESC",
                (status,),
            ).fetchall()
        items = [_alert_item(r) for r in rows]
        return {"items": items, "total": len(items)}


@router.post("/alerts/{alert_id}/resolve")
def resolve_alert(alert_id: int):
    with db() as conn:
        row = conn.execute(
            "SELECT id, host_id, rule_id, kind, status FROM alerts WHERE id = ?",
            (alert_id,),
        ).fetchone()

        if row is None:
            raise ApiError("not_found", "Alert not found", 404)

        if row["status"] == "resolved":
            return {"ok": True}

        conn.execute(
            "UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE id = ?",
            (_now_iso(), alert_id),
        )

        
        if row["kind"] == "threshold" and row["rule_id"] is not None:
            with _state_lock:
                _manually_resolved.add((row["host_id"], row["rule_id"]))
        elif row["kind"] == "offline":
            with _state_lock:
                _manually_resolved.add(("offline", row["host_id"]))

        return {"ok": True}