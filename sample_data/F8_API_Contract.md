## F8_API_Contract.md

```markdown
# F8_API_Contract.md

# F8 — Alert Rules API Contract

## 1. Назначение

API предназначен для управления правилами мониторинга хостов: создание, получение списка, редактирование (включая включение/выключение), удаление.

## 2. Поля правила

| Поле | Тип | Описание |
|---|---|---|
| `id` | integer | ID правила |
| `name` | string | Название правила |
| `host_id` | integer или null | ID хоста (`null` — все хосты) |
| `metric` | string | `cpu_percent`, `ram_percent`, `disk_percent` |
| `operator` | string | `>` или `<` |
| `threshold` | number | Порог от 0 до 100 включительно |
| `severity` | string | `low`, `medium`, `high` |
| `is_enabled` | boolean | Включено ли правило |

## 3. Создание правила

`POST /api/alert-rules`

Тело запроса:

```json
{
  "name": "Высокая загрузка CPU",
  "host_id": null,
  "metric": "cpu_percent",
  "operator": ">",
  "threshold": 80,
  "severity": "high"
}
Успешный ответ: HTTP 201 Created (is_enabled автоматически устанавливается в true).

4. Получение списка правил
GET /api/alert-rules

Успешный ответ: HTTP 200 OK ({"items": [...], "total": N}, при отсутствии — items: [], total: 0).

5. Редактирование правила (полная замена)
PUT /api/alert-rules/{id}

PUT выполняет полную замену объекта. В теле запроса обязательно передаются все поля правила, включая is_enabled:

json
{
  "name": "Критическая загрузка CPU",
  "host_id": 1,
  "metric": "cpu_percent",
  "operator": ">",
  "threshold": 90,
  "severity": "high",
  "is_enabled": true
}
Frontend для включения/выключения правила передаёт полный объект правила с обновлённым is_enabled. При отсутствии любого обязательного поля возвращается HTTP 400 Bad Request.

Успешный ответ: HTTP 200 OK с обновлённым объектом правила.

6. Удаление правила и влияние на алерты
DELETE /api/alert-rules/{id}

Успешный ответ: HTTP 200 OK {"ok": true}. Если правило не найдено — 404 Not Found.

Поведение при удалении
Правило удаляется из alert_rules.

История уже созданных уведомлений в таблице alerts сохраняется.

Связь с удалённым правилом в таблице alerts обнуляется: rule_id = null (ON DELETE SET NULL).

Активные (firing) алерты, созданные по этому правилу, автоматически переводятся в resolved с заполнением resolved_at.

7. Ошибки
## 7. Ошибки

Все ошибки возвращаются в общем формате проекта.

### Некорректные данные

HTTP `400 Bad Request`

```json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid alert rule data"
  }
}
```

### Правило или хост не найдены

HTTP `404 Not Found`

```json
{
  "error": {
    "code": "not_found",
    "message": "Resource not found"
  }
}
```

8. Связь с F2 и F14
При удалении хоста в F2 правила, привязанные к этому host_id, удаляются каскадно.