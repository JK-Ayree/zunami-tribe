# F14_API_Contract.md

# F14 — Alerts API Contract

## 1. Назначение

API предназначен для получения и управления уведомлениями о проблемах с хостами.

Уведомления создаются автоматически:

- при нарушении включённого правила F8;
- при недоступности хоста более 30 секунд (с одновременным переводом статуса хоста в offline).

Статусы уведомлений: `firing`, `resolved`.

## 2. Получение уведомлений

`GET /api/alerts` (необязательный фильтр `?status=firing` или `?status=resolved`).

Успешный ответ: HTTP `200 OK`

```json
{
  "items": [
    {
      "id": 1,
      "host_id": 1,
      "host_name": "lab-server-01",
      "rule_id": 2,
      "kind": "threshold",
      "status": "firing",
      "message": "CPU выше установленного порога: 85% (порог 80%)",
      "severity": "high",
      "started_at": "2026-11-27T15:00:00Z",
      "resolved_at": null
    }
  ],
  "total": 1
}
Если уведомлений нет: {"items": [], "total": 0}.

3. Поля уведомления
id (integer), host_id (integer), host_name (string), rule_id (integer или null), kind (threshold | offline), status (firing | resolved), message (string), severity (low | medium | high), started_at (string), resolved_at (string или null).

Для kind = "offline" severity всегда "high".

Для kind = "threshold" severity берётся из правила F8; если правило было удалено (rule_id = null), используется сохранённая важность (значение на момент срабатывания).

Поле severity фиксируется в момент создания уведомления (snapshot) и не меняется при последующем редактировании или удалении правила F8. Для kind = "offline" всегда high. Для kind = "threshold" — значение severity правила на момент срабатывания.

4. Ручное решение уведомления
POST /api/alerts/{id}/resolve → HTTP 200 OK {"ok": true} (идемпотентно для уже решённых; 404 Not Found, если не найдено).

5. Автоматическая проверка (каждые 10 секунд)
Проверка правил F8
Получить включённые правила (is_enabled = true) и последние метрики соответствующих хостов. Правила с host_id = null проверяются для каждого хоста.

При нарушении — создать firing уведомление (не более одного активного на пару host_id + rule_id; вручную решённое не создаётся повторно до восстановления показателя).

Если условие больше не нарушено — перевести активное уведомление в resolved.

Проверка доступности хостов и обновление статуса offline
Именно фоновая проверка F14 отвечает за перевод статуса хоста в offline (согласовано с 10-секундным интервалом агента в F6):

Хосты с last_seen_at = null не проверяются (остаются в статусе unknown).

Если last_seen_at старше 30 секунд (3 пропущенных интервала):

Установить hosts.status = 'offline' в таблице hosts.

Создать уведомление kind = offline, status = firing (без дубликатов активного offline-уведомления для этого хоста).

Когда хост снова присылает метрики (F6 обновляет last_seen_at и ставит hosts.status = 'online'):

Перевести активное offline-уведомление в resolved и заполнить resolved_at.

6. Хранение и целостность данных
Таблица alerts: id, host_id (ON DELETE CASCADE), rule_id (ON DELETE SET NULL), kind, status, message, severity, started_at, resolved_at.

При удалении хоста (F2): все алерты этого хоста удаляются каскадно.

При удалении правила (F8): история алертов сохраняется, rule_id обнуляется (null), а активные firing алерты этого правила автоматически переводятся в resolved.

Обновление хостов: F14 обновляет hosts.status = 'offline' в таблице hosts (что используется сводкой F9).

7. Ошибки
404 Not Found (not_found) — уведомление не найдено.

400 Bad Request (validation_error) — некорректный фильтр status.

Все ошибки в едином формате проекта.