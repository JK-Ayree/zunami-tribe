"""Хранилище DataFrame датасетов в data/uploads/.

Публичный интерфейс для F5, F10-F13:

    from backend.quality import df_store
    df = df_store.load_df(dataset_id)                # исходные данные
    df = df_store.load_df(dataset_id, cleaned=True)  # очищенные (если есть)
    df_store.save_df(dataset_id, df, cleaned=True)   # сохранить очищенные

load_df бросает FileNotFoundError, если файла нет.
"""
import logging
from pathlib import Path

import pandas as pd

from backend.config import ROOT, UPLOAD_DIR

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