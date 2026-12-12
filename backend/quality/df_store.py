"""Хранилище DataFrame датасетов в data/uploads/.

Публичный интерфейс для F4, F5, F10-F13:

    from backend.quality import df_store
    df = df_store.load_df(dataset_id)                # исходные данные
    df = df_store.load_df(dataset_id, cleaned=True)  # очищенные (если есть)
    df_store.save_df(dataset_id, df, cleaned=True)   # сохранить очищенные

load_df бросает FileNotFoundError, если файла нет.
"""
import json
import logging
from pathlib import Path
from backend.config import ROOT, UPLOAD_DIR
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

    raw_path = Path(meta["file_path"]) if meta["file_path"] else path_for(dataset_id)
    file_path = raw_path if raw_path.is_absolute() else (ROOT / raw_path)
    if not file_path.exists():
        return None

    suffix = file_path.suffix.lower()
    if suffix == ".pkl":
        return pd.read_pickle(file_path)
    if suffix == ".csv":
        return pd.read_csv(file_path)
    if suffix == ".json":
        return pd.read_json(file_path)

    raise ValueError(f"Unsupported file format: {suffix}")

log = logging.getLogger("app")


def path_for(dataset_id: int, cleaned: bool = False) -> Path:
    suffix = "_cleaned" if cleaned else ""
    return UPLOAD_DIR / f"{dataset_id}{suffix}.pkl"


def relative_path(path: Path) -> str:
    """Путь для записи в БД, например data/uploads/5.pkl (всегда со слэшами)."""
    return path.relative_to(ROOT).as_posix()


def save_df(dataset_id: int, df: pd.DataFrame, cleaned: bool = False) -> Path:
    """Атомарно записывает DataFrame (сначала во временный файл)."""
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    target = path_for(dataset_id, cleaned)
    tmp = target.with_name(target.name + ".tmp")
    try:
        df.to_pickle(tmp, compression=None)
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)
    return target


def load_df(dataset_id: int, cleaned: bool = False) -> pd.DataFrame:
    path = path_for(dataset_id, cleaned)
    if not path.exists():
        raise FileNotFoundError(f"Файл данных датасета {dataset_id} не найден: {path}")
    return pd.read_pickle(path)


def delete_files(dataset_id: int) -> None:
    """Удаляет исходный и очищенный файлы. Отсутствие файла не ошибка."""
    for cleaned in (False, True):
        try:
            path_for(dataset_id, cleaned).unlink(missing_ok=True)
        except OSError:
            log.exception("Не удалось удалить файл датасета %s", dataset_id)
