
## F6_API_Contract.md

```markdown
# F6_API_Contract.md

# F6 — API Contract

## 1. Назначение

API предназначен для приёма технических показателей компьютера от агента (CPU, RAM, Disk, время сбора). Backend определяет хост по API-токену и сохраняет данные.

## 2. Endpoint

`POST /api/ingest`

## 3. Заголовки запроса

```http
Content-Type: application/json
X-Api-Token: a1b2c3...
Токен передаётся только в заголовке.

4. Тело запроса
json
{
  "cpu_percent": 23.5,
  "ram_percent": 61.0,
  "disk_percent": 44.2,
  "collected_at": "2026-11-27T15:00:00Z"
}
Поле	Тип	Описание
cpu_percent	number	Загрузка CPU (0–100)
ram_percent	number	Использование RAM (0–100)
disk_percent	number	Использование диска (0–100)
collected_at	string	Время сбора в ISO 8601 UTC
Все четыре поля обязательны. host_id не передаётся.

Правила валидации collected_at:

невалидный формат ISO 8601 → HTTP 400 validation_error;

значение в будущем более чем на 5 минут от текущего времени сервера → HTTP 400 validation_error;

значение старше 24 часов от текущего времени сервера → HTTP 400 validation_error;

остальные значения принимаются и сохраняются как есть.

5. Успешный ответ
HTTP 202 Accepted

json
{
  "ok": true
}
## 6. Ошибки

Все ошибки возвращаются в общем формате проекта.

### Неверный или отсутствующий API-токен

HTTP `401 Unauthorized`

```json
{
  "error": {
    "code": "unauthorized",
    "message": "Invalid API token"
  }
}
```

### Некорректные данные

HTTP `400 Bad Request`

```json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid metrics data"
  }
}
```

К некорректным данным относится в том числе невалидный `collected_at` (невалидный ISO 8601, будущее > 5 мин, старше 24 ч).

7. Действия Backend после получения запроса
Проверить API-токен и найти хост в таблице hosts.

Проверить показатели.

Сохранить показатели в таблицу metrics.

Обновить hosts.last_seen_at.

Установить hosts.status = 'online'.

8. Таблица metrics
Поля: id (INTEGER PK), host_id (INTEGER FK на hosts.id с ON DELETE CASCADE), cpu_percent (REAL), ram_percent (REAL), disk_percent (REAL), collected_at (TEXT).

9. Частота отправки
Агент отправляет показатели каждые 10 секунд. При сетевой ошибке агент не должен аварийно завершаться.

10. Границы F6 и связь с F2/F14
F6 использует зарегистрированные в F2 хосты и их API-токены.

F6 отвечает только за перевод хоста в online при получении данных; за перевод хоста в offline при отсутствии метрик более 30 секунд (3 пропущенных цикла агента) отвечает фоновая проверка F14.

В F6 не входят: графики, аналитика, уведомления, очередь метрик при отсутствии сети, настройка интервала.