"""F12 — Запуск валидации и отчёт.

ВАЖНО: маршруты объявлены БЕЗ префикса /api — backend/main.py
подключает этот роутер через APIRouter(prefix="/api").

Контракт: sample_data/F12_API_Contract.md
    POST /api/datasets/{dataset_id}/validate      — запустить проверку
    GET  /api/validation-runs/{run_id}            — сводка запуска
    GET  /api/validation-runs/{run_id}/issues     — список проблем (пагинация)

Проверки первой недели:
    missing_value       — пропущенные значения (по ячейкам)
    duplicate           — дубликаты строк (полные совпадения, отмечается каждая повторная строка)
    inconsistent_value  — некорректные значения (нечисловое значение в столбце,
                          где большинство значений числовые)
    rule_violation      — нарушения правил из validation_rules
                          (not_null, unique, range, regex, allowed_values, data_type)

Результаты сохраняются в validation_runs / validation_issues (schema.sql),
в таблице issues хранится не более 10 000 записей на запуск,
счётчики в сводке — фактические. backend/db.py не изменяется.
"""

import json
import re
from typing import Optional

import pandas as pd
from fastapi import APIRouter, Query

from backend.db import db
from backend.errors import ApiError
from backend.quality.df_store import get_dataset, get_dataset_meta

router = APIRouter()

MAX_STORED_ISSUES = 10_000
ALLOWED_ISSUE_TYPES = ("missing_value", "duplicate", "inconsistent_value", "rule_violation")


def _value_to_text(value):
    """Значение ячейки -> текст для колонки value (TEXT) или None."""
    if value is None or (isinstance(value, float) and pd.isna(value)) or pd.isna(value):
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    try:
        if float(value) == int(value):
            return str(int(value))
    except (TypeError, ValueError, OverflowError):
        pass
    return str(value)


# ---------------------------------------------------------------------------
# Проверки (каждая возвращает список словарей-проблем)
# ---------------------------------------------------------------------------

def check_missing_values(df):
    issues = []
    for column in df.columns:
        for idx in df.index[df[column].isna()]:
            issues.append({
                "row_index": int(idx),
                "column_name": column,
                "issue_type": "missing_value",
                "value": None,
                "message": f"Missing value in column '{column}'",
            })
    return issues


def check_duplicates(df):
    issues = []
    duplicated_mask = df.duplicated(keep="first")
    for idx in df.index[duplicated_mask]:
        issues.append({
            "row_index": int(idx),
            "column_name": None,
            "issue_type": "duplicate",
            "value": None,
            "message": "Duplicate row",
        })
    return issues


def check_inconsistent_values(df):
    """Столбец, где большинство непустых значений числовые, но не все."""
    issues = []
    for column in df.columns:
        series = df[column].dropna()
        if len(series) == 0:
            continue
        numeric = pd.to_numeric(series, errors="coerce")
        share = numeric.notna().mean()
        if 0.5 <= share < 1.0:
            for idx in series.index[numeric.isna()]:
                issues.append({
                    "row_index": int(idx),
                    "column_name": column,
                    "issue_type": "inconsistent_value",
                    "value": _value_to_text(series.loc[idx]),
                    "message": f"Invalid numeric value in column '{column}'",
                })
    return issues


# ---------------------------------------------------------------------------
# Нарушения правил валидации (таблица validation_rules)
# ---------------------------------------------------------------------------

def _check_data_type(value, expected):
    if value is None:
        return None
    if expected == "int":
        try:
            return None if float(value) == int(value) else "Expected integer"
        except (TypeError, ValueError, OverflowError):
            return "Expected integer"
    if expected == "float":
        try:
            float(value)
            return None
        except (TypeError, ValueError):
            return "Expected number"
    if expected == "string":
        return None if isinstance(value, str) else "Expected string"
    if expected == "boolean":
        if isinstance(value, bool) or (isinstance(value, str) and value.lower() in ("true", "false")):
            return None
        return "Expected boolean"
    if expected == "date":
        try:
            pd.to_datetime(value)
            return None
        except (TypeError, ValueError):
            return "Expected date"
    return None


def check_rule_violations(df, rules):
    """rules — список словарей {column_name, rule_type, params}."""
    issues = []
    for rule in rules:
        column = rule["column_name"]
        rule_type = rule["rule_type"]
        params = rule.get("params") or {}
        if column not in df.columns:
            continue
        series = df[column]

        if rule_type == "not_null":
            for idx in series.index[series.isna()]:
                issues.append({
                    "row_index": int(idx), "column_name": column,
                    "issue_type": "rule_violation", "value": None,
                    "message": f"Rule violation: not_null on column '{column}'",
                })

        elif rule_type == "unique":
            duplicated_in_col = series.dropna().duplicated(keep="first")
            for idx in duplicated_in_col.index[duplicated_in_col]:
                issues.append({
                    "row_index": int(idx), "column_name": column,
                    "issue_type": "rule_violation",
                    "value": _value_to_text(series.loc[idx]),
                    "message": f"Rule violation: unique on column '{column}'",
                })

        elif rule_type == "range":
            numeric = pd.to_numeric(series, errors="coerce")
            for idx in numeric.index[numeric.notna()]:
                val = float(numeric.loc[idx])
                if val < params["min"] or val > params["max"]:
                    issues.append({
                        "row_index": int(idx), "column_name": column,
                        "issue_type": "rule_violation",
                        "value": _value_to_text(series.loc[idx]),
                        "message": (
                            f"Rule violation: range on column '{column}' "
                            f"(allowed {params['min']}..{params['max']})"
                        ),
                    })

        elif rule_type == "regex":
            pattern = re.compile(params["pattern"])
            for idx in series.index[series.notna()]:
                val = series.loc[idx]
                if not pattern.match(str(val)):
                    issues.append({
                        "row_index": int(idx), "column_name": column,
                        "issue_type": "rule_violation",
                        "value": _value_to_text(val),
                        "message": f"Rule violation: regex on column '{column}'",
                    })

        elif rule_type == "allowed_values":
            allowed = params["values"]
            for idx in series.index[series.notna()]:
                val = series.loc[idx]
                if val not in allowed and str(val) not in [str(a) for a in allowed]:
                    issues.append({
                        "row_index": int(idx), "column_name": column,
                        "issue_type": "rule_violation",
                        "value": _value_to_text(val),
                        "message": f"Rule violation: allowed_values on column '{column}'",
                    })

        elif rule_type == "data_type":
            expected = params["type"]
            for idx in series.index[series.notna()]:
                val = series.loc[idx]
                error = _check_data_type(val, expected)
                if error is not None:
                    issues.append({
                        "row_index": int(idx), "column_name": column,
                        "issue_type": "rule_violation",
                        "value": _value_to_text(val),
                        "message": f"Rule violation: data_type on column '{column}' ({error})",
                    })

    return issues


# ---------------------------------------------------------------------------
# Маршруты
# ---------------------------------------------------------------------------

@router.post("/datasets/{dataset_id}/validate", status_code=201)
def run_validation(dataset_id: int):
    meta = get_dataset_meta(dataset_id)
    if meta is None:
        raise ApiError("not_found", "Dataset not found", 404)

    df = get_dataset(dataset_id)
    if df is None:
        raise ApiError("not_found", "Dataset not found", 404)

    # Уже существующие правила валидации этого датасета
    with db() as conn:
        rule_rows = conn.execute(
            "SELECT column_name, rule_type, params_json FROM validation_rules "
            "WHERE dataset_id = ? AND is_enabled = 1",
            (dataset_id,),
        ).fetchall()
    rules = [
        {
            "column_name": r["column_name"],
            "rule_type": r["rule_type"],
            "params": json.loads(r["params_json"]),
        }
        for r in rule_rows
    ]

    # Проверки
    missing = check_missing_values(df)
    duplicates = check_duplicates(df)
    inconsistent = check_inconsistent_values(df)
    violations = check_rule_violations(df, rules)

    all_issues = missing + duplicates + inconsistent + violations
    summary = {
        "missing_values": len(missing),
        "duplicates": len(duplicates),
        "inconsistent_values": len(inconsistent),
        "rule_violations": len(violations),
    }
    issues_count = len(all_issues)

    # Сохранение: не более MAX_STORED_ISSUES записей, счётчики — фактические
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO validation_runs (dataset_id, status, total_rows, issues_count, "
            "missing_values, duplicates, inconsistent_values, rule_violations) "
            "VALUES (?, 'completed', ?, ?, ?, ?, ?, ?)",
            (
                dataset_id, len(df), issues_count,
                summary["missing_values"], summary["duplicates"],
                summary["inconsistent_values"], summary["rule_violations"],
            ),
        )
        run_id = cur.lastrowid
        conn.executemany(
            "INSERT INTO validation_issues (run_id, row_index, column_name, issue_type, value, message) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            [
                (
                    run_id, i["row_index"], i["column_name"],
                    i["issue_type"], i["value"], i["message"],
                )
                for i in all_issues[:MAX_STORED_ISSUES]
            ],
        )

    return {
        "run_id": run_id,
        "dataset_id": dataset_id,
        "status": "completed",
        "total_rows": len(df),
        "issues_count": issues_count,
        "summary": summary,
    }


@router.get("/validation-runs/{run_id}")
def get_run(run_id: int):
    with db() as conn:
        row = conn.execute(
            "SELECT id, dataset_id, status, total_rows, issues_count, "
            "missing_values, duplicates, inconsistent_values, rule_violations, created_at "
            "FROM validation_runs WHERE id = ?",
            (run_id,),
        ).fetchone()

    if row is None:
        raise ApiError("not_found", "Validation run not found", 404)

    return {
        "run_id": row["id"],
        "dataset_id": row["dataset_id"],
        "status": row["status"],
        "total_rows": row["total_rows"],
        "issues_count": row["issues_count"],
        "summary": {
            "missing_values": row["missing_values"],
            "duplicates": row["duplicates"],
            "inconsistent_values": row["inconsistent_values"],
            "rule_violations": row["rule_violations"],
        },
        "created_at": row["created_at"],
    }


@router.get("/validation-runs/{run_id}/issues")
def get_issues(
    run_id: int,
    page: int = Query(1, ge=1),
    page_size: int = Query(25),
    issue_type: Optional[str] = Query(None),
):
    if page_size not in (25, 50, 100):
        raise ApiError("validation_error", "Invalid request: page_size must be 25, 50 or 100")
    if issue_type is not None and issue_type not in ALLOWED_ISSUE_TYPES:
        raise ApiError("validation_error", "Invalid request: unknown issue_type")

    with db() as conn:
        run_row = conn.execute(
            "SELECT id FROM validation_runs WHERE id = ?", (run_id,)
        ).fetchone()
        if run_row is None:
            raise ApiError("not_found", "Validation run not found", 404)

        count_sql = "SELECT COUNT(*) AS cnt FROM validation_issues WHERE run_id = ?"
        if issue_type is not None:
            count_sql += " AND issue_type = ?"
        total = conn.execute(count_sql, (run_id, issue_type) if issue_type is not None else (run_id,)).fetchone()["cnt"]

        offset = (page - 1) * page_size
        if issue_type is not None:
            rows = conn.execute(
                "SELECT id, row_index, column_name, issue_type, value, message "
                "FROM validation_issues WHERE run_id = ? AND issue_type = ? "
                "ORDER BY id LIMIT ? OFFSET ?",
                (run_id, issue_type, page_size, offset),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, row_index, column_name, issue_type, value, message "
                "FROM validation_issues WHERE run_id = ? "
                "ORDER BY id LIMIT ? OFFSET ?",
                (run_id, page_size, offset),
            ).fetchall()

    return {
        "items": [
            {
                "row_index": r["row_index"],
                "column_name": r["column_name"],
                "issue_type": r["issue_type"],
                "value": r["value"],
                "message": r["message"],
            }
            for r in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
