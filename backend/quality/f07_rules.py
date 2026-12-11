import json
import re
from datetime import datetime
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional
from backend.db import db

router = APIRouter()


class RuleCreate(BaseModel):
    column_name: str
    rule_type: str
    params: Optional[dict] = {}

class RuleUpdate(BaseModel):
    column_name: str
    rule_type: str
    params: dict
    is_enabled: bool


def make_rule_object(row):
    """
    Превращает строку из базы данных в словарь для ответа API.
    """
    params_object = json.loads(row["params_json"])

    is_enabled_bool = False
    if row["is_enabled"] == 1:
        is_enabled_bool = True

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
    Проверяет корректность параметров правила.
    Возвращает None, если ошибок нет, или строку с текстом ошибки.
    """
    if rule_type == "not_null" or rule_type == "unique":
        return None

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

    if rule_type == "regex":
        if "pattern" not in params:
            return "Field pattern is required for regex type"
        if type(params["pattern"]) != str:
            return "Field pattern must be a string"
        if params["pattern"] == "":
            return "Field pattern cannot be empty"
        return None

    if rule_type == "allowed_values":
        if "values" not in params:
            return "Field values is required for allowed_values type"
        if type(params["values"]) != list:
            return "Field values must be an array"
        if len(params["values"]) == 0:
            return "Array values cannot be empty"
        try:
            re.compile(params["pattern"])
        except re.error:
            return "Invalid regex pattern"
        return None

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
    Проверяет существование датасета и наличия в нём указанной колонки.
    Возвращает None, если всё в порядке, или строку с текстом ошибки.
    """
    dataset_row = conn.execute(
        "SELECT columns_json FROM datasets WHERE id = ?",
        (dataset_id,)
    ).fetchone()

    if dataset_row is None:
        return "Dataset not found"

    columns_json_string = dataset_row["columns_json"]
    columns_list = json.loads(columns_json_string)

    if column_name not in columns_list:
        return "Column not found in dataset"

    return None


@router.post("/datasets/{dataset_id}/rules", status_code=201)
def create_rule(dataset_id: int, rule_data: RuleCreate):
    params = rule_data.params or {}

    allowed_rule_types = [
        "not_null", "unique", "range", "regex", "allowed_values", "data_type"
    ]
    if rule_data.rule_type not in allowed_rule_types:
        raise HTTPException(status_code=400, detail="Unsupported rule type")

    params_error = check_rule_params(rule_data.rule_type, params)
    if params_error is not None:
        raise HTTPException(status_code=400, detail=params_error)

    with db() as conn:
        dataset_error = check_dataset_and_column(conn, dataset_id, rule_data.column_name)
        if dataset_error is not None:
            raise HTTPException(status_code=404, detail=dataset_error)

        current_time = datetime.utcnow()
        created_at_string = current_time.strftime("%Y-%m-%dT%H:%M:%SZ")

        insert_query = (
            "INSERT INTO validation_rules "
            "(dataset_id, column_name, rule_type, params_json, is_enabled, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)"
        )
        cursor = conn.execute(
            insert_query,
            (dataset_id, rule_data.column_name, rule_data.rule_type, json.dumps(params), 1, created_at_string)
        )

        new_row = conn.execute(
            "SELECT * FROM validation_rules WHERE id = ?",
            (cursor.lastrowid,)
        ).fetchone()

        response_object = make_rule_object(new_row)

    return response_object


@router.get("/datasets/{dataset_id}/rules")
def get_rules(dataset_id: int):
    with db() as conn:
        dataset_row = conn.execute(
            "SELECT id FROM datasets WHERE id = ?",
            (dataset_id,)
        ).fetchone()

        if dataset_row is None:
            raise HTTPException(status_code=404, detail="Dataset not found")

        rows = conn.execute(
            "SELECT * FROM validation_rules WHERE dataset_id = ? ORDER BY id",
            (dataset_id,)
        ).fetchall()

        items_list = []
        for row in rows:
            rule_object = make_rule_object(row)
            items_list.append(rule_object)

    return {
        "items": items_list,
        "total": len(items_list)
    }


@router.put("/validation-rules/{rule_id}")
def update_rule(rule_id: int, rule_data: RuleUpdate):
    allowed_rule_types = [
        "not_null", "unique", "range", "regex", "allowed_values", "data_type"
    ]
    if rule_data.rule_type not in allowed_rule_types:
        raise HTTPException(status_code=400, detail="Unsupported rule type")

    params_error = check_rule_params(rule_data.rule_type, rule_data.params)
    if params_error is not None:
        raise HTTPException(status_code=400, detail=params_error)

    with db() as conn:
        rule_row = conn.execute(
            "SELECT dataset_id FROM validation_rules WHERE id = ?",
            (rule_id,)
        ).fetchone()

        if rule_row is None:
            raise HTTPException(status_code=404, detail="Rule not found")

        dataset_id = rule_row["dataset_id"]

        dataset_error = check_dataset_and_column(conn, dataset_id, rule_data.column_name)
        if dataset_error is not None:
            raise HTTPException(status_code=404, detail=dataset_error)

        is_enabled_number = 0
        if rule_data.is_enabled is True:
            is_enabled_number = 1

        update_query = (
            "UPDATE validation_rules "
            "SET column_name = ?, rule_type = ?, params_json = ?, is_enabled = ? "
            "WHERE id = ?"
        )
        conn.execute(
            update_query,
            (rule_data.column_name, rule_data.rule_type, json.dumps(rule_data.params), is_enabled_number, rule_id)
        )

        updated_row = conn.execute(
            "SELECT * FROM validation_rules WHERE id = ?",
            (rule_id,)
        ).fetchone()

        response_object = make_rule_object(updated_row)

    return response_object


@router.delete("/validation-rules/{rule_id}")
def delete_rule(rule_id: int):
    with db() as conn:
        rule_row = conn.execute(
            "SELECT id FROM validation_rules WHERE id = ?",
            (rule_id,)
        ).fetchone()

        if rule_row is None:
            raise HTTPException(status_code=404, detail="Rule not found")

        conn.execute(
            "DELETE FROM validation_rules WHERE id = ?",
            (rule_id,)
        )

    return {"ok": True}
