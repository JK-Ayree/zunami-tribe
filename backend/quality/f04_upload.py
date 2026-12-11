"""F4 — загрузка CSV/JSON.

Эндпоинты (префикс /api добавляет main.py):
    POST   /datasets        multipart: file, name  -> 201 + описание датасета
    GET    /datasets        -> {"items": [...], "total": N}
    DELETE /datasets/{id}   -> 204, каскадно удаляет связанные записи и файлы

Для других модулей:
    from backend.quality.f04_upload import get_dataset
    row = get_dataset(dataset_id)   # dict или None
"""
import csv
import io
import json
import logging
from pathlib import Path

import pandas as pd
from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from backend.core.f03_events import add_event
from backend.db import db
from backend.errors import ApiError
from backend.quality import df_store

log = logging.getLogger("app")

router = APIRouter(tags=["datasets"])

MAX_FILE_SIZE = 20 * 1024 * 1024  # 20 МБ
MAX_ROWS = 100_000
MAX_NAME_LEN = 200
ALLOWED_EXTENSIONS = {".csv": "csv", ".json": "json"}
CSV_DELIMITERS = (",", ";")
EVENT_SOURCE = "quality"

_COLUMNS = "id, name, original_filename, source_type, row_count, columns_json, has_cleaned, created_at"


# ------------------------------------------------------------ ошибки

def _bad_request(detail: str) -> HTTPException:
    return HTTPException(status_code=400, detail=detail)


# ------------------------------------------------------------ чтение файла

def _read_upload(file: UploadFile) -> bytes:
    """Читает файл кусками и прерывает чтение, как только превышен лимит."""
    buf = bytearray()
    while True:
        chunk = file.file.read(1024 * 1024)
        if not chunk:
            break
        buf.extend(chunk)
        if len(buf) > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=413,
                detail=f"Файл слишком большой: максимум {MAX_FILE_SIZE // (1024 * 1024)} МБ",
            )
    return bytes(buf)


def _decode_csv(raw: bytes) -> str:
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        pass
    try:
        return raw.decode("cp1251")
    except UnicodeDecodeError:
        raise _bad_request("Не удалось определить кодировку CSV: поддерживаются UTF-8 и cp1251")


def _detect_delimiter(text: str) -> str:
    sample = text[:16384]
    try:
        return csv.Sniffer().sniff(sample, delimiters="".join(CSV_DELIMITERS)).delimiter
    except csv.Error:
        # Sniffer не справился (например, один столбец или нестандартные данные):
        # берём тот разделитель, которого больше в заголовке.
        header = sample.splitlines()[0] if sample else ""
        return max(CSV_DELIMITERS, key=header.count)


def _parse_csv(raw: bytes) -> pd.DataFrame:
    text = _decode_csv(raw)
    if not text.strip():
        raise _bad_request("CSV-файл пуст")
    sep = _detect_delimiter(text)

    # pandas молча обрезает/сдвигает строки, где полей больше, чем в заголовке, — ловим это сами.
    reader = csv.reader(io.StringIO(text), delimiter=sep)
    header_len = len(next(reader, []))
    for line_no, fields in enumerate(reader, start=2):
        if len(fields) > header_len:
            raise _bad_request(
                f"Строка {line_no} содержит {len(fields)} полей, а в заголовке {header_len}: "
                "проверьте разделитель , или ; и кавычки"
            )
    try:
        return pd.read_csv(io.StringIO(text), sep=sep, index_col=False, on_bad_lines="error")
    except pd.errors.EmptyDataError:
        raise _bad_request("CSV-файл пуст")
    except (pd.errors.ParserError, ValueError) as exc:
        raise _bad_request(f"Не удалось разобрать CSV (проверьте разделитель , или ; и структуру строк): {exc}")


def _parse_json(raw: bytes) -> pd.DataFrame:
    try:
        data = json.loads(raw.decode("utf-8-sig"))
    except UnicodeDecodeError:
        raise _bad_request("JSON должен быть в кодировке UTF-8")
    except json.JSONDecodeError as exc:
        raise _bad_request(f"Некорректный JSON: {exc.msg} (строка {exc.lineno}, столбец {exc.colno})")

    if not isinstance(data, list):
        raise _bad_request("JSON должен содержать массив объектов, например [{\"a\": 1}, {\"a\": 2}]")
    if not data:
        raise _bad_request("JSON содержит пустой массив")
    for i, item in enumerate(data):
        if not isinstance(item, dict):
            raise _bad_request(f"Элемент массива №{i + 1} не является объектом: ожидается массив объектов")
    return pd.DataFrame(data)


def _parse_file(source_type: str, raw: bytes) -> pd.DataFrame:
    df = _parse_csv(raw) if source_type == "csv" else _parse_json(raw)

    if len(df.columns) == 0:
        raise _bad_request("В файле не найдено ни одного столбца")
    if len(df) == 0:
        raise _bad_request("В файле нет строк с данными")
    if len(df) > MAX_ROWS:
        raise ApiError("row_limit_exceeded", "Dataset exceeds 100000 rows", 400)

    df.columns = [str(c) for c in df.columns]
    return df


# ------------------------------------------------------------ сериализация

def _row_to_dict(row) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "original_filename": row["original_filename"],
        "source_type": row["source_type"],
        "row_count": row["row_count"],
        "columns": json.loads(row["columns_json"]),
        "has_cleaned": bool(row["has_cleaned"]),
        "created_at": row["created_at"],
    }


def get_dataset(dataset_id: int) -> dict | None:
    """Описание датасета в том же формате, что и в API, или None."""
    with db() as conn:
        row = conn.execute(f"SELECT {_COLUMNS} FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
    return _row_to_dict(row) if row else None


# ------------------------------------------------------------ API

@router.post("/datasets", status_code=201)
def upload_dataset(
    file: UploadFile | None = File(None),
    name: str = Form(""),
):
    if file is None or not file.filename:
        raise _bad_request("Файл не выбран")

    original_filename = Path(file.filename.replace("\\", "/")).name
    source_type = ALLOWED_EXTENSIONS.get(Path(original_filename).suffix.lower())
    if source_type is None:
        raise _bad_request("Неподдерживаемый формат файла: разрешены только .csv и .json")

    dataset_name = name.strip() or Path(original_filename).stem
    if len(dataset_name) > MAX_NAME_LEN:
        raise _bad_request(f"Название слишком длинное: максимум {MAX_NAME_LEN} символов")

    raw = _read_upload(file)
    if not raw:
        raise _bad_request("Файл пуст")

    df = _parse_file(source_type, raw)
    columns = list(df.columns)

    dataset_id = None
    try:
        with db() as conn:
            cur = conn.execute(
                "INSERT INTO datasets (name, original_filename, source_type, file_path, row_count, columns_json) "
                "VALUES (?, ?, ?, '', ?, ?)",
                (dataset_name, original_filename, source_type, len(df), json.dumps(columns, ensure_ascii=False)),
            )
            dataset_id = cur.lastrowid
            path = df_store.save_df(dataset_id, df)
            conn.execute("UPDATE datasets SET file_path = ? WHERE id = ?", (df_store.relative_path(path), dataset_id))
            add_event(
                None,
                "info",
                f"Загружен датасет «{dataset_name}» ({source_type.upper()}, {len(df)} строк, {len(columns)} столбцов)",
                source=EVENT_SOURCE,
                conn=conn,
            )
            row = conn.execute(f"SELECT {_COLUMNS} FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
    except Exception:
        # Транзакция откатилась — не оставляем «осиротевший» файл.
        if dataset_id is not None:
            df_store.delete_files(dataset_id)
        log.exception("Не удалось сохранить датасет")
        raise HTTPException(status_code=500, detail="Не удалось сохранить датасет, попробуйте ещё раз")

    return _row_to_dict(row)


@router.get("/datasets")
def list_datasets():
    """Новые сверху. Ответ: {"items": [...], "total": N}."""
    with db() as conn:
        rows = conn.execute(f"SELECT {_COLUMNS} FROM datasets ORDER BY id DESC").fetchall()
    items = [_row_to_dict(r) for r in rows]
    return {"items": items, "total": len(items)}


@router.delete("/datasets/{dataset_id}")
def delete_dataset(dataset_id: int):
    """Удаляет датасет; validation_rules/runs/issues удаляются каскадом (ON DELETE CASCADE)."""
    with db() as conn:
        row = conn.execute("SELECT name FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Датасет не найден")
        conn.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
        add_event(None, "info", f"Удалён датасет «{row['name']}»", source=EVENT_SOURCE, conn=conn)
    # Файлы удаляем после успешного коммита.
    df_store.delete_files(dataset_id)
    return {"ok": True}
