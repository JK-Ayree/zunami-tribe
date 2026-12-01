import importlib
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import APIRouter, FastAPI
from fastapi.staticfiles import StaticFiles

from backend.config import FRONTEND_DIR
from backend.db import db, init_db
from backend.errors import register_error_handlers

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("app")

# Новый модуль добавляется сюда. В файле достаточно объявить: router = APIRouter()
# Пути пишем уже без /api, префикс добавляется здесь.
ROUTER_MODULES = [
    "backend.core.f03_events",
    "backend.monitoring.f02_hosts",
    "backend.monitoring.f06_ingest",
    "backend.monitoring.f08_alert_rules",
    "backend.monitoring.f09_dashboard",
    "backend.monitoring.f14_alerts",
    "backend.quality.f04_upload",
    "backend.quality.f05_rows",
    "backend.quality.f07_rules",
    "backend.quality.f10_aggregate",
    "backend.quality.f11_profile",
    "backend.quality.f12_validate",
    "backend.quality.f13_export",
    "backend.quality.f15_import_sqlite",  # TODO тимлиду: сверить с F13, где F15 — очистка данных
    "backend.quality.f16_search",
]

MODULE_STATUS: dict[str, str] = {}  # имя -> loaded | empty | failed
LOADED_MODULES: list[object] = []

api = APIRouter(prefix="/api")


@api.get("/health")
def health():
    try:
        with db() as conn:
            conn.execute("SELECT 1")
        db_state = "ok"
    except Exception:
        log.exception("health: БД недоступна")
        db_state = "error"

    failed = [m for m, s in MODULE_STATUS.items() if s == "failed"]
    return {
        "status": "ok" if db_state == "ok" and not failed else "degraded",
        "db": db_state,
        "time": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "version": app_version,
        "modules": MODULE_STATUS,
    }


def register_modules() -> None:
    for name in ROUTER_MODULES:
        short = name.rsplit(".", 1)[-1]
        try:
            module = importlib.import_module(name)
        except Exception:
            # Сломанный файл одного человека не должен ронять сервер всей команде.
            log.exception("Модуль %s не загрузился", name)
            MODULE_STATUS[short] = "failed"
            continue

        router = getattr(module, "router", None)
        if router is None:
            MODULE_STATUS[short] = "empty"
            continue

        api.include_router(router)
        LOADED_MODULES.append(module)
        MODULE_STATUS[short] = "loaded"


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()

    # Универсальный хук для модулей с фоновыми задачами (нужно для F14)
    for module in LOADED_MODULES:
        start = getattr(module, "start_background", None)
        if callable(start):
            start()

    try:
        yield
    finally:
        for module in LOADED_MODULES:
            stop = getattr(module, "stop_background", None)
            if callable(stop):
                stop()


app_version = "0.1.0"
app = FastAPI(title="Monitoring & Data Quality", version=app_version, lifespan=lifespan)
register_error_handlers(app)

register_modules()          # сначала наполняем api...
app.include_router(api)     # ...потом подключаем (include_router копирует маршруты сразу)

# Статика строго ПОСЛЕДНЕЙ, иначе перехватит /api/*
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")