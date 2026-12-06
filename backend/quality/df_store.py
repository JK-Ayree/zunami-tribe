"""Хранилище датасетов: чтение метаданных из БД и загрузка файла в DataFrame.

Файл был пуст — реализован минимально по потребностям F5.
Не дублирует загрузку файлов (это задача F4) и не переписывает схему:
данные о датасетах читаются из таблицы `datasets` через backend.db.

Используется F5 (строки) и может переиспользоваться F7/F11/F12.
"""

import json
from pathlib import Path

import pandas as pd

from backend.db import db


def get_dataset_meta(dataset_id):
    """Возвращает метаданные датасета из БД или None, если его нет."""
    with db() as conn:
        row = conn.execute(
            "SELECT id, name, original_filename, source_type, file_path, "
            "row_count, columns_json, created_at "
            "FROM datasets WHERE id = ?",
            (dataset_id,),
        ).fetchone()

    if row is None:
        return None

    return {
        "id": row["id"],
        "name": row["name"],
        "original_filename": row["original_filename"],
        "source_type": row["source_type"],
        "file_path": row["file_path"],
        "row_count": row["row_count"],
        "columns": json.loads(row["columns_json"]),
        "created_at": row["created_at"],
    }


def get_dataset(dataset_id):
    """Загружает датасет в DataFrame по пути из БД.

    Возвращает None, если файла нет на диске.
    """
    meta = get_dataset_meta(dataset_id)
    if meta is None:
        raise ValueError(f"Dataset {dataset_id} not found")

    file_path = Path(meta["file_path"])
    if not file_path.exists():
        return None

    if meta["source_type"] == "csv":
        return pd.read_csv(file_path)
    if meta["source_type"] == "json":
        return pd.read_json(file_path)

    raise ValueError(f"Unsupported source_type: {meta['source_type']}")
