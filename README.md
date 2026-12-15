# zunami-tribe
## Запуск (Python 3.10+)
```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn backend.main:app --reload
```
Открыть http://localhost:8000 · документация API: http://localhost:8000/docs



# Платформа мониторинга ИТ-инфраструктуры и анализа качества данных

Учебный проект, объединяющий два направления в едином веб-приложении:
- **Кейс №4 — Мониторинг ИТ-инфраструктуры:** регистрация хостов, сбор метрик (CPU, RAM, Disk) агентами, дашборд с историей за последний час, пороговые правила, контроль доступности (`offline` при отсутствии сигнала > 30 с), уведомления и лента событий.
- **Кейс №5 — Анализ качества данных:** загрузка датасетов (`CSV`, `JSON`, таблицы `SQLite`), табличный просмотр с фильтрацией и сортировкой, профилирование, агрегация, пользовательские правила валидации, проверка качества и экспорт отчётов (`CSV`, `JSON`) и очищенных данных.



## Стек технологий

- **Backend:** Python 3.11+, FastAPI, Uvicorn, SQLite (`WAL`, `PRAGMA foreign_keys = ON`), Pandas
- **Frontend:** HTML5, CSS3, Vanilla JavaScript (ES Modules, без сборщиков)
- **Агент сбора метрик:** Python-скрипт (`agent/agent.py`)
- **Контейнеризация и CI:** Docker (`Dockerfile`), GitHub Actions (`.github/workflows/ci.yml`)



## Запуск в Docker

docker build -t monitoring-quality .

# Linux / macOS:
docker run --rm -p 8000:8000 -v "$(pwd)/data:/app/data" monitoring-quality

# Windows PowerShell:
docker run --rm -p 8000:8000 -v "${PWD}/data:/app/data" monitoring-quality



## Подключение источников данных (агентов) — Кейс №4

1. Откройте в интерфейсе вкладку «Хосты» (#/hosts) и нажмите «Добавить хост».
2. Введите имя хоста и скопируйте выданный api_token.
3. На целевом компьютере (или в соседнем окне терминала) запустите агент, передав токен:
python agent/agent.py --token ВАШ_API_TOKEN

Если агент запускается с другой машины в сети, укажите адрес сервера:
python agent/agent.py --url http://<IP_СЕРВЕРА>:8000 --token ВАШ_API_TOKEN

4. Агент отправляет метрики каждые 10 секунд на POST /api/ingest. При отсутствии данных более 30 секунд фоновая проверка переводит хост в offline и создаёт уведомление.



## Работа с качеством данных — Кейс №5

Загрузка: поддерживаются .csv (UTF-8-sig / cp1251, разделители , и ;) и .json (массив объектов), до 20 МБ и 100 000 строк (POST /api/datasets), а также импорт из SQLite.

Анализ и проверка: табличный просмотр с фильтрацией/сортировкой, профилирование столбцов, агрегация, настройка правил (not_null, unique, range, regex, allowed_values, data_type), запуск валидации и экспорт отчёта в CSV/JSON и очищенного датасета в CSV.
