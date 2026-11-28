// SQLite şeması (node:sqlite). Bellek içi AppState'in kalıcı kopyası + raporlama katmanı.
// Zamanlar INTEGER SimTime (demo günü 00:00'dan dakika, geçmiş için negatif); saatler "HH:MM" metin.
// Göç: PRAGMA user_version. Yeni sürüm = MIGRATIONS dizisine yeni eleman (eskileri asla değiştirme).

/** Sürüm 1: başlangıç şeması. */
export const SCHEMA_V1 = /* sql */ `
-- Tekil değerler: sim_now, seq, settings (JSON)
CREATE TABLE app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ---------------------------------------------------------------- referans verisi
-- dataset: 'demo' = uygulamanın seed durumu, 'pau-muh-a' = gerçek derslik programı (uygulama durumunu kirletmez)
CREATE TABLE rooms (
  id              TEXT PRIMARY KEY,
  dataset         TEXT NOT NULL DEFAULT 'demo',
  ord             INTEGER NOT NULL DEFAULT 0,          -- AppState dizisindeki sıra
  code            TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('office', 'classroom')),
  floor           INTEGER NOT NULL,
  x               REAL,
  y               REAL,
  block           TEXT,
  capacity        INTEGER CHECK (capacity IS NULL OR capacity >= 0),
  exam_capacity   INTEGER,
  last_cleaned_at INTEGER,
  last_cleaned_by TEXT,                                -- personel kimliği (FK yok: geçmiş kayıt silinmiş kullanıcıyı gösterebilir)
  UNIQUE (dataset, code)
);

CREATE TABLE users (
  id               TEXT PRIMARY KEY,
  dataset          TEXT NOT NULL DEFAULT 'demo',
  ord              INTEGER NOT NULL DEFAULT 0,
  name             TEXT NOT NULL,
  role             TEXT NOT NULL CHECK (role IN ('academic', 'staff', 'admin')),
  floor            INTEGER,
  entry_when_away  INTEGER CHECK (entry_when_away IS NULL OR entry_when_away IN (0, 1))
);

CREATE TABLE user_rooms (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  ord     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, room_id)
);
CREATE INDEX idx_user_rooms_room ON user_rooms(room_id);

CREATE TABLE rules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  dataset    TEXT NOT NULL DEFAULT 'demo',
  ord        INTEGER NOT NULL DEFAULT 0,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_hhmm TEXT NOT NULL,
  end_hhmm   TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('DND')),
  CHECK (start_hhmm < end_hhmm)
);
CREATE INDEX idx_rules_user ON rules(user_id, weekday);

CREATE TABLE lectures (
  id            TEXT PRIMARY KEY,
  dataset       TEXT NOT NULL DEFAULT 'demo',
  ord           INTEGER NOT NULL DEFAULT 0,
  room_id       TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id       TEXT REFERENCES users(id) ON DELETE SET NULL,
  course        TEXT NOT NULL,                         -- demo: "MAT101"; gerçek veri: ders kodu
  course_name   TEXT,
  course_code   TEXT,
  section       INTEGER,
  student_count INTEGER,
  department    TEXT,
  weekday       INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_hhmm    TEXT NOT NULL,
  end_hhmm      TEXT NOT NULL
);
CREATE INDEX idx_lectures_room_day ON lectures(room_id, weekday);
CREATE INDEX idx_lectures_user_day ON lectures(user_id, weekday);
CREATE INDEX idx_lectures_dataset ON lectures(dataset);

-- ---------------------------------------------------------------- operasyonel veri (yalnızca demo durumu)
CREATE TABLE status_overrides (
  id         TEXT PRIMARY KEY,
  ord        INTEGER NOT NULL DEFAULT 0,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status     TEXT NOT NULL CHECK (status IN ('DND', 'CLEAN_OK', 'SKIP')),
  from_at    INTEGER NOT NULL,
  until_at   INTEGER NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('button', 'nl', 'qr')),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_overrides_user ON status_overrides(user_id, from_at);

CREATE TABLE staff_notes (
  id        TEXT PRIMARY KEY,
  ord       INTEGER NOT NULL DEFAULT 0,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id   TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  text      TEXT NOT NULL,
  from_at   INTEGER NOT NULL,
  until_at  INTEGER NOT NULL,
  task_type TEXT CHECK (task_type IS NULL OR task_type IN ('light', 'normal', 'deep')),
  urgent    INTEGER NOT NULL CHECK (urgent IN (0, 1))
);
CREATE INDEX idx_notes_room ON staff_notes(room_id);

CREATE TABLE room_flags (
  id       TEXT PRIMARY KEY,
  ord      INTEGER NOT NULL DEFAULT 0,
  room_id  TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL CHECK (kind IN ('occupied', 'blocked', 'deferred')),
  until_at INTEGER NOT NULL,
  reason   TEXT NOT NULL,
  by_who   TEXT NOT NULL                               -- personel kimliği ya da "agent" gibi serbest etiket
);
CREATE INDEX idx_flags_room ON room_flags(room_id, until_at);

CREATE TABLE tasks (
  id            TEXT PRIMARY KEY,
  ord           INTEGER NOT NULL DEFAULT 0,
  room_id       TEXT NOT NULL REFERENCES rooms(id),
  staff_id      TEXT REFERENCES users(id),
  status        TEXT NOT NULL CHECK (status IN ('planned', 'assigned', 'in_progress', 'done', 'occupied', 'blocked', 'cancelled')),
  priority      REAL NOT NULL,
  task_type     TEXT NOT NULL CHECK (task_type IN ('light', 'normal', 'deep')),
  instructions  TEXT NOT NULL,
  reason        TEXT NOT NULL,
  window_end    INTEGER,
  scheduled_for INTEGER,
  created_by    TEXT NOT NULL CHECK (created_by IN ('agent', 'fallback', 'single', 'manual', 'system')),
  created_at    INTEGER NOT NULL,
  assigned_at   INTEGER,
  started_at    INTEGER,
  done_at       INTEGER,
  simulated     INTEGER CHECK (simulated IS NULL OR simulated IN (0, 1))
);
CREATE INDEX idx_tasks_status ON tasks(status);
CREATE INDEX idx_tasks_staff_status ON tasks(staff_id, status);
CREATE INDEX idx_tasks_room ON tasks(room_id);

CREATE TABLE agent_logs (
  id                  TEXT PRIMARY KEY,
  ord                 INTEGER NOT NULL DEFAULT 0,
  ts                  INTEGER NOT NULL,
  trigger_text        TEXT NOT NULL,
  mode                TEXT NOT NULL CHECK (mode IN ('llm', 'single', 'fallback', 'none')),
  system_actions_json TEXT NOT NULL DEFAULT '[]',
  summary             TEXT NOT NULL,
  duration_ms         INTEGER NOT NULL,
  error               TEXT
);
CREATE INDEX idx_agent_logs_ts ON agent_logs(ts);

-- Ajan eylemleri: rejected=0 uygulanan, rejected=1 doğrulayıcının reddettiği
CREATE TABLE agent_actions (
  log_id     TEXT NOT NULL REFERENCES agent_logs(id) ON DELETE CASCADE,
  rejected   INTEGER NOT NULL CHECK (rejected IN (0, 1)),
  seq        INTEGER NOT NULL,
  tool       TEXT NOT NULL,
  input_json TEXT,                                     -- NULL = input tanımsız
  ok         INTEGER NOT NULL CHECK (ok IN (0, 1)),
  result     TEXT NOT NULL,
  PRIMARY KEY (log_id, rejected, seq)
);
CREATE INDEX idx_agent_actions_tool ON agent_actions(tool);

CREATE TABLE notifications (
  id           TEXT PRIMARY KEY,
  ord          INTEGER NOT NULL DEFAULT 0,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text         TEXT NOT NULL,
  ts           INTEGER NOT NULL,
  kind         TEXT CHECK (kind IS NULL OR kind IN ('suggest_slot', 'room_cleaned', 'feedback', 'info')),
  payload_json TEXT                                    -- NULL = payload yok; 'null' = açıkça null
);
CREATE INDEX idx_notifications_user ON notifications(user_id, ts);

CREATE TABLE feedback (
  id       TEXT PRIMARY KEY,
  ord      INTEGER NOT NULL DEFAULT 0,
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id  TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  task_id  TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  positive INTEGER NOT NULL CHECK (positive IN (0, 1)),
  comment  TEXT,
  ts       INTEGER NOT NULL
);
CREATE INDEX idx_feedback_room ON feedback(room_id, ts);

-- ---------------------------------------------------------------- görünümler (raporlama)
-- Her odanın son temizliği: tamamlanan son görev, yoksa rooms.last_cleaned_at
CREATE VIEW v_room_last_clean AS
SELECT r.id AS room_id, r.code, r.type, r.dataset,
       COALESCE(t.done_at, r.last_cleaned_at) AS last_cleaned_at,
       COALESCE(t.staff_id, r.last_cleaned_by) AS last_cleaned_by,
       (SELECT COUNT(*) FROM tasks d WHERE d.room_id = r.id AND d.status = 'done') AS done_count
FROM rooms r
LEFT JOIN tasks t ON t.id = (
  SELECT id FROM tasks x WHERE x.room_id = r.id AND x.status = 'done' AND x.done_at IS NOT NULL
  ORDER BY x.done_at DESC LIMIT 1
);

-- Personel yükü: açık (assigned/in_progress) ve tamamlanan görev sayıları, temizlik dakikası
CREATE VIEW v_staff_load AS
SELECT u.id AS staff_id, u.name, u.floor,
       SUM(CASE WHEN t.status IN ('assigned', 'in_progress') THEN 1 ELSE 0 END) AS open_tasks,
       SUM(CASE WHEN t.status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
       SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END) AS done_tasks,
       SUM(CASE WHEN t.status IN ('occupied', 'blocked') THEN 1 ELSE 0 END) AS bounced_tasks,
       COALESCE(SUM(CASE WHEN t.status = 'done' AND t.started_at IS NOT NULL AND t.done_at IS NOT NULL
                         THEN t.done_at - t.started_at END), 0) AS cleaning_minutes
FROM users u
LEFT JOIN tasks t ON t.staff_id = u.id
WHERE u.role = 'staff'
GROUP BY u.id
ORDER BY u.ord;
`;

/** v2: giriş hesapları (e-posta, rol, scrypt şifre özeti). Hesaplar .env'deki AUTH_USERS'tan tohumlanır. */
export const SCHEMA_V2 = /* sql */ `
CREATE TABLE auth_users (
  email         TEXT PRIMARY KEY CHECK (email = lower(email) AND email LIKE '%_@_%'),
  role          TEXT NOT NULL CHECK (role IN ('admin', 'juri')),
  password_hash TEXT NOT NULL CHECK (password_hash LIKE 'scrypt:%'),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

/** Sırayla uygulanan göçler; dizin+1 = user_version. */
export const MIGRATIONS: readonly string[] = [SCHEMA_V1, SCHEMA_V2];
export const SCHEMA_VERSION = MIGRATIONS.length;
