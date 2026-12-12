import pandas as pd
from fastapi import APIRouter
from backend.db import db
from backend.errors import ApiError

router = APIRouter()


@router.get("/datasets/{dataset_id}/profile")
def get_dataset_profile(dataset_id: int):
    with db() as conn:
        dataset_record = conn.execute(
            "SELECT name, original_filename, file_path FROM datasets WHERE id = ?",
            (dataset_id,)
        ).fetchone()

        if dataset_record is None:
            raise ApiError("not_found", "Dataset not found", 404)

        file_location = dataset_record["file_path"]

    try:
        dataset_table = pd.read_pickle(file_location)
    except Exception:
        raise ApiError("processing_error", "Error reading file", 400)

    total_rows = len(dataset_table)
    total_columns = len(dataset_table.columns)
    
    duplicate_rows_count = 0
    if total_rows > 0:
        duplicate_rows_count = int(dataset_table.duplicated().sum())

    columns_statistics = []
    
    for column_name in dataset_table.columns:
        column_values = dataset_table[column_name]
        
        pandas_type = str(column_values.dtype)
        final_type = "other"
        
        if "int" in pandas_type:
            final_type = "int"
        elif "float" in pandas_type:
            final_type = "float"
        elif "bool" in pandas_type:
            final_type = "boolean"
        elif "datetime" in pandas_type:
            final_type = "date"
        elif pandas_type == "object":
            final_type = "string"

        missing_values_count = int(column_values.isnull().sum())
        filled_values_count = total_rows - missing_values_count
        
        missing_percentage_value = 0.0
        if total_rows > 0:
            missing_percentage_value = (missing_values_count / total_rows) * 100
            missing_percentage_value = round(missing_percentage_value, 2)
            
        unique_values_count = int(column_values.nunique())

        one_column_info = {
            "name": column_name,
            "dtype": final_type,
            "filled_count": filled_values_count,
            "missing_count": missing_values_count,
            "missing_percent": missing_percentage_value,
            "unique_count": unique_values_count
        }
        
        columns_statistics.append(one_column_info)

    response_body = {
        "dataset_id": dataset_id,
        "name": dataset_record["name"],
        "original_filename": dataset_record["original_filename"],
        "row_count": total_rows,
        "column_count": total_columns,
        "duplicate_count": duplicate_rows_count,
        "columns": columns_statistics
    }
    
    return response_body