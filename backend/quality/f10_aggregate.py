"""F10 — Агрегация данных: группировка по одному столбцу и расчёт показателя.

ВАЖНО: маршрут объявлен БЕЗ префикса /api — backend/main.py
подключает этот роутер через APIRouter(prefix="/api").

Контракт: sample_data/F10_API_Contract.md
    GET /api/datasets/{dataset_id}/aggregate?group_by=city&column=salary&func=mean
Функции: count, sum, mean, min, max.
Без group_by расчёт по всему набору как по одной группе («Все данные»).
Ответ 200: {"group_by", "column", "func", "items": [{"group", "value"}, ...]},
items — не более 50 групп.
Ошибки: 404 not_found (нет датасета), 400 validation_error
(неверная функция, нет столбца, нечисловой столбец для sum/mean/min/max).
"""

from typing import Literal, Optional

import pandas as pd
from fastapi import APIRouter, Query

from backend.errors import ApiError
from backend.quality.df_store import get_dataset, get_dataset_meta

router = APIRouter()

ALLOWED_FUNCS = ("count", "sum", "mean", "min", "max")
NUMERIC_FUNCS = ("sum", "mean", "min", "max")
MAX_GROUPS = 50


def _to_python(value):
    """numpy-типы -> обычные числа, NaN -> None (иначе 500 при сериализации)."""
    if value is None:
        return None
    if pd.isna(value):
        return None
    if isinstance(value, (int,)):
        return int(value)
    if isinstance(value, float):
        return float(value)
    try:
        return int(value)
    except (TypeError, ValueError):
        try:
            return float(value)
        except (TypeError, ValueError):
            return str(value)


@router.get("/datasets/{dataset_id}/aggregate")
def aggregate(
    dataset_id: int,
    column: str = Query(...),
    func: Literal["count", "sum", "mean", "min", "max"] = Query(...),
    group_by: Optional[str] = Query(None),
):
    # --- 1. Существование датасета ---
    meta = get_dataset_meta(dataset_id)
    if meta is None:
        raise ApiError("not_found", "Dataset not found", 404)

    columns = meta["columns"]

    # --- 2. Проверка столбцов и функции ---
    if column not in columns:
        raise ApiError(
            "validation_error",
            f"Invalid aggregation parameters: column '{column}' not found in dataset",
        )
    if group_by is not None and group_by not in columns:
        raise ApiError(
            "validation_error",
            f"Invalid aggregation parameters: column '{group_by}' not found in dataset",
        )

    # --- 3. Загрузка данных ---
    df = get_dataset(dataset_id)
    if df is None:
        raise ApiError("not_found", "Dataset not found", 404)

    # --- 4. Числовой столбец для sum/mean/min/max ---
    numeric = pd.to_numeric(df[column], errors="coerce")
    if func in NUMERIC_FUNCS:
        if numeric.notna().sum() == 0 and df[column].notna().sum() > 0:
            raise ApiError(
                "validation_error",
                f"Invalid aggregation parameters: column '{column}' must contain numeric data for '{func}'",
            )

    # --- 5. Расчёт ---
    if group_by is None:
        # Весь набор данных как одна группа
        if func == "count":
            value = int(df[column].notna().sum())
        elif func == "sum":
            value = _to_python(numeric.sum())
        elif func == "mean":
            value = _to_python(numeric.mean())
        elif func == "min":
            value = _to_python(numeric.min())
        else:  # max
            value = _to_python(numeric.max())
        items = [{"group": "Все данные", "value": value}]
    else:
        # Группируем только по непустым значениям столбца группировки
        work = df if func == "count" else df.assign(_num=numeric)
        work = work.dropna(subset=[group_by])
        groups = work.groupby(group_by, dropna=True, sort=False)

        items = []
        for group_value, sub in groups:
            if func == "count":
                value = int(sub[column].notna().sum())
            elif func == "sum":
                value = _to_python(sub["_num"].sum())
            elif func == "mean":
                value = _to_python(sub["_num"].mean())
            elif func == "min":
                value = _to_python(sub["_num"].min())
            else:  # max
                value = _to_python(sub["_num"].max())
            items.append({"group": _to_python(group_value), "value": value})
            if len(items) >= MAX_GROUPS:
                break

    return {
        "group_by": group_by,
        "column": column,
        "func": func,
        "items": items,
    }
