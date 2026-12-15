## F12_API_Contract.md

```markdown
# F12_API_Contract.md

# F12 — Validation API Contract

## 1. Назначение

API запускает проверку качества данных датасета и возвращает отчёт о найденных проблемах (пропуски, дубликаты, некорректные/несогласованные значения, нарушения правил F7).

## 2. Запуск проверки и получение сводки

- Запуск: `POST /api/datasets/{id}/validate`
- Информация о запуске: `GET /api/validation-runs/{run_id}`

Успешный ответ: HTTP `200 OK`

```json
{
  "run_id": 15,
  "status": "completed",
  "total_rows": 1200,
  "issues_count": 8,
  "summary": {
    "missing_values": 3,
    "duplicates": 2,
    "inconsistent_values": 2,
    "rule_violations": 1
  }
}
3. Получение найденных проблем
GET /api/validation-runs/{run_id}/issues

Параметры запроса (пагинация согласована с F5):

Параметр	Тип	Обязательный	Описание
page	integer	Нет	Номер страницы, начиная с 1. По умолчанию 1
page_size	integer	Нет	Количество записей на странице: 25, 50 или 100. По умолчанию 50
issue_type	string	Нет	Фильтр: missing_value, duplicate, inconsistent_value, rule_violation
Успешный ответ: HTTP 200 OK

json
{
  "items": [
    {
      "row_index": 12,
      "column_name": "email",
      "issue_type": "missing_value",
      "value": null,
      "message": "Missing value"
    }
  ],
  "total": 8,
  "page": 1,
  "page_size": 50
}
4. Ошибки
## 4. Ошибки

Все ошибки возвращаются в общем формате проекта.

### Датасет или запуск не найдены

HTTP `404 Not Found`

```json
{
  "error": {
    "code": "not_found",
    "message": "Resource not found"
  }
}
```

### Некорректный запрос

HTTP `400 Bad Request`

```json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid request"
  }
}
```

К некорректным параметрам относятся: отрицательный `page`; недопустимый `page_size`; неизвестный `issue_type`.

5. Хранение результатов
Результаты сохраняются в validation_runs и validation_issues (максимум 10 000 записей проблем на один запуск; issues_count в сводке отражает фактическое число). При удалении датасета (F4) записи удаляются каскадно.