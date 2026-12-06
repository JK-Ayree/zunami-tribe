import psutil
from datetime import datetime
import argparse
from pathlib import Path
import os
import json
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
import time

parser = argparse.ArgumentParser()

parser.add_argument("--token")
parser.add_argument("--url", default="http://127.0.0.1:8000")

args = parser.parse_args()

API_URL = args.url.rstrip("/") + "/api/ingest"

TOKEN_FILE = Path(__file__).resolve().parent / ".agent_token"

def get_api_token():
    # 1. Проверяем аргумент командной строки
    if args.token:
        return args.token

    # 2. Проверяем переменную окружения
    env_token = os.getenv("HOST_API_TOKEN")
    if env_token:
        return env_token

    # 3. Проверяем локальный файл
    if TOKEN_FILE.exists():
        saved_token = TOKEN_FILE.read_text(encoding="utf-8").strip()
        if saved_token:
            return saved_token

    # 4. Если токена нигде нет, запрашиваем его
    token = input("Введите API-токен хоста: ").strip()

    if not token:
        raise SystemExit("Ошибка: токен не может быть пустым")

    # Сохраняем токен, введённый пользователем
    TOKEN_FILE.write_text(token, encoding="utf-8")

    return token

API_TOKEN = get_api_token()


def collect_metrics():
    cpu = psutil.cpu_percent(interval=1)
    ram = psutil.virtual_memory()
    disk = psutil.disk_usage("C:\\")
    collected_at = datetime.now().astimezone().isoformat()

    return {
        "cpu_percent": cpu,
        "ram_percent": ram.percent,
        "disk_percent": disk.percent,
        "collected_at": collected_at
    }


def send_metrics(metrics):
    data = json.dumps(metrics).encode("utf-8")

    request = Request(
        API_URL,
        data=data,
        headers={
            "Content-Type": "application/json",
            "X-Api-Token": API_TOKEN
        },
        method="POST"
    )

    try:
        with urlopen(request, timeout=10) as response:
            if response.status == 202:
                print("Метрики успешно отправлены")
            else:
                print(f"Неожиданный ответ сервера: {response.status}")

    except HTTPError as error:
        if error.code == 401:
            print("Ошибка 401: токен неверный или устарел")
        else:
            print(f"Ошибка HTTP: {error.code}")

    except URLError:
        print("Ошибка соединения: Backend недоступен")
    except TimeoutError:
        print("Превышено время ожидания ответа от Backend")

while True:
    try:
        metrics = collect_metrics()
        send_metrics(metrics)
    except Exception as error:
        print(f"Ошибка при сборе метрик: {error}")

    time.sleep(10)