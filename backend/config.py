import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

DB_PATH = Path(os.getenv("DB_PATH", ROOT / "data" / "app.db"))
UPLOAD_DIR = ROOT / "data" / "uploads"
FRONTEND_DIR = ROOT / "frontend"