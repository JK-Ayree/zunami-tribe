## F7_API_Contract.md

```markdown
# F7_API_Contract.md

# F7 — Validation Rules API Contract

## 1. Назначение

API предназначен для управления пользовательскими правилами проверки данных. Правила привязываются к конкретному датасету и одному его столбцу.

## 2. Структура правила

| Поле | Тип | Описание |
|---|---|---|
| `id` | integer | ID правила |
| `dataset_id` | integer | ID датасета |
| `column_name` | string | Название столбца |
| `rule_type` | string | Тип правила |
| `params` | object | Параметры правила |
| `is_enabled` | boolean | Включено ли правило |
| `created_at` | string | Дата создания |

## 3. Поддерживаемые типы правил

- `not_null` — `"params": {}`
- `unique` — `"params": {}`
- `range` — `"params": {"min": 0, "max": 120}` (оба числа обязательны)
- `regex` — `"params": {"pattern": "^\\S+@\\S+$"}` (pattern обязателен)
- `allowed_values` — `"params": {"values": ["M", "F"]}` (values — непустой массив)
- `data_type` — `"params": {"type": "int"}`

### Единый словарь типов данных (data_type)

Согласовано с профилем данных F11. Допустимые значения `type`:

- `int`
- `float`
- `string`
- `boolean`
- `date`

## 4. Создание правила

`POST /api/datasets/{id}/rules`

Тело запроса:

```json
{
  "column_name": "age",
  "rule_type": "range",
  "params": {
    "min": 0,
    "max": 120
  }
}
Успешный ответ: HTTP 201 Created (is_enabled автоматически устанавливается в true).

json
{
  "id": 7,
  "dataset_id": 3,
  "column_name": "age",
  "rule_type": "range",
  "params": {
    "min": 0,
    "max": 120
  },
  "is_enabled": true,
  "created_at": "2026-11-27T15:00:00Z"
}
5. Получение правил датасета
GET /api/datasets/{id}/rules

Успешный ответ: HTTP 200 OK ({"items": [...], "total": N}, при отсутствии правил items: [], total: 0).

6. Редактирование правила (полная замена)
PUT /api/validation-rules/{rule_id}

PUT выполняет полную замену объекта. В теле запроса обязательно передаются все поля правила, включая is_enabled:

json
{
  "column_name": "age",
  "rule_type": "range",
  "params": {
    "min": 1,
    "max": 100
  },
  "is_enabled": true
}
Если какое-либо из обязательных полей отсутствует, возвращается HTTP 400 Bad Request.

Успешный ответ: HTTP 200 OK с обновлённым объектом правила.

7. Удаление правила
DELETE /api/validation-rules/{rule_id}

Успешный ответ: HTTP 200 OK {"ok": true}. Если правило не найдено — 404 Not Found.

8. Ошибки
## 8. Ошибки

Все ошибки возвращаются в общем формате проекта.

### Некорректные данные

HTTP `400 Bad Request`

```json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid validation rule data"
  }
}
```

### Датасет, столбец или правило не найдены

HTTP `404 Not Found`

```json
{
  "error": {
    "code": "not_found",
    "message": "Resource not found"
  }
}
```

9. Хранение данных
Таблица validation_rules: id, dataset_id (FK на datasets.id с ON DELETE CASCADE), column_name, rule_type, params_json, is_enabled, created_at.