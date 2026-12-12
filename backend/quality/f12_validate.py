"""F12 — Запуск валидации и отчёт.

Маршруты (БЕЗ /api — префикс добавляет main.py):
    POST /datasets/{dataset_id}/validate   — запустить проверку датасета
    GET  /validation-runs/{run_id}         — сводка результатов
    GET  /validation-runs/{run_id}/issues  — список проблем (пагинация)

Проверки: missing_value (пропуски), duplicate (дубликаты строк),
inconsistent_value (нечисловое в числовом столбце), rule_violation
(нарушения включённых правил из validation_rules).
Результаты — в validation_runs / validation_issues (schema.sql);
в issues хранится не более 10 000 записей, счётчики в сводке — фактические.
Контракт: sample_data/F12_API_Contract.md. backend/db.py не изменяется.
"""

import json
import re

import pandas as pd
from fastapi import APIRouter, Query

from backend.db import db
from backend.errors import ApiError
from backend.quality.df_store import get_dataset, get_dataset_meta

router = APIRouter()

MAX_STORED_ISSUES = 10_000
ISSUE_TYPES = ("missing_value", "duplicate", "inconsistent_value", "rule_violation")
SUMMARY_KEYS = ("missing_values", "duplicates", "inconsistent_values", "rule_violations")


def _text(value):
    """Значение ячейки -> текст для колонки value (TEXT) или None."""
    return None if pd.isna(value) else str(value)


def _type_error(value, expected):
    """Сообщение, если value не соответствует ожидаемому типу правила data_type."""
    if expected in ("int", "float"):
        try:
            num = float(value)
            if expected == "float" or num == int(num):
                return None
        except (TypeError, ValueError, OverflowError):
            pass
        return "Expected integer" if expected == "int" else "Expected number"
    if expected == "string":
        return None if isinstance(value, str) else "Expected string"
    if expected == "boolean":
        ok = isinstance(value, bool) or (isinstance(value, str) and value.lower() in ("true", "false"))
        return None if ok else "Expected boolean"
    if expected == "date":
        try:
            pd.to_datetime(value)
            return None
        except (TypeError, ValueError):
            return "Expected date"
    return None


# --- проверки: каждая возвращает [(row_index, column, type, value, message)] ---

def _missing(df):
    return [
        (int(i), col, "missing_value", None, f"Missing value in column '{col}'")
        for col in df.columns for i in df.index[df[col].isna()]
    ]


def _duplicates(df):
    return [
        (int(i), None, "duplicate", None, "Duplicate row")
        for i in df.index[df.duplicated()]
    ]


def _inconsistent(df):
    """Нечисловые значения в столбцах, где большинство непустых значений числовые."""
    found = []
    for col in df.columns:
        s = df[col].dropna()
        num = pd.to_numeric(s, errors="coerce")
        if len(s) > 0 and 0.5 <= num.notna().mean() < 1:
            found += [
                (int(i), col, "inconsistent_value", _text(s[i]), f"Invalid numeric value in column '{col}'")
                for i in s.index[num.isna()]
            ]
    return found


def _violations(df, rules):
    found = []
    for rule in rules:
        col, rt, p = rule["column_name"], rule["rule_type"], rule.get("params") or {}
        if col not in df.columns:
            continue
        s = df[col]
        bad = []
        if rt == "not_null":
            bad = [(i, None, f"Rule violation: not_null on column '{col}'") for i in s.index[s.isna()]]
        elif rt == "unique":
            dup = s.dropna().duplicated()
            bad = [(i, _text(s[i]), f"Rule violation: unique on column '{col}'") for i in dup.index[dup]]
        elif rt == "range":
            num = pd.to_numeric(s, errors="coerce")
            out = num.notna() & ((num < p["min"]) | (num > p["max"]))
            bad = [(i, _text(s[i]), f"Rule violation: range on column '{col}' (allowed {p['min']}..{p['max']})")
                   for i in num.index[out]]
        elif rt == "regex":
            nn = s.dropna().astype(str)
            bad = [(i, _text(s[i]), f"Rule violation: regex on column '{col}'")
                   for i in nn.index[~nn.str.match(re.compile(p["pattern"]))]]
        elif rt == "allowed_values":
            allowed = [str(a) for a in p["values"]]
            nn = s.dropna().astype(str)
            bad = [(i, _text(s[i]), f"Rule violation: allowed_values on column '{col}'")
                   for i in nn.index[~nn.isin(allowed)]]
        elif rt == "data_type":
            nn = s.dropna()
            bad = [(i, _text(s[i]), f"Rule violation: data_type on column '{col}' ({_type_error(s[i], p['type'])})")
                   for i in nn.index if _type_error(s[i], p["type"])]
        found += [(int(i), col, "rule_violation", value, message) for i, value, message in bad]
    return found


def _issue(row):
    return {"row_index": row[0], "column_name": row[1], "issue_type": row[2], "value": row[3], "message": row[4]}


@router.post("/datasets/{dataset_id}/validate", status_code=201)
def run_validation(dataset_id: int):
    if get_dataset_meta(dataset_id) is None:
        raise ApiError("not_found", "Dataset not found", 404)
    df = get_dataset(dataset_id)
    if df is None:
        raise ApiError("not_found", "Dataset not found", 404)

    # Уже существующие правила валидации этого датасета (только включённые)
    with db() as conn:
        rule_rows = conn.execute(
            "SELECT column_name, rule_type, params_json FROM validation_rules "
            "WHERE dataset_id = ? AND is_enabled = 1",
            (dataset_id,),
        ).fetchall()

    rules = [
        {"column_name": r["column_name"], "rule_type": r["rule_type"], "params": json.loads(r["params_json"])}
        for r in rule_rows
    ]

    groups = [_missing(df), _duplicates(df), _inconsistent(df), _violations(df, rules)]
    summary = dict(zip(SUMMARY_KEYS, map(len, groups)))
    all_issues = [row for group in groups for row in group]

    with db() as conn:
        cur = conn.execute(
            "INSERT INTO validation_runs (dataset_id, status, total_rows, issues_count, "
            "missing_values, duplicates, inconsistent_values, rule_violations) "
            "VALUES (?, 'completed', ?, ?, ?, ?, ?, ?)",
            (dataset_id, len(df), len(all_issues), *summary.values()),
        )
        run_id = cur.lastrowid
        conn.executemany(
            "INSERT INTO validation_issues (run_id, row_index, column_name, issue_type, value, message) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            [(run_id, *row) for row in all_issues[:MAX_STORED_ISSUES]],
        )

    return {
        "run_id": run_id,
        "dataset_id": dataset_id,
        "status": "completed",
        "total_rows": len(df),
        "issues_count": len(all_issues),
        "summary": summary,
    }


@router.get("/validation-runs/{run_id}")
def get_run(run_id: int):
    with db() as conn:
        row = conn.execute("SELECT * FROM validation_runs WHERE id = ?", (run_id,)).fetchone()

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
    issue_type: str = None,
):
    if page_size not in (25, 50, 100):
        raise ApiError("validation_error", "Invalid request: page_size must be 25, 50 or 100")
    if issue_type is not None and issue_type not in ISSUE_TYPES:
        raise ApiError("validation_error", "Invalid request: unknown issue_type")

    where = "run_id = ?" if issue_type is None else "run_id = ? AND issue_type = ?"
    params = (run_id,) if issue_type is None else (run_id, issue_type)

    with db() as conn:
        if conn.execute("SELECT id FROM validation_runs WHERE id = ?", (run_id,)).fetchone() is None:
            raise ApiError("not_found", "Validation run not found", 404)

        total = conn.execute(f"SELECT COUNT(*) AS cnt FROM validation_issues WHERE {where}", params).fetchone()["cnt"]
        rows = conn.execute(
            f"SELECT row_index, column_name, issue_type, value, message FROM validation_issues "
            f"WHERE {where} ORDER BY id LIMIT ? OFFSET ?",
            params + (page_size, (page - 1) * page_size),
        ).fetchall()

    return {
        "items": [_issue(r) for r in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
