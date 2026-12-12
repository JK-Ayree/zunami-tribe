import io
import pandas as pd
from fastapi import APIRouter, Response
from backend.db import db
from backend.errors import ApiError

router = APIRouter()


@router.get("/validation-runs/{run_id}/export")
def export_validation_report(run_id: int, format: str = "csv"):
    with db() as conn:
        run_record = conn.execute(
            "SELECT * FROM validation_runs WHERE id = ?",
            (run_id,)
        ).fetchone()

        if run_record is None:
            raise ApiError("not_found", "Validation run not found", 404)

        issues_records = conn.execute(
            "SELECT row_index, column_name, issue_type, value, message FROM validation_issues WHERE run_id = ?",
            (run_id,)
        ).fetchall()

    issues_list = []
    for row in issues_records:
        one_issue = {
            "row_index": row["row_index"],
            "column_name": row["column_name"],
            "issue_type": row["issue_type"],
            "value": row["value"],
            "message": row["message"]
        }
        issues_list.append(one_issue)

    if format == "json":
        final_json = {
            "run_id": run_id,
            "summary": dict(run_record),
            "issues": issues_list
        }
        return final_json
        
    elif format == "csv":
        if len(issues_list) == 0:
            empty_row = {"row_index": "", "column_name": "", "issue_type": "", "value": "", "message": ""}
            issues_list.append(empty_row)

        table = pd.DataFrame(issues_list)
        
        text_buffer = io.StringIO()
        table.to_csv(text_buffer, index=False)
        
        text_string = text_buffer.getvalue()
        csv_bytes = text_string.encode("utf-8-sig")

        filename = f"validation_report_{run_id}.csv"
        headers = {"Content-Disposition": f"attachment; filename={filename}"}
        
        return Response(content=csv_bytes, media_type="text/csv", headers=headers)
        
    else:
        raise ApiError("validation_error", "Invalid format", 400)


@router.get("/datasets/{dataset_id}/export")
def export_cleaned_dataset(dataset_id: int, clean: bool = False, format: str = "csv"):
    if clean is not True:
        raise ApiError("validation_error", "Clean parameter must be true", 400)
        
    if format != "csv":
        raise ApiError("validation_error", "Only csv format is supported here", 400)

    with db() as conn:
        dataset_record = conn.execute(
            "SELECT has_cleaned, cleaned_file_path FROM datasets WHERE id = ?",
            (dataset_id,)
        ).fetchone()

        if dataset_record is None:
            raise ApiError("not_found", "Dataset not found", 404)

        if dataset_record["has_cleaned"] == 0 or not dataset_record["cleaned_file_path"]:
            raise ApiError("not_found", "Cleaned data is not ready", 404)

        cleaned_file_location = dataset_record["cleaned_file_path"]

    try:
        cleaned_table = pd.read_pickle(cleaned_file_location)
    except Exception:
        raise ApiError("processing_error", "Error reading cleaned file", 400)

    text_buffer = io.StringIO()
    cleaned_table.to_csv(text_buffer, index=False, na_rep="")
    
    text_string = text_buffer.getvalue()
    csv_bytes = text_string.encode("utf-8-sig")

    filename = f"dataset_{dataset_id}_cleaned.csv"
    headers = {"Content-Disposition": f"attachment; filename={filename}"}
    
    return Response(content=csv_bytes, media_type="text/csv", headers=headers)