import json
from datetime import datetime

# "Импортирую инструменты FastAPI для создания маршрутов"
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional

# "Тимлид сказал использовать общий механизм подключения к базе"
from backend.db import db

# "Создаю роутер. В main.py он уже подключен"
router = APIRouter()


# ==============================================================================
# "МОДЕЛИ ДАННЫХ (Что мы ждем от фронтенда)"
# ==============================================================================

class RuleCreate(BaseModel):
    column_name: str
    rule_type: str
    params: Optional[dict] = {}

class RuleUpdate(BaseModel):
    column_name: str
    rule_type: str
    params: dict
    is_enabled: bool


# ==============================================================================
# "ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ"
# ==============================================================================

def make_rule_object(row):
    """
    "Превращает строку из базы в обычный словарь (объект), 
    чтобы отдать его фронтенду"
    """
    # "Достаю JSON-строку из базы и превращаю её обратно в объект"
    params_object = json.loads(row["params_json"])

    # "В базе is_enabled хранится как 1 или 0. А фронту нужны true/false"
    is_enabled_bool = False
    if row["is_enabled"] == 1:
        is_enabled_bool = True

    # "Собираю и возвращаю готовый словарь"
    rule_object = {
        "id": row["id"],
        "dataset_id": row["dataset_id"],
        "column_name": row["column_name"],
        "rule_type": row["rule_type"],
        "params": params_object,
        "is_enabled": is_enabled_bool,
        "created_at": row["created_at"]
    }
    return rule_object


def check_rule_params(rule_type, params):
    """
    "Проверяет, правильно ли заполнены параметры правила. 
    Если всё ок — возвращает None. Если ошибка — возвращает текст ошибки."
    """
    # "Для not_null и unique параметры вообще не нужны"
    if rule_type == "not_null" or rule_type == "unique":
        return None

    # "Проверка для range (диапазон). Должны быть min и max, и это числа"
    if rule_type == "range":
        if "min" not in params:
            return "Field min is required for range type"
        if "max" not in params:
            return "Field max is required for range type"

        if type(params["min"]) != int and type(params["min"]) != float:
            return "Field min must be a number"
        if type(params["max"]) != int and type(params["max"]) != float:
            return "Field max must be a number"

        if params["min"] > params["max"]:
            return "Min cannot be greater than max"
        return None

    # "Проверка для regex. Нужен непустой шаблон (строка)"
    if rule_type == "regex":
        if "pattern" not in params:
            return "Field pattern is required for regex type"
        if type(params["pattern"]) != str:
            return "Field pattern must be a string"
        if params["pattern"] == "":
            return "Field pattern cannot be empty"
        return None

    # "Проверка для allowed_values. Нужен непустой массив"
    if rule_type == "allowed_values":
        if "values" not in params:
            return "Field values is required for allowed_values type"
        if type(params["values"]) != list:
            return "Field values must be an array"
        if len(params["values"]) == 0:
            return "Array values cannot be empty"
        return None

    # "Проверка для data_type. Тип должен быть из списка"
    if rule_type == "data_type":
        if "type" not in params:
            return "Field type is required for data_type type"
        
        allowed_types = ["int", "float", "string", "date", "boolean"]
        if params["type"] not in allowed_types:
            return "Type must be one of: int, float, string, date, boolean"
        return None

    return "Unknown rule type"


def check_dataset_and_column(conn, dataset_id, column_name):
    """
    "Проверяет, что датасет существует, и что в нём есть нужная колонка. 
    Принимает conn (подключение к базе), dataset_id и column_name."
    """
    # "Ищу датасет в базе по его ID"
    dataset_row = conn.execute(
        "SELECT columns_json FROM datasets WHERE id = ?",
        (dataset_id,)
    ).fetchone()

    # "Если датасета нет — возвращаю ошибку"
    if dataset_row is None:
        return "Dataset not found"

    # "Достаю строку со столбцами (это JSON-массив) и превращаю её в список"
    columns_json_string = dataset_row["columns_json"]
    columns_list = json.loads(columns_json_string)

    # "Если нужной колонки нет в списке — возвращаю ошибку"
    if column_name not in columns_list:
        return "Column not found in dataset"

    # "Если всё хорошо — ошибок нет"
    return None


# ==============================================================================
# "МАРШРУТ 1: СОЗДАТЬ ПРАВИЛО (POST)"
# ==============================================================================

@router.post("/api/datasets/{dataset_id}/rules", status_code=201)
def create_rule(dataset_id: int, rule_data: RuleCreate):
    # "Беру параметры. Если их нет, то пустой словарь"
    params = rule_data.params or {}

    # "Проверяю, что тип правила из списка разрешенных"
    allowed_rule_types = [
        "not_null", "unique", "range", "regex", "allowed_values", "data_type"
    ]
    if rule_data.rule_type not in allowed_rule_types:
        raise HTTPException(status_code=400, detail="Unsupported rule type")

    # "Проверяю параметры правила (например, что min не больше max)"
    params_error = check_rule_params(rule_data.rule_type, params)
    if params_error is not None:
        raise HTTPException(status_code=400, detail=params_error)

    # "Открываю соединение с базой через with. В конце оно закроется само"
    with db() as conn:
        
        # "Проверяю, что датасет и колонка существуют"
        dataset_error = check_dataset_and_column(conn, dataset_id, rule_data.column_name)
        if dataset_error is not None:
            raise HTTPException(status_code=404, detail=dataset_error)

        # "Готовлю текущую дату в нужном формате"
        current_time = datetime.utcnow()
        created_at_string = current_time.strftime("%Y-%m-%dT%H:%M:%SZ")

        # "Сохраняю правило. is_enabled = 1 (включено по умолчанию)"
        insert_query = (
            "INSERT INTO validation_rules "
            "(dataset_id, column_name, rule_type, params_json, is_enabled, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)"
        )
        cursor = conn.execute(
            insert_query,
            (dataset_id, rule_data.column_name, rule_data.rule_type, json.dumps(params), 1, created_at_string)
        )

        # "Достаю созданное правило по его ID, чтобы отдать фронтенду"
        new_row = conn.execute(
            "SELECT * FROM validation_rules WHERE id = ?",
            (cursor.lastrowid,)
        ).fetchone()

        # "Превращаю строку в объект"
        response_object = make_rule_object(new_row)

    # "Возвращаю ответ с кодом 201"
    return response_object


# ==============================================================================
# "МАРШРУТ 2: ПОЛУЧИТЬ СПИСОК ПРАВИЛ (GET)"
# ==============================================================================

@router.get("/api/datasets/{dataset_id}/rules")
def get_rules(dataset_id: int):
    # "Открываю соединение с базой"
    with db() as conn:
        
        # "Проверяю, что датасет существует"
        dataset_row = conn.execute(
            "SELECT id FROM datasets WHERE id = ?",
            (dataset_id,)
        ).fetchone()

        if dataset_row is None:
            raise HTTPException(status_code=404, detail="Dataset not found")

        # "Достаю все правила для этого датасета"
        rows = conn.execute(
            "SELECT * FROM validation_rules WHERE dataset_id = ? ORDER BY id",
            (dataset_id,)
        ).fetchall()

        # "Создаю пустой список и наполняю его объектами правил"
        items_list = []
        for row in rows:
            rule_object = make_rule_object(row)
            items_list.append(rule_object)

    # "Возвращаю список и общее количество"
    return {
        "items": items_list,
        "total": len(items_list)
    }


# ==============================================================================
# "МАРШРУТ 3: ИЗМЕНИТЬ ПРАВИЛО (PUT)"
# ==============================================================================

@router.put("/api/validation-rules/{rule_id}")
def update_rule(rule_id: int, rule_data: RuleUpdate):
    # "Проверяю тип правила"
    allowed_rule_types = [
        "not_null", "unique", "range", "regex", "allowed_values", "data_type"
    ]
    if rule_data.rule_type not in allowed_rule_types:
        raise HTTPException(status_code=400, detail="Unsupported rule type")

    # "Проверяю параметры"
    params_error = check_rule_params(rule_data.rule_type, rule_data.params)
    if params_error is not None:
        raise HTTPException(status_code=400, detail=params_error)

    with db() as conn:
        # "Ищу правило по ID, чтобы узнать, к какому датасету оно привязано"
        rule_row = conn.execute(
            "SELECT dataset_id FROM validation_rules WHERE id = ?",
            (rule_id,)
        ).fetchone()

        if rule_row is None:
            raise HTTPException(status_code=404, detail="Rule not found")

        # "Запоминаю ID датасета"
        dataset_id = rule_row["dataset_id"]

        # "Проверяю, что новая колонка есть в этом датасете"
        dataset_error = check_dataset_and_column(conn, dataset_id, rule_data.column_name)
        if dataset_error is not None:
            raise HTTPException(status_code=404, detail=dataset_error)

        # "Перевожу true/false в 1/0 для базы"
        is_enabled_number = 0
        if rule_data.is_enabled is True:
            is_enabled_number = 1

        # "Обновляю все поля правила (полная замена по PUT)"
        update_query = (
            "UPDATE validation_rules "
            "SET column_name = ?, rule_type = ?, params_json = ?, is_enabled = ? "
            "WHERE id = ?"
        )
        conn.execute(
            update_query,
            (rule_data.column_name, rule_data.rule_type, json.dumps(rule_data.params), is_enabled_number, rule_id)
        )

        # "Достаю обновлённую запись"
        updated_row = conn.execute(
            "SELECT * FROM validation_rules WHERE id = ?",
            (rule_id,)
        ).fetchone()

        response_object = make_rule_object(updated_row)

    return response_object


# ==============================================================================
# "МАРШРУТ 4: УДАЛИТЬ ПРАВИЛО (DELETE)"
# ==============================================================================

@router.delete("/api/validation-rules/{rule_id}")
def delete_rule(rule_id: int):
    with db() as conn:
        # "Сначала проверяю, существует ли такое правило"
        rule_row = conn.execute(
            "SELECT id FROM validation_rules WHERE id = ?",
            (rule_id,)
        ).fetchone()

        if rule_row is None:
            raise HTTPException(status_code=404, detail="Rule not found")

        # "Удаляю правило"
        conn.execute(
            "DELETE FROM validation_rules WHERE id = ?",
            (rule_id,)
        )

    return {"ok": True}