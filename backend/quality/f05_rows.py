"""F5 — Таблица данных: получение строк датасета.

ВАЖНО: маршрут объявлен БЕЗ префикса /api — backend/main.py
подключает этот роутер через APIRouter(prefix="/api").

Контракт: sample_data/F5_API_Contract.md
    GET /api/datasets/{dataset_id}/rows
Параметры: page, page_size (25|50|100), sort_by, sort_dir (asc|desc),
           filter_col, filter_value.
Порядок обработки: фильтр -> сортировка -> пагинация.
Ответ 200: {"columns": [...], "rows": [...], "page", "page_size", "total"}.
NaN/None -> null. Ошибки: 404 not_found, 400 validation_error.
"""

import math
from typing import Literal, Optional

import pandas as pd
from fastapi import APIRouter, Query

from backend.errors import ApiError
from backend.quality.df_store import get_dataset, get_dataset_meta

router = APIRouter()

ALLOWED_PAGE_SIZES = (25, 50, 100)


def _clean_cell(value):
    """Пустые значения и NaN превращает в null (None)."""
    if value is None:
        return None
    if isinstance(value, (list, dict)):
        return value
    if pd.isna(value):
        return None
    if isinstance(value, pd.Timestamp):
        return value.isoformat()
    if hasattr(value, "item"):
        return value.item()
    return value


def _row_to_dict(row):
    return {column: _clean_cell(row[column]) for column in row.index}


@router.get("/datasets/{dataset_id}/rows")
def get_rows(
    dataset_id: int,
    page: int = Query(1, ge=1),
    page_size: int = Query(50),
    sort_by: Optional[str] = Query(None),
    sort_dir: Literal["asc", "desc"] = Query("asc"),
    filter_col: Optional[str] = Query(None),
    filter_value: Optional[str] = Query(None),
):
    # --- 1. Валидация параметров (контракт: page_size только 25/50/100) ---
    if page_size not in ALLOWED_PAGE_SIZES:
        raise ApiError(
            "validation_error",
            "Invalid query parameters: page_size must be 25, 50 or 100",
        )

    # --- 2. Проверка существования датасета ---
    meta = get_dataset_meta(dataset_id)
    if meta is None:
        raise ApiError("not_found", "Dataset not found", 404)

    columns = meta["columns"]

    # --- 3. Проверка столбцов сортировки/фильтрации ---
    if sort_by is not None and sort_by not in columns:
        raise ApiError(
            "validation_error",
            f"Invalid query parameters: column '{sort_by}' not found in dataset",
        )
    if filter_col is not None and filter_col not in columns:
        raise ApiError(
            "validation_error",
            f"Invalid query parameters: column '{filter_col}' not found in dataset",
        )

    # --- 4. Чтение датасета ---
    df = get_dataset(dataset_id)
    if df is None:
        raise ApiError("not_found", "Dataset not found", 404)

    # --- 5. Фильтрация («содержит», без учёта регистра) ---
    if filter_col is not None and filter_value is not None and filter_value != "":
        series = df[filter_col].astype("string")
        mask = series.str.contains(str(filter_value), case=False, na=False, regex=False)
        df = df[mask]

    # --- 6. Сортировка (пустые значения всегда в конце) ---
    if sort_by is not None:
        df = df.sort_values(
            by=sort_by,
            ascending=(sort_dir == "asc"),
            na_position="last",
            kind="mergesort",  # стабильная сортировка
        )

    # --- 7. Пагинация на backend (весь датасет не отправляем) ---
    total = int(len(df))
    start = (page - 1) * page_size
    page_df = df.iloc[start : start + page_size]

    rows = [_row_to_dict(row) for _, row in page_df.iterrows()]

    return {
        "columns": columns,
        "rows": rows,
        "page": page,
        "page_size": page_size,
        "total": total,
    }
