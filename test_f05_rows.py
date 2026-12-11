"""Смоук-тест F5 (GET /api/datasets/{id}/rows) по контракту sample_data/F5_API_Contract.md.

Запуск из корня проекта:  pytest test_f05_rows.py -q
Использует временную БД (DB_PATH) и временные CSV/JSON-файлы.
"""

import json
import os
import tempfile
from pathlib import Path

# DB_PATH нужно выставить ДО импорта backend.config
_tmpdir = tempfile.mkdtemp(prefix="f05_test_")
os.environ["DB_PATH"] = str(Path(_tmpdir) / "test.db")

import pandas as pd  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.db import init_db  # noqa: E402
from backend.main import app  # noqa: E402

client = TestClient(app)

TMP = Path(_tmpdir)

# --- Датасет 1: 60 строк CSV (пагинация, сортировка, фильтр, NaN) ---
rows = []
for i in range(60):
    rows.append(
        {
            "id": i + 1,
            "product": f"Товар {i % 10}",
            "price": float(i * 10) if i % 7 else float("nan"),
            "city": ["Москва", "Казань", None][i % 3],
        }
    )
df_csv = pd.DataFrame(rows)
CSV_PATH = TMP / "sales.csv"
df_csv.to_csv(CSV_PATH, index=False, encoding="utf-8-sig")

# --- Датасет 2: JSON ---
JSON_PATH = TMP / "data.json"
JSON_PATH.write_text(
    json.dumps([{"name": "Ann", "age": 25}, {"name": "Bob", "age": 31}], ensure_ascii=False),
    encoding="utf-8",
)


def _insert_dataset(name, source_type, path, row_count, columns):
    with_s = __import__("backend.db", fromlist=["db"]).db()
    with with_s as conn:
        cur = conn.execute(
            "INSERT INTO datasets (name, original_filename, source_type, "
            "file_path, row_count, columns_json) VALUES (?, ?, ?, ?, ?, ?)",
            (name, path.name, source_type, str(path), row_count, json.dumps(columns)),
        )
        return cur.lastrowid


init_db()
DS_CSV_ID = _insert_dataset("CSV тест", "csv", CSV_PATH, 60, list(df_csv.columns))
DS_JSON_ID = _insert_dataset("JSON тест", "json", JSON_PATH, 2, ["name", "age"])

checks = []


def check(name, cond):
    checks.append((name, bool(cond)))


def test_all():
    # 1. Маршрут существует (префикс /api добавлен main.py)
    paths = app.openapi()["paths"]
    check("маршрут /api/datasets/{dataset_id}/rows есть",
          "/api/datasets/{dataset_id}/rows" in paths)

    # 2. Базовый запрос: только страница, не весь датасет
    r = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"page_size": 25})
    check("200 на базовый запрос", r.status_code == 200)
    body = r.json()
    check("ключи ответа по контракту",
          set(body) == {"columns", "rows", "page", "page_size", "total"})
    check("на странице 25 строк, не 60", len(body["rows"]) == 25)
    check("total = 60", body["total"] == 60)
    check("columns правильные", body["columns"] == ["id", "product", "price", "city"])

    # 3. Пагинация
    r1 = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"page": 1, "page_size": 25})
    r2 = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"page": 2, "page_size": 25})
    r3 = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"page": 3, "page_size": 25})
    check("страница 1: 25 строк", len(r1.json()["rows"]) == 25)
    check("страница 2: 25 строк", len(r2.json()["rows"]) == 25)
    check("страница 3: 10 строк", len(r3.json()["rows"]) == 10)
    check("страницы не пересекаются",
          r1.json()["rows"][0]["id"] != r2.json()["rows"][0]["id"])

    # 4. Размеры страницы 25/50/100
    for ps in (25, 50, 100):
        rr = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"page_size": ps})
        check(f"page_size={ps} допустим", rr.status_code == 200)

    # 5. Сортировка asc/desc, NaN в конце
    ra = client.get(f"/api/datasets/{DS_CSV_ID}/rows",
                    params={"sort_by": "price", "sort_dir": "asc", "page_size": 100})
    prices = [row["price"] for row in ra.json()["rows"]]
    nums = [p for p in prices if p is not None]
    check("sort asc по возрастанию", nums == sorted(nums))
    check("NaN оказался null в ответе", prices[-1] is None or None in prices)

    rd = client.get(f"/api/datasets/{DS_CSV_ID}/rows",
                    params={"sort_by": "price", "sort_dir": "desc", "page_size": 100})
    prices_d = [row["price"] for row in rd.json()["rows"]]
    nums_d = [p for p in prices_d if p is not None]
    check("sort desc по убыванию", nums_d == sorted(nums_d, reverse=True))

    # 6. Фильтр «содержит», без учёта регистра
    rf = client.get(f"/api/datasets/{DS_CSV_ID}/rows",
                    params={"filter_col": "city", "filter_value": "моск", "page_size": 100})
    fbody = rf.json()
    check("фильтр содержит без регистра: найдено 20",
          fbody["total"] == 20 and len(fbody["rows"]) == 20)
    check("все строки содержат Москва",
          all(row["city"] == "Москва" for row in fbody["rows"]))

    # 7. Фильтр без совпадений
    r0 = client.get(f"/api/datasets/{DS_CSV_ID}/rows",
                    params={"filter_col": "city", "filter_value": "ddit"})
    check("нет совпадений: rows [] и total 0",
          r0.json()["rows"] == [] and r0.json()["total"] == 0)

    # 8. Фильтр + сортировка + пагинация вместе
    rcombo = client.get(f"/api/datasets/{DS_CSV_ID}/rows",
                        params={"filter_col": "product", "filter_value": "Товар 3",
                                "sort_by": "id", "sort_dir": "desc",
                                "page": 1, "page_size": 25})
    cbody = rcombo.json()
    ids = [row["id"] for row in cbody["rows"]]
    check("комбо: 6 строк (id 4,14,24,34,44,54)", cbody["total"] == 6)
    check("комбо: сортировка desc применилась", ids == sorted(ids, reverse=True))

    # 9. Пустые значения (None) -> null
    check("None в city передан как null",
          any(row["city"] is None for row in
              client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"page_size": 100}).json()["rows"]))

    # 10. Ошибки: датасет, столбцы, параметры
    r404 = client.get("/api/datasets/999/rows")
    check("чужой датасет: 404 not_found",
          r404.status_code == 404 and r404.json()["error"]["code"] == "not_found")

    rcol = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"sort_by": "нету"})
    check("неизвестный столбец сортировки: 400 validation_error",
          rcol.status_code == 400 and rcol.json()["error"]["code"] == "validation_error")

    rfcol = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"filter_col": "нету"})
    check("неизвестный столбец фильтра: 400", rfcol.status_code == 400)

    rps = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"page_size": 30})
    check("page_size=30: 400", rps.status_code == 400)

    rpage = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"page": 0})
    check("page=0: 400", rpage.status_code == 400)

    rdir = client.get(f"/api/datasets/{DS_CSV_ID}/rows", params={"sort_dir": "вверх"})
    check("sort_dir не asc/desc: 400", rdir.status_code == 400)

    # 11. JSON-датасет
    rj = client.get(f"/api/datasets/{DS_JSON_ID}/rows")
    check("json-датасет отдаётся", rj.status_code == 200 and rj.json()["total"] == 2)
    check("json-строки корректны", rj.json()["rows"][0]["name"] == "Ann")

    # 12. Пустой фильтр не режет строки
    rnone = client.get(f"/api/datasets/{DS_CSV_ID}/rows",
                       params={"filter_col": "city", "page_size": 100})
    check("filter_value пустой: без фильтрации", rnone.json()["total"] == 60)

    failed = [n for n, ok in checks if not ok]
    for n, ok in checks:
        print(("PASS" if ok else "FAIL"), n)
    assert not failed, f"Провалено проверок: {len(failed)} -> {failed}"
    print(f"\nИтого: {len(checks) - len(failed)}/{len(checks)} проверок прошло")
