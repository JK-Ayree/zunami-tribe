"""F10 — Агрегация данных: группировка по одному столбцу и расчёт показателя.

Маршрут (БЕЗ /api — префикс добавляет main.py):
    GET /datasets/{dataset_id}/aggregate?group_by=city&column=salary&func=mean
Функции: count (непустые значения), sum, mean, min, max.
Без group_by расчёт по всему набору — одна группа «Все данные».
Ответ: {"group_by", "column", "func", "items": [{"group", "value"}, ...]},
items — не более 50 групп. Ошибки: 404 not_found (нет датасета),
400 validation_error (неверная функция/столбец, нечисловой столбец).
Контракт: sample_data/F10_API_Contract.md.
"""

from typing import Literal, Optional

import pandas as pd
from fastapi import APIRouter, Query

from backend.errors import ApiError
from backend.quality.df_store import get_dataset, get_dataset_meta

router = APIRouter()

NUMERIC_FUNCS = ("sum", "mean", "min", "max")
AGG = {"sum": pd.Series.sum, "mean": pd.Series.mean, "min": pd.Series.min, "max": pd.Series.max}
MAX_GROUPS = 50


def _py(value):
    """numpy-тип -> обычное число/строка, NaN -> None (иначе 500 при сериализации)."""
    if value is None or pd.isna(value):
        return None
    if isinstance(value, str):
        return value
    try:
        num = float(value)
    except (TypeError, ValueError):
        return str(value)
    return int(num) if num == int(num) else num


@router.get("/datasets/{dataset_id}/aggregate")
def aggregate(
    dataset_id: int,
    column: str = Query(...),
    func: Literal["count", "sum", "mean", "min", "max"] = Query(...),
    group_by: Optional[str] = Query(None),
):
    meta = get_dataset_meta(dataset_id)
    if meta is None:
        raise ApiError("not_found", "Dataset not found", 404)

    for col in (column, group_by):
        if col is not None and col not in meta["columns"]:
            raise ApiError(
                "validation_error",
                f"Invalid aggregation parameters: column '{col}' not found in dataset",
            )

    df = get_dataset(dataset_id)
    if df is None:
        raise ApiError("not_found", "Dataset not found", 404)

    # Для sum/mean/min/max столбец должен содержать числовые данные
    numeric = pd.to_numeric(df[column], errors="coerce")
    if func in NUMERIC_FUNCS and numeric.notna().sum() == 0 and df[column].notna().sum() > 0:
        raise ApiError(
            "validation_error",
            f"Invalid aggregation parameters: column '{column}' must contain numeric data for '{func}'",
        )

    def value_of(sub):
        if func == "count":
            return int(sub[column].notna().sum())
        return _py(AGG[func](sub["_num"]))

    work = df.assign(_num=numeric)

    if group_by is None:
        items = [{"group": "Все данные", "value": value_of(work)}]
    else:
        groups = work.dropna(subset=[group_by]).groupby(group_by, sort=False)
        items = [{"group": _py(key), "value": value_of(sub)} for key, sub in list(groups)[:MAX_GROUPS]]

    return {"group_by": group_by, "column": column, "func": func, "items": items}
