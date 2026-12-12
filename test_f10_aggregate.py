"""Смоук-тест F10 (GET /api/datasets/{id}/aggregate) по контракту sample_data/F10_API_Contract.md.

Запуск из корня проекта:  pytest test_f10_aggregate.py -q
"""

import os
import tempfile
from pathlib import Path

_tmpdir = tempfile.mkdtemp(prefix="f10_test_")
os.environ["DB_PATH"] = str(Path(_tmpdir) / "test.db")

import pandas as pd  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.db import init_db, db  # noqa: E402
from backend.main import app  # noqa: E402

client = TestClient(app)
TMP = Path(_tmpdir)

# Датасет «Сотрудники»: город, возраст, зарплата; есть пропуски и нечисловая мусорка
df = pd.DataFrame(
    {
        "city": ["Москва", "Москва", "Казань", "Казань", "Казань", None, "Самара"],
        "age": [30, 40, 25, None, 35, 28, 33],
        "salary": [100.0, 90.0, 70.0, 50.0, 60.0, 80.0, 55.0],
        "bad_col": ["10", "20", "abc", "30", "40", "50", "60"],  # нечисловое значение
    }
)
CSV = TMP / "employees.csv"
df.to_csv(CSV, index=False, encoding="utf-8-sig")

init_db()

with db() as conn:
    cur = conn.execute(
        "INSERT INTO datasets (name, original_filename, source_type, file_path, "
        "row_count, columns_json) VALUES (?, ?, ?, ?, ?, ?)",
        ("Сотрудники", CSV.name, "csv", str(CSV), len(df), '["city","age","salary","bad_col"]'),
    )
    DS_ID = cur.lastrowid

checks = []


def check(name, cond):
    checks.append((name, bool(cond)))


def test_all():
    paths = app.openapi()["paths"]
    check("маршрут /api/datasets/{dataset_id}/aggregate есть",
          "/api/datasets/{dataset_id}/aggregate" in paths)

    # 1. mean по городу (пример из ТЗ)
    r = client.get(f"/api/datasets/{DS_ID}/aggregate",
                   params={"group_by": "city", "column": "age", "func": "mean"})
    check("200 на mean по группам", r.status_code == 200)
    body = r.json()
    check("ключи ответа по контракту",
          set(body) == {"group_by", "column", "func", "items"})
    check("group_by/column/func эхо", (body["group_by"], body["column"], body["func"]) == ("city", "age", "mean"))
    got = {i["group"]: i["value"] for i in body["items"]}
    check("mean по Москве = 35.0", got.get("Москва") == 35.0)
    check("mean по Казани = 30.0 (None не считается)", got.get("Казань") == 30.0)
    check("группа с пустым значением пропущена", "None" not in got and None not in got)

    # 2. count — непустые значения
    rc = client.get(f"/api/datasets/{DS_ID}/aggregate",
                    params={"group_by": "city", "column": "age", "func": "count"})
    gotc = {i["group"]: i["value"] for i in rc.json()["items"]}
    check("count по Москве = 2 (непустых)", gotc.get("Москва") == 2)

    # 3. sum/min/max
    rs = client.get(f"/api/datasets/{DS_ID}/aggregate",
                    params={"group_by": "city", "column": "salary", "func": "sum"})
    gots = {i["group"]: i["value"] for i in rs.json()["items"]}
    check("sum по Казани = 180.0", gots.get("Казань") == 180.0)

    rmin = client.get(f"/api/datasets/{DS_ID}/aggregate",
                      params={"group_by": "city", "column": "salary", "func": "min"})
    gotmin = {i["group"]: i["value"] for i in rmin.json()["items"]}
    check("min по Москве = 90.0", gotmin.get("Москва") == 90.0)

    rmax = client.get(f"/api/datasets/{DS_ID}/aggregate",
                      params={"group_by": "city", "column": "salary", "func": "max"})
    gotmax = {i["group"]: i["value"] for i in rmax.json()["items"]}
    check("max по Казани = 70.0", gotmax.get("Казань") == 70.0)

    # 4. Без group_by — «Все данные»
    rall = client.get(f"/api/datasets/{DS_ID}/aggregate",
                      params={"column": "salary", "func": "mean"})
    jall = rall.json()
    check("без group_by: одна группа «Все данные»",
          len(jall["items"]) == 1 and jall["items"][0]["group"] == "Все данные")
    check("без group_by: mean = 72.142857…",
          abs(jall["items"][0]["value"] - (100 + 90 + 70 + 50 + 60 + 80 + 55) / 7) < 1e-9)
    check("без group_by: group_by в ответе null", jall["group_by"] is None)

    # 5. Не более 50 групп
    big = pd.DataFrame({"g": [f"группа {i}" for i in range(60)], "v": range(60)})
    BIG = TMP / "big.csv"
    big.to_csv(BIG, index=False, encoding="utf-8-sig")
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO datasets (name, original_filename, source_type, file_path, "
            "row_count, columns_json) VALUES (?, ?, ?, ?, ?, ?)",
            ("Большой", BIG.name, "csv", str(BIG), 60, '["g","v"]'),
        )
        BIG_ID = cur.lastrowid
    rbig = client.get(f"/api/datasets/{BIG_ID}/aggregate",
                      params={"group_by": "g", "column": "v", "func": "count"})
    check("не более 50 групп в ответе", len(rbig.json()["items"]) == 50)

    # 6. Нечисловой столбец для sum -> 400 (city — полностью текстовый)
    rbad = client.get(f"/api/datasets/{DS_ID}/aggregate",
                      params={"group_by": "city", "column": "city", "func": "sum"})
    check("sum по нечисловому столбцу: 400 validation_error",
          rbad.status_code == 400 and rbad.json()["error"]["code"] == "validation_error")

    # count по нечисловому столбцу допустим
    rbadc = client.get(f"/api/datasets/{DS_ID}/aggregate",
                       params={"group_by": "city", "column": "city", "func": "count"})
    check("count по строковому столбцу: 200", rbadc.status_code == 200)

    # 7. Ошибки параметров
    rcol = client.get(f"/api/datasets/{DS_ID}/aggregate", params={"column": "нету", "func": "count"})
    check("нет столбца расчёта: 400", rcol.status_code == 400 and rcol.json()["error"]["code"] == "validation_error")

    rg = client.get(f"/api/datasets/{DS_ID}/aggregate",
                    params={"column": "age", "func": "count", "group_by": "нету"})
    check("нет столбца группировки: 400", rg.status_code == 400)

    rf = client.get(f"/api/datasets/{DS_ID}/aggregate", params={"column": "age", "func": "median"})
    check("неизвестная функция: 400 validation_error",
          rf.status_code == 400 and rf.json()["error"]["code"] == "validation_error")

    r404 = client.get("/api/datasets/999/aggregate", params={"column": "age", "func": "count"})
    check("нет датасета: 404 not_found",
          r404.status_code == 404 and r404.json()["error"]["code"] == "not_found")

    # 8. Повторный запрос после изменения параметров
    r1 = client.get(f"/api/datasets/{DS_ID}/aggregate", params={"column": "age", "func": "max"})
    r2 = client.get(f"/api/datasets/{DS_ID}/aggregate",
                    params={"group_by": "city", "column": "age", "func": "min"})
    check("повторные запросы работают", r1.status_code == 200 and r2.status_code == 200)

    failed = [n for n, ok in checks if not ok]
    for n, ok in checks:
        print(("PASS" if ok else "FAIL"), n)
    assert not failed, f"Провалено проверок: {len(failed)} -> {failed}"
    print(f"\nИтого: {len(checks) - len(failed)}/{len(checks)} проверок прошло")
