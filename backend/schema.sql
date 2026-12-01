-- Правило: только CREATE ... IF NOT EXISTS. Свою секцию добавляет владелец фичи,
-- чужие секции не трогаем.
-- Важно для SQLite: на уровне соединения с БД должно выполняться PRAGMA foreign_keys = ON;

-- ===== F03 events (Б1) =====
CREATE TABLE IF NOT EXISTS events (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    host_id   INTEGER,                      -- без FK: F2 может ещё не существовать
    severity  TEXT    NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    source    TEXT    NOT NULL DEFAULT 'system',
    message   TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_severity ON events (severity, id);
CREATE INDEX IF NOT EXISTS idx_events_host     ON events (host_id, id);

-- ===== F02 hosts =====
CREATE TABLE IF NOT EXISTS hosts (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT    NOT NULL UNIQUE,
    description  TEXT,
    api_token    TEXT    NOT NULL UNIQUE,
    status       TEXT    NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown', 'online', 'offline')),
    last_seen_at TEXT,
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_hosts_status ON hosts (status);

-- ===== F06 metrics =====
CREATE TABLE IF NOT EXISTS metrics (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id      INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
    cpu_percent  REAL    NOT NULL CHECK (cpu_percent >= 0 AND cpu_percent <= 100),
    ram_percent  REAL    NOT NULL CHECK (ram_percent >= 0 AND ram_percent <= 100),
    disk_percent REAL    NOT NULL CHECK (disk_percent >= 0 AND disk_percent <= 100),
    collected_at TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_metrics_host_collected ON metrics (host_id, collected_at);

-- ===== F08 alert_rules =====
CREATE TABLE IF NOT EXISTS alert_rules (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    host_id    INTEGER REFERENCES hosts(id) ON DELETE CASCADE,
    metric     TEXT    NOT NULL CHECK (metric IN ('cpu_percent', 'ram_percent', 'disk_percent')),
    operator   TEXT    NOT NULL CHECK (operator IN ('>', '<')),
    threshold  REAL    NOT NULL CHECK (threshold >= 0 AND threshold <= 100),
    severity   TEXT    NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
    is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_alert_rules_host ON alert_rules (host_id);

-- ===== F14 alerts =====
CREATE TABLE IF NOT EXISTS alerts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    host_id     INTEGER NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
    rule_id     INTEGER REFERENCES alert_rules(id) ON DELETE SET NULL,
    kind        TEXT    NOT NULL CHECK (kind IN ('threshold', 'offline')),
    status      TEXT    NOT NULL DEFAULT 'firing' CHECK (status IN ('firing', 'resolved')),
    message     TEXT    NOT NULL,
    severity    TEXT    NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
    started_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_alerts_status    ON alerts (status, id);
CREATE INDEX IF NOT EXISTS idx_alerts_host_rule ON alerts (host_id, rule_id, status);

-- ===== quality: F04 datasets =====
CREATE TABLE IF NOT EXISTS datasets (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    name              TEXT    NOT NULL,
    original_filename TEXT    NOT NULL,
    source_type       TEXT    NOT NULL CHECK (source_type IN ('csv', 'json')),
    file_path         TEXT    NOT NULL,
    row_count         INTEGER NOT NULL CHECK (row_count >= 0 AND row_count <= 100000),
    columns_json      TEXT    NOT NULL,
    has_cleaned       INTEGER NOT NULL DEFAULT 0 CHECK (has_cleaned IN (0, 1)),
    cleaned_file_path TEXT,
    created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ===== quality: F07 validation_rules =====
CREATE TABLE IF NOT EXISTS validation_rules (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id  INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    column_name TEXT    NOT NULL,
    rule_type   TEXT    NOT NULL CHECK (rule_type IN ('not_null', 'unique', 'range', 'regex', 'allowed_values', 'data_type')),
    params_json TEXT    NOT NULL DEFAULT '{}',
    is_enabled  INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_validation_rules_dataset ON validation_rules (dataset_id);

-- ===== quality: F12 validation_runs & validation_issues =====
CREATE TABLE IF NOT EXISTS validation_runs (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    dataset_id          INTEGER NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    status              TEXT    NOT NULL DEFAULT 'completed',
    total_rows          INTEGER NOT NULL CHECK (total_rows >= 0),
    issues_count        INTEGER NOT NULL DEFAULT 0 CHECK (issues_count >= 0),
    missing_values      INTEGER NOT NULL DEFAULT 0 CHECK (missing_values >= 0),
    duplicates          INTEGER NOT NULL DEFAULT 0 CHECK (duplicates >= 0),
    inconsistent_values INTEGER NOT NULL DEFAULT 0 CHECK (inconsistent_values >= 0),
    rule_violations     INTEGER NOT NULL DEFAULT 0 CHECK (rule_violations >= 0),
    created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_validation_runs_dataset ON validation_runs (dataset_id, id);

CREATE TABLE IF NOT EXISTS validation_issues (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id      INTEGER NOT NULL REFERENCES validation_runs(id) ON DELETE CASCADE,
    row_index   INTEGER NOT NULL CHECK (row_index >= 0),
    column_name TEXT,
    issue_type  TEXT    NOT NULL CHECK (issue_type IN ('missing_value', 'duplicate', 'inconsistent_value', 'rule_violation')),
    value       TEXT,
    message     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_validation_issues_run_type ON validation_issues (run_id, issue_type, id);