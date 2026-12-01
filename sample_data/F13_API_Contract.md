## F13_API_Contract.md

```markdown
# F13_API_Contract.md

# F13 — Export API Contract

## 1. Назначение

API предназначен для скачивания результатов работы функций кейса №5:

- Отчёта о проверке качества данных (F12) — CSV или JSON.
- Очищенного набора данных (результат data cleaning) — CSV.

Очистка данных описана в F15.

**Важно:** F13 отвечает только за экспорт файлов. Удаление датасета и очистка связанных таблиц/файлов из системы регламентируется контрактом F4 (`DELETE /api/datasets/{id}`).

## 2. Экспорт отчёта о проверке качества

`GET /api/validation-runs/{run_id}/export?format=csv` (поддерживаются `csv`, `json`).

Успешный ответ (`200 OK`): файл для скачивания (поток байтов без JSON-обёртки):

- `format=csv`: `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="validation_report_{run_id}.csv"`, кодировка `utf-8-sig`, разделитель `,`.
- `format=json`: `Content-Type: application/json; charset=utf-8`, `Content-Disposition: attachment; filename="validation_report_{run_id}.json"`.

Состав отчёта соответствует полям проблем из F12: `row_index`, `column_name`, `issue_type`, `value`, `message`. Для JSON дополнительно может включаться сводка `summary`.

## 3. Экспорт очищенного набора данных

`GET /api/datasets/{id}/export?clean=true&format=csv`

| Параметр | Значение | Описание |
|---|---|---|
| `clean` | `true` | Обязательный флаг экспорта очищенной версии датасета |
| `format` | `csv` | Формат файла (для первой версии только `csv`) |

### Что считается очищенным набором данных и как передаётся результат

- Очищенный набор данных формируется на этапе очистки (data cleaning: удаление дубликатов и/или некорректных строк) и сохраняется на стороне Backend до вызова экспорта, при этом в метаданных датасета (`GET /api/datasets`) выставляется `has_cleaned: true`.
- F13 не запускает очистку «на лету»: он читает уже подготовленный результат для датасета `id`.
- Если `clean != true` или `format != csv`, возвращается `400 Bad Request` (`validation_error`).
- Если датасет не найден или очищенные данные ещё не подготовлены (`has_cleaned = false`), возвращается `404 Not Found` (`not_found`).

Успешный ответ (`200 OK`):

- `Content-Type: text/csv; charset=utf-8`
- `Content-Disposition: attachment; filename="dataset_{id}_cleaned.csv"`

Содержимое: кодировка `utf-8-sig` (UTF-8 с BOM для Excel), разделитель `,`, первая строка — заголовки столбцов, `null`/`NaN` — пустые ячейки.

## 4. Ошибки

## 4. Ошибки

Все ошибки возвращаются в общем формате проекта.

### Результат не найден

HTTP `404 Not Found`

```json
{
  "error": {
    "code": "not_found",
    "message": "Export result not found"
  }
}
```

### Неподдерживаемый формат или некорректные параметры

HTTP `400 Bad Request`

```json
{
  "error": {
    "code": "validation_error",
    "message": "Unsupported export format"
  }
}
```

## 5. Поведение Frontend и границы

Кнопки: «Скачать отчёт (CSV)», «Скачать отчёт (JSON)», «Скачать очищенные данные (CSV)». Кнопка скачивания очищенных данных неактивна, если `has_cleaned = false`. Не поддерживаются: `clean=false`, PDF, XLSX, ZIP, выбор отдельных колонок/строк, отправка по email.