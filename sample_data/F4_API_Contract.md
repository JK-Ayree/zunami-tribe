## F4_API_Contract.md

```markdown
# F4_API_Contract.md

# F4 — File Upload & Datasets API Contract

## 1. Назначение

API предназначен для загрузки CSV- и JSON-файлов в систему Data Quality Analyzer, получения списка загруженных датасетов и их удаления вместе со связанными данными.

## 2. Загрузка датасета

`POST /api/datasets`

Тип запроса: `multipart/form-data`.

Поля запроса:

| Поле | Тип | Обязательное | Описание |
|---|---|---|---|
| `file` | File | Да | CSV- или JSON-файл |
| `name` | string | Да | Название датасета |

### Ограничения

- Форматы: CSV, JSON.
- Максимальный размер: 20 МБ.
- Максимальное количество строк: 100 000.
- CSV: кодировка UTF-8-sig, резервная cp1251.
- CSV: разделители `,` или `;`.
- JSON: массив объектов.

Пустые файлы, некорректный JSON, некорректный CSV и неподдерживаемые форматы отклоняются.

### Успешный ответ

HTTP `201 Created`

```json
{
  "id": 1,
  "name": "Продажи за месяц",
  "original_filename": "sales.csv",
  "source_type": "csv",
  "row_count": 1500,
  "columns": [
    "product",
    "price",
    "quantity"
  ],
  "has_cleaned": false,
  "created_at": "2026-11-27T15:00:00Z"
}
Поле	Тип	Описание
id	integer	ID датасета
name	string	Название датасета
original_filename	string	Исходное имя загруженного файла
source_type	string	csv или json
row_count	integer	Количество строк
columns	array of strings	Названия столбцов
has_cleaned	boolean	Готова ли очищенная версия датасета для экспорта (при загрузке false)
created_at	string	Дата и время загрузки (ISO 8601 UTC)
3. Получение списка датасетов
GET /api/datasets

Единый endpoint проекта для получения списка всех загруженных датасетов.

Успешный ответ: HTTP 200 OK

json
{
  "items": [
    {
      "id": 1,
      "name": "Продажи за месяц",
      "original_filename": "sales.csv",
      "source_type": "csv",
      "row_count": 1500,
      "columns": [
        "product",
        "price",
        "quantity"
      ],
      "has_cleaned": false,
      "created_at": "2026-11-27T15:00:00Z"
    }
  ],
  "total": 1
}
Если загруженных датасетов нет:

json
{
  "items": [],
  "total": 0
}
4. Удаление датасета и очистка связанных данных
DELETE /api/datasets/{id}

Назначение: полностью удалить датасет и все связанные с ним данные из системы.

Успешный ответ: HTTP 200 OK

json
{
  "ok": true
}
Поведение при удалении (каскадная очистка)
При удалении одного датасета Backend обязан полностью удалить без «сиротских» записей:

запись из таблицы datasets;

файл данных data/uploads/{id}.pkl и файл очищенных данных (если создавался);

пользовательские правила валидации этого датасета (validation_rules);

все запуски проверки качества (validation_runs) и найденные проблемы (validation_issues);

связанные кэши, если они хранятся отдельно.

5. Ошибки
Все ошибки возвращаются в общем формате проекта.

Некорректный файл или данные
HTTP 400 Bad Request

json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid file or dataset"
  }
}
Датасет не найден
HTTP 404 Not Found

json
{
  "error": {
    "code": "not_found",
    "message": "Dataset not found"
  }
}
Превышен размер файла
HTTP 413 Payload Too Large

json
{
  "error": {
    "code": "file_too_large",
    "message": "File size exceeds 20 MB"
  }
}
Превышено количество строк
HTTP 400 Bad Request

json
{
  "error": {
    "code": "row_limit_exceeded",
    "message": "Dataset exceeds 100000 rows"
  }
}
6. Сохранение данных
После успешной загрузки Backend:

Проверяет файл.

Определяет формат.

Читает данные.

Проверяет количество строк.

Сохраняет данные в data/uploads/{id}.pkl.

Сохраняет метаданные в таблицу datasets (id, name, original_filename, source_type, file_path, row_count, columns_json, has_cleaned, cleaned_file_path, created_at).

Создаёт событие в таблице events.

7. Границы F4
В F4 не входят: предпросмотр строк, проверка качества, поиск пропусков/дубликатов, пользовательские правила, графики, отчёты и экспорт.