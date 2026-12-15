## F11_API_Contract.md

```markdown
# F11_API_Contract.md

# F11 — Data Profile API

## 1. Назначение

API формирует профиль выбранного набора данных (общая информация и характеристики каждого столбца).

## 2. Endpoint

`GET /api/datasets/{id}/profile`

## 3. Успешный ответ

HTTP `200 OK`

```json
{
  "dataset_id": 123,
  "name": "Сотрудники",
  "original_filename": "employees.csv",
  "row_count": 1250,
  "column_count": 6,
  "duplicate_count": 42,
  "columns": [
    {
      "name": "age",
      "dtype": "int",
      "filled_count": 1210,
      "missing_count": 40,
      "missing_percent": 3.2,
      "unique_count": 48
    },
    {
      "name": "city",
      "dtype": "string",
      "filled_count": 1250,
      "missing_count": 0,
      "missing_percent": 0,
      "unique_count": 12
    },
    {
      "name": "salary",
      "dtype": "float",
      "filled_count": 1198,
      "missing_count": 52,
      "missing_percent": 4.16,
      "unique_count": 860
    }
  ]
}
4. Описание полей
Общая информация
Поле	Тип	Описание
dataset_id	integer	ID набора данных (соответствует datasets.id)
name	string	Название датасета
original_filename	string	Исходное имя файла (единое название поля с F4)
row_count	integer	Количество строк
column_count	integer	Количество столбцов
duplicate_count	integer	Количество полных дубликатов (первая строка не считается)
Информация по каждому столбцу
Поле	Тип	Описание
name	string	Название столбца
dtype	string	Тип данных
filled_count	integer	Количество непустых значений
missing_count	integer	Количество пропусков
missing_percent	number	Процент пропусков от общего числа строк (0, если строк нет)
unique_count	integer	Количество уникальных непустых значений
Единый словарь типов (dtype)
Согласован с F7:

int

float

string

boolean

date

other (если тип не определён или значения смешаны)

5. Ошибки
## 5. Ошибки

Все ошибки возвращаются в общем формате проекта.

### Набор данных не найден

HTTP `404 Not Found`

```json
{
  "error": {
    "code": "not_found",
    "message": "Dataset not found"
  }
}
```

### Ошибка обработки данных

HTTP `400 Bad Request`

```json
{
  "error": {
    "code": "processing_error",
    "message": "Unable to generate dataset profile"
  }
}
```

6. Ограничения
Профиль не изменяет данные, не сохраняется отдельно в БД и не выполняет очистку.