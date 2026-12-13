"""Смоук-тест F12 (валидация датасета) по контракту sample_data/F12_API_Contract.md.

Запуск из корня проекта:  pytest test_f12_validate.py -q
"""

import os
import tempfile
from pathlib import Path

_tmpdir = tempfile.mkdtemp(prefix="f12_test_")
os.environ["DB_PATH"] = str(Path(_tmpdir) / "test.db")

import pandas as pd  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.db import db, init_db  # noqa: E402
from backend.main import app  # noqa: E402

client = TestClient(app)
TMP = Path(_tmpdir)

# idx name   age   email         city
df = pd.DataFrame(
    {
        "name": ["Анна", "Борис", "Анна", "Вера", "Гоша", None],
        "age": ["30", None, "30", "45", "abc", "50"],
        "email": ["anna@x.com", "boris@x.com", "anna@x.com", "anna@x.com", "gosha@x.com", "dina@x.com"],
        "city": ["Москва", "Казань", "Москва", "Москва", "Казань", "Самара"],
    }
)
CSV = TMP / "people.csv"
df.to_csv(CSV, index=False, encoding="utf-8-sig")

init_db()

with db() as conn:
    cur = conn.execute(
        "INSERT INTO datasets (name, original_filename, source_type, file_path, "
        "row_count, columns_json) VALUES (?, ?, ?, ?, ?, ?)",
        ("Люди", CSV.name, "csv", str(CSV), len(df), '["name","age","email","city"]'),
    )
    DS_ID = cur.lastrowid

    # Включённые правила: not_null(name), unique(email), range(age 0..40), data_type(age int),
    # allowed_values(city); одно выключенное правило не должно учитываться
    rules = [
        ("name", "not_null", "{}", 1),
        ("email", "unique", "{}", 1),
        ("age", "range", '{"min": 0, "max": 40}', 1),
        ("age", "data_type", '{"type": "int"}', 1),
        ("city", "allowed_values", '{"values": ["Москва", "Казань", "Самара"]}', 1),
        ("name", "regex", '{"pattern": "^A"}', 0),  # is_enabled = 0
    ]
    for col, rtype, params, enabled in rules:
        conn.execute(
            "INSERT INTO validation_rules (dataset_id, column_name, rule_type, params_json, is_enabled) "
            "VALUES (?, ?, ?, ?, ?)",
            (DS_ID, col, rtype, params, enabled),
        )

# Ожидания
# missing_value: idx1 (age), idx5 (name) -> 2
# duplicate: idx2 (повтор строки 0) -> 1
# inconsistent_value: idx4 ('abc' в числовом age) -> 1
# rule_violation: not_null idx5 (1) + unique email idx2, idx3 (2) + range age idx3=45, idx5=50 (2)
#                 + data_type age idx4 (1) + allowed_values 0 = 6
EXP_MISSING, EXP_DUP, EXP_INCONS, EXP_RULE = 2, 1, 1, 6
EXP_ISSUES = EXP_MISSING + EXP_DUP + EXP_INCONS + EXP_RULE

checks = []


def check(name, cond):
    checks.append((name, bool(cond)))


def test_all():
    paths = app.openapi()["paths"]
    check("маршрут POST /api/datasets/{dataset_id}/validate есть",
          "/api/datasets/{dataset_id}/validate" in paths)
    check("маршрут GET /api/validation-runs/{run_id} есть",
          "/api/validation-runs/{run_id}" in paths)
    check("маршрут GET /api/validation-runs/{run_id}/issues есть",
          "/api/validation-runs/{run_id}/issues" in paths)

    # 1. Запуск проверки
    r = client.post(f"/api/datasets/{DS_ID}/validate")
    check("POST validate: 201", r.status_code == 201)
    run = r.json()
    RUN_ID = run.get("run_id")
    check("run_id получен", RUN_ID is not None)
    check("status completed", run.get("status") == "completed")
    check("total_rows = 6", run.get("total_rows") == 6)
    check("issues_count фактический", run.get("issues_count") == EXP_ISSUES)
    s = run.get("summary", {})
    check("summary.missing_values", s.get("missing_values") == EXP_MISSING)
    check("summary.duplicates", s.get("duplicates") == EXP_DUP)
    check("summary.inconsistent_values", s.get("inconsistent_values") == EXP_INCONS)
    check("summary.rule_violations (выключенное правило проигнорировано)",
          s.get("rule_violations") == EXP_RULE)

    # 2. Сводка запуска
    rg = client.get(f"/api/validation-runs/{RUN_ID}")
    check("GET run: 200", rg.status_code == 200)
    jg = rg.json()
    check("GET run: те же счётчики",
          jg["issues_count"] == EXP_ISSUES and jg["summary"]["missing_values"] == EXP_MISSING)
    check("GET run: dataset_id", jg["dataset_id"] == DS_ID)

    # 3. Список проблем
    ri = client.get(f"/api/validation-runs/{RUN_ID}/issues")
    check("GET issues: 200", ri.status_code == 200)
    ji = ri.json()
    check("issues: ключи items/total/page/page_size",
          set(ji) == {"items", "total", "page", "page_size"})
    check("issues: total = фактическому числу", ji["total"] == EXP_ISSUES)
    check("issues: default page_size 25", ji["page_size"] == 25)
    fields_ok = all(
        set(i) == {"row_index", "column_name", "issue_type", "value", "message"}
        for i in ji["items"]
    )
    check("issues: у записей поля по контракту", fields_ok)
    types = {i["issue_type"] for i in ji["items"]}
    check("issues: встречаются все 4 типа", types == {"missing_value", "duplicate", "inconsistent_value", "rule_violation"})
    dup_issues = [i for i in ji["items"] if i["issue_type"] == "duplicate"]
    check("duplicate: row_index 2, column_name null", dup_issues and dup_issues[0]["row_index"] == 2 and dup_issues[0]["column_name"] is None)
    uniq = [i for i in ji["items"] if i["issue_type"] == "rule_violation" and i["column_name"] == "email"]
    check("unique: нарушен на строках 2 и 3", sorted(i["row_index"] for i in uniq) == [2, 3])
    rng = [i for i in ji["items"] if i["issue_type"] == "rule_violation" and i["column_name"] == "age" and "range" in (i["message"] or "")]
    check("range: возраст 45 и 50 вне 0..40",
          sorted(i["row_index"] for i in rng) == [3, 5])

    # 4. Фильтр по типу и пагинация
    rt = client.get(f"/api/validation-runs/{RUN_ID}/issues", params={"issue_type": "rule_violation"})
    check("фильтр issue_type=rule_violation: total 6", rt.json()["total"] == EXP_RULE)
    rp = client.get(f"/api/validation-runs/{RUN_ID}/issues", params={"page": 2, "page_size": 25})
    jp = rp.json()
    check("пагинация: page 2 возвращает остаток",
          jp["page"] == 2 and len(jp["items"]) == max(EXP_ISSUES - 25, 0) and jp["total"] == EXP_ISSUES)

    # 5. Повторный запуск — новый run_id
    r2 = client.post(f"/api/datasets/{DS_ID}/validate")
    check("повторный запуск даёт новый run_id", r2.json()["run_id"] != RUN_ID)

    # 6. Ошибки
    r404v = client.post("/api/datasets/999/validate")
    check("validate несуществующего датасета: 404 not_found",
          r404v.status_code == 404 and r404v.json()["error"]["code"] == "not_found")
    r404r = client.get("/api/validation-runs/999")
    check("несуществующий run: 404 not_found",
          r404r.status_code == 404 and r404r.json()["error"]["code"] == "not_found")
    r404i = client.get("/api/validation-runs/999/issues")
    check("issues несуществующего run: 404", r404i.status_code == 404)
    rbadps = client.get(f"/api/validation-runs/{RUN_ID}/issues", params={"page_size": 30})
    check("page_size=30: 400 validation_error",
          rbadps.status_code == 400 and rbadps.json()["error"]["code"] == "validation_error")
    rbadp = client.get(f"/api/validation-runs/{RUN_ID}/issues", params={"page": 0})
    check("page=0: 400", rbadp.status_code == 400)
    rbadt = client.get(f"/api/validation-runs/{RUN_ID}/issues", params={"issue_type": "хак"})
    check("неизвестный issue_type: 400", rbadt.status_code == 400)

    # 7. Датасет без проблем — нулевые счётчики
    clean = pd.DataFrame({"a": [1, 2, 3], "b": ["x", "y", "z"]})
    CLEAN = TMP / "clean.csv"
    clean.to_csv(CLEAN, index=False, encoding="utf-8-sig")
    with db() as conn:
        cur = conn.execute(
            "INSERT INTO datasets (name, original_filename, source_type, file_path, "
            "row_count, columns_json) VALUES (?, ?, ?, ?, ?, ?)",
            ("Чистый", CLEAN.name, "csv", str(CLEAN), 3, '["a","b"]'),
        )
        CLEAN_ID = cur.lastrowid
    rc = client.post(f"/api/datasets/{CLEAN_ID}/validate")
    jc = rc.json()
    check("чистый датасет: issues_count 0, status completed",
          jc["issues_count"] == 0 and jc["status"] == "completed")
    rci = client.get(f"/api/validation-runs/{jc['run_id']}/issues")
    check("чистый датасет: пустой список проблем", rci.json()["items"] == [])

    failed = [n for n, ok in checks if not ok]
    for n, ok in checks:
        print(("PASS" if ok else "FAIL"), n)
    assert not failed, f"Провалено проверок: {len(failed)} -> {failed}"
    print(f"\nИтого: {len(checks) - len(failed)}/{len(checks)} проверок прошло")
