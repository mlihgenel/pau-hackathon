// SQLite kalıcılık + raporlama katmanı (node:sqlite, ek bağımlılık yok).
// Uygulama mantığı bellek içi AppState üzerinde senkron çalışır; bu modül durumu dosyaya yazar/okur
// ve yönetici/ajan için birkaç rapor sorgusu sunar. İş mantığı DB'yi SORGULAMAZ.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  AgentAction, AgentLog, AppState, Feedback, Lecture, Notification, Room, RoomFlag, Rule, Settings,
  StaffNote, StatusOverride, Task, User,
} from "../types";
import { MIGRATIONS, SCHEMA_VERSION } from "./schema";

export type Db = DatabaseSync;
export const DEMO_DATASET = "demo";
export const DERSLIK_DATASET = "pau-muh-a";
export const DEFAULT_DB_PATH = join(process.cwd(), "data", "kapikolu.db");

type Row = Record<string, unknown>;
type Param = null | number | bigint | string;

// node:sqlite boolean/undefined bağlamaz → dönüştür
const b = (v: boolean | undefined | null): number | null => (v === undefined || v === null ? null : v ? 1 : 0);
const n = <T>(v: T | undefined): T | null => (v === undefined ? null : v);
const json = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v));
const str = (v: unknown): string => String(v);
const num = (v: unknown): number => Number(v);
const optNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const optStr = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

// ---------------------------------------------------------------- bağlantı + göç

/** Veritabanını açar ve göçleri uygular. Varsayılan yol: DB_PATH ya da data/kapikolu.db; ':memory:' desteklenir. */
export function openDb(path: string = process.env.DB_PATH ?? DEFAULT_DB_PATH): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  if (path !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA synchronous = NORMAL");
    db.exec("PRAGMA busy_timeout = 3000");
  }
  migrate(db);
  return db;
}

export function userVersion(db: Db): number {
  return num((db.prepare("PRAGMA user_version").get() as Row).user_version);
}

/** Eksik göçleri tek tek (her biri kendi işleminde) uygular. Tekrar çağrılması zararsızdır. */
export function migrate(db: Db): number {
  let v = userVersion(db);
  if (v > SCHEMA_VERSION) throw new Error(`[db] Şema sürümü (${v}) koddan (${SCHEMA_VERSION}) yeni`);
  while (v < SCHEMA_VERSION) {
    tx(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
    v++;
  }
  return v;
}

/** BEGIN/COMMIT; hata olursa ROLLBACK ve yeniden fırlat. */
export function tx<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* işlem zaten kapanmış olabilir */
    }
    throw e;
  }
}

/** Başka veri kümesindeki aynı kimlik sessizce ezilmesin. */
function assertNoCrossDataset(db: Db, table: "rooms" | "users" | "lectures", dataset: string, ids: string[]) {
  const row = db
    .prepare(`SELECT id, dataset FROM ${table} WHERE dataset <> ? AND id IN (SELECT value FROM json_each(?)) LIMIT 1`)
    .get(dataset, JSON.stringify(ids)) as Row | undefined;
  if (row) throw new Error(`[db] ${table}.${str(row.id)} zaten '${str(row.dataset)}' veri kümesinde; '${dataset}' ile çakışıyor`);
}

// ---------------------------------------------------------------- referans upsert (ON CONFLICT DO UPDATE; asla INSERT OR REPLACE)

interface RoomRow {
  id: string; code: string; type: string; floor: number; x: number | null; y: number | null; block: string | null;
  capacity: number | null; examCapacity: number | null; lastCleanedAt: number | null; lastCleanedBy: string | null;
}
function upsertRooms(db: Db, dataset: string, rooms: RoomRow[]) {
  assertNoCrossDataset(db, "rooms", dataset, rooms.map((r) => r.id));
  const st = db.prepare(`
    INSERT INTO rooms (id, dataset, ord, code, type, floor, x, y, block, capacity, exam_capacity, last_cleaned_at, last_cleaned_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET dataset = excluded.dataset, ord = excluded.ord, code = excluded.code, type = excluded.type,
      floor = excluded.floor, x = excluded.x, y = excluded.y, block = excluded.block, capacity = excluded.capacity,
      exam_capacity = excluded.exam_capacity, last_cleaned_at = excluded.last_cleaned_at, last_cleaned_by = excluded.last_cleaned_by`);
  rooms.forEach((r, i) =>
    st.run(r.id, dataset, i, r.code, r.type, r.floor, r.x, r.y, r.block, r.capacity, r.examCapacity, r.lastCleanedAt, r.lastCleanedBy),
  );
}

interface UserRow { id: string; name: string; role: string; floor: number | null; entryWhenAway: number | null }
function upsertUsers(db: Db, dataset: string, users: UserRow[]) {
  assertNoCrossDataset(db, "users", dataset, users.map((u) => u.id));
  const st = db.prepare(`
    INSERT INTO users (id, dataset, ord, name, role, floor, entry_when_away) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET dataset = excluded.dataset, ord = excluded.ord, name = excluded.name, role = excluded.role,
      floor = excluded.floor, entry_when_away = excluded.entry_when_away`);
  users.forEach((u, i) => st.run(u.id, dataset, i, u.name, u.role, u.floor, u.entryWhenAway));
}

interface LectureRow {
  id: string; roomId: string; userId: string | null; course: string; courseName: string | null; courseCode: string | null;
  section: number | null; studentCount: number | null; department: string | null; weekday: number; start: string; end: string;
}
function upsertLectures(db: Db, dataset: string, lectures: LectureRow[]) {
  assertNoCrossDataset(db, "lectures", dataset, lectures.map((l) => l.id));
  const st = db.prepare(`
    INSERT INTO lectures (id, dataset, ord, room_id, user_id, course, course_name, course_code, section, student_count, department, weekday, start_hhmm, end_hhmm)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET dataset = excluded.dataset, ord = excluded.ord, room_id = excluded.room_id, user_id = excluded.user_id,
      course = excluded.course, course_name = excluded.course_name, course_code = excluded.course_code, section = excluded.section,
      student_count = excluded.student_count, department = excluded.department, weekday = excluded.weekday,
      start_hhmm = excluded.start_hhmm, end_hhmm = excluded.end_hhmm`);
  lectures.forEach((l, i) =>
    st.run(l.id, dataset, i, l.roomId, l.userId, l.course, l.courseName, l.courseCode, l.section, l.studentCount, l.department, l.weekday, l.start, l.end),
  );
}

/** Veri kümesinde artık bulunmayan referans satırlarını siler (bağımlılar önce). */
function pruneDataset(db: Db, dataset: string, keep: { rooms: string[]; users: string[]; lectures: string[] }) {
  const del = (table: string, ids: string[]) =>
    db.prepare(`DELETE FROM ${table} WHERE dataset = ? AND id NOT IN (SELECT value FROM json_each(?))`).run(dataset, JSON.stringify(ids));
  del("lectures", keep.lectures);
  del("users", keep.users);
  del("rooms", keep.rooms);
}

// ---------------------------------------------------------------- saveState / loadState

const OPERATIONAL_TABLES = ["feedback", "notifications", "agent_actions", "agent_logs", "tasks", "room_flags", "staff_notes", "status_overrides"];

/**
 * Tüm AppState'i tek işlemde yazar. Referans tabloları (demo) upsert edilir, operasyonel tablolar tamamen yenilenir.
 * Aynı durumla tekrar çağrılması aynı satırları üretir (idempotent). Ajan çalışma alanları (agent.*) yazılmaz.
 */
export function saveState(db: Db, s: AppState): void {
  const D = DEMO_DATASET;
  tx(db, () => {
    // 1. operasyonel tablolar (önce silinir ki referans budaması FK'ye takılmasın)
    for (const t of OPERATIONAL_TABLES) db.exec(`DELETE FROM ${t}`);

    // 2. referans verisi
    upsertRooms(db, D, s.rooms.map((r) => ({
      id: r.id, code: r.code, type: r.type, floor: r.floor, x: r.x, y: r.y, block: null, capacity: null, examCapacity: null,
      lastCleanedAt: r.lastCleanedAt, lastCleanedBy: r.lastCleanedBy,
    })));
    upsertUsers(db, D, s.users.map((u) => ({ id: u.id, name: u.name, role: u.role, floor: n(u.floor), entryWhenAway: b(u.entryWhenAway) })));
    db.prepare("DELETE FROM user_rooms WHERE user_id IN (SELECT id FROM users WHERE dataset = ?)").run(D);
    const ur = db.prepare("INSERT INTO user_rooms (user_id, room_id, ord) VALUES (?, ?, ?)");
    for (const u of s.users) u.roomIds.forEach((rid, i) => ur.run(u.id, rid, i));
    db.prepare("DELETE FROM rules WHERE dataset = ?").run(D);
    const ru = db.prepare("INSERT INTO rules (dataset, ord, user_id, weekday, start_hhmm, end_hhmm, status) VALUES (?, ?, ?, ?, ?, ?, ?)");
    s.rules.forEach((r, i) => ru.run(D, i, r.userId, r.weekday, r.start, r.end, r.status));
    upsertLectures(db, D, s.lectures.map((l) => ({
      id: l.id, roomId: l.roomId, userId: l.userId, course: l.course, courseName: null, courseCode: null,
      section: null, studentCount: null, department: null, weekday: l.weekday, start: l.start, end: l.end,
    })));
    pruneDataset(db, D, { rooms: s.rooms.map((r) => r.id), users: s.users.map((u) => u.id), lectures: s.lectures.map((l) => l.id) });

    // 3. operasyonel veri
    const ov = db.prepare("INSERT INTO status_overrides (id, ord, user_id, status, from_at, until_at, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    s.overrides.forEach((o, i) => ov.run(o.id, i, o.userId, o.status, o.from, o.until, o.source, o.createdAt));

    const no = db.prepare("INSERT INTO staff_notes (id, ord, user_id, room_id, text, from_at, until_at, task_type, urgent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    s.notes.forEach((x, i) => no.run(x.id, i, x.userId, x.roomId, x.text, x.from, x.until, x.taskType, b(x.urgent)));

    const fl = db.prepare("INSERT INTO room_flags (id, ord, room_id, kind, until_at, reason, by_who) VALUES (?, ?, ?, ?, ?, ?, ?)");
    s.flags.forEach((f, i) => fl.run(f.id, i, f.roomId, f.kind, f.until, f.reason, f.by));

    const ta = db.prepare(`INSERT INTO tasks (id, ord, room_id, staff_id, status, priority, task_type, instructions, reason, window_end,
      scheduled_for, created_by, created_at, assigned_at, started_at, done_at, simulated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    s.tasks.forEach((t, i) =>
      ta.run(t.id, i, t.roomId, t.staffId, t.status, t.priority, t.taskType, t.instructions, t.reason, t.windowEnd,
        t.scheduledFor, t.createdBy, t.createdAt, t.assignedAt, t.startedAt, t.doneAt, b(t.simulated)),
    );

    const lg = db.prepare(`INSERT INTO agent_logs (id, ord, ts, trigger_text, mode, system_actions_json, summary, duration_ms, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const ac = db.prepare("INSERT INTO agent_actions (log_id, rejected, seq, tool, input_json, ok, result) VALUES (?, ?, ?, ?, ?, ?, ?)");
    s.agentLogs.forEach((l, i) => {
      lg.run(l.id, i, l.ts, l.trigger, l.mode, JSON.stringify(l.systemActions), l.summary, l.durationMs, l.error);
      l.actions.forEach((a, k) => ac.run(l.id, 0, k, a.tool, json(a.input), b(a.ok), a.result));
      l.rejected.forEach((a, k) => ac.run(l.id, 1, k, a.tool, json(a.input), b(a.ok), a.result));
    });

    const nt = db.prepare("INSERT INTO notifications (id, ord, user_id, text, ts, kind, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?)");
    s.notifications.forEach((x, i) => nt.run(x.id, i, x.userId, x.text, x.ts, n(x.kind), json(x.payload)));

    const fb = db.prepare("INSERT INTO feedback (id, ord, user_id, room_id, task_id, positive, comment, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    s.feedback.forEach((f, i) => fb.run(f.id, i, f.userId, f.roomId, f.taskId, b(f.positive), f.comment, f.ts));

    // 4. tekil değerler
    const meta = db.prepare("INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    meta.run("sim_now", String(s.simNow));
    meta.run("seq", String(s.seq));
    meta.run("settings", JSON.stringify(s.settings));
    meta.run("saved_at", new Date().toISOString());
  });
}

const all = (db: Db, sql: string, ...p: Param[]) => db.prepare(sql).all(...p) as Row[];

/** Kaydedilmiş demo durumunu okur; hiç kayıt yoksa null. Ajan çalışma alanları sıfırlanmış döner. */
export function loadState(db: Db): AppState | null {
  const metaRows = all(db, "SELECT key, value FROM app_meta");
  const meta = new Map(metaRows.map((r) => [str(r.key), str(r.value)]));
  if (!meta.has("sim_now")) return null;
  const D = DEMO_DATASET;

  const rooms: Room[] = all(db, "SELECT * FROM rooms WHERE dataset = ? ORDER BY ord", D).map((r) => ({
    id: str(r.id), code: str(r.code), type: str(r.type) as Room["type"], floor: num(r.floor) as Room["floor"],
    x: num(r.x), y: num(r.y), lastCleanedAt: optNum(r.last_cleaned_at), lastCleanedBy: optStr(r.last_cleaned_by),
  }));

  const roomIdsByUser = new Map<string, string[]>();
  for (const r of all(db, "SELECT ur.user_id, ur.room_id FROM user_rooms ur JOIN users u ON u.id = ur.user_id WHERE u.dataset = ? ORDER BY ur.user_id, ur.ord", D)) {
    const k = str(r.user_id);
    if (!roomIdsByUser.has(k)) roomIdsByUser.set(k, []);
    roomIdsByUser.get(k)!.push(str(r.room_id));
  }
  const users: User[] = all(db, "SELECT * FROM users WHERE dataset = ? ORDER BY ord", D).map((r) => {
    const u: User = { id: str(r.id), name: str(r.name), role: str(r.role) as User["role"], roomIds: roomIdsByUser.get(str(r.id)) ?? [] };
    if (r.floor !== null) u.floor = num(r.floor) as 1 | 2;
    if (r.entry_when_away !== null) u.entryWhenAway = num(r.entry_when_away) === 1;
    return u;
  });

  const rules: Rule[] = all(db, "SELECT * FROM rules WHERE dataset = ? ORDER BY ord", D).map((r) => ({
    userId: str(r.user_id), weekday: num(r.weekday), start: str(r.start_hhmm), end: str(r.end_hhmm), status: "DND",
  }));

  const lectures: Lecture[] = all(db, "SELECT * FROM lectures WHERE dataset = ? ORDER BY ord", D).map((r) => ({
    id: str(r.id), course: str(r.course), userId: str(r.user_id), roomId: str(r.room_id),
    weekday: num(r.weekday), start: str(r.start_hhmm), end: str(r.end_hhmm),
  }));

  const overrides: StatusOverride[] = all(db, "SELECT * FROM status_overrides ORDER BY ord").map((r) => ({
    id: str(r.id), userId: str(r.user_id), status: str(r.status) as StatusOverride["status"],
    from: num(r.from_at), until: num(r.until_at), source: str(r.source) as StatusOverride["source"], createdAt: num(r.created_at),
  }));

  const notes: StaffNote[] = all(db, "SELECT * FROM staff_notes ORDER BY ord").map((r) => ({
    id: str(r.id), userId: str(r.user_id), roomId: str(r.room_id), text: str(r.text), from: num(r.from_at), until: num(r.until_at),
    taskType: optStr(r.task_type) as StaffNote["taskType"], urgent: num(r.urgent) === 1,
  }));

  const flags: RoomFlag[] = all(db, "SELECT * FROM room_flags ORDER BY ord").map((r) => ({
    id: str(r.id), roomId: str(r.room_id), kind: str(r.kind) as RoomFlag["kind"], until: num(r.until_at), reason: str(r.reason), by: str(r.by_who),
  }));

  const tasks: Task[] = all(db, "SELECT * FROM tasks ORDER BY ord").map((r) => {
    const t: Task = {
      id: str(r.id), roomId: str(r.room_id), staffId: optStr(r.staff_id), status: str(r.status) as Task["status"],
      priority: num(r.priority), taskType: str(r.task_type) as Task["taskType"], instructions: str(r.instructions), reason: str(r.reason),
      windowEnd: optNum(r.window_end), scheduledFor: optNum(r.scheduled_for), createdBy: str(r.created_by) as Task["createdBy"],
      createdAt: num(r.created_at), assignedAt: optNum(r.assigned_at), startedAt: optNum(r.started_at), doneAt: optNum(r.done_at),
    };
    if (r.simulated !== null) t.simulated = num(r.simulated) === 1;
    return t;
  });

  const actionsByLog = new Map<string, { actions: AgentAction[]; rejected: AgentAction[] }>();
  for (const r of all(db, "SELECT * FROM agent_actions ORDER BY log_id, rejected, seq")) {
    const k = str(r.log_id);
    if (!actionsByLog.has(k)) actionsByLog.set(k, { actions: [], rejected: [] });
    const a: AgentAction = {
      tool: str(r.tool), input: r.input_json === null ? undefined : JSON.parse(str(r.input_json)), ok: num(r.ok) === 1, result: str(r.result),
    };
    actionsByLog.get(k)![num(r.rejected) === 1 ? "rejected" : "actions"].push(a);
  }
  const agentLogs: AgentLog[] = all(db, "SELECT * FROM agent_logs ORDER BY ord").map((r) => ({
    id: str(r.id), ts: num(r.ts), trigger: str(r.trigger_text), mode: str(r.mode) as AgentLog["mode"],
    actions: actionsByLog.get(str(r.id))?.actions ?? [], rejected: actionsByLog.get(str(r.id))?.rejected ?? [],
    systemActions: JSON.parse(str(r.system_actions_json)) as string[], summary: str(r.summary),
    durationMs: num(r.duration_ms), error: optStr(r.error),
  }));

  const notifications: Notification[] = all(db, "SELECT * FROM notifications ORDER BY ord").map((r) => {
    const x: Notification = { id: str(r.id), userId: str(r.user_id), text: str(r.text), ts: num(r.ts) };
    if (r.kind !== null) x.kind = str(r.kind) as Notification["kind"];
    if (r.payload_json !== null) x.payload = JSON.parse(str(r.payload_json));
    return x;
  });

  const feedback: Feedback[] = all(db, "SELECT * FROM feedback ORDER BY ord").map((r) => ({
    id: str(r.id), userId: str(r.user_id), roomId: str(r.room_id), taskId: optStr(r.task_id),
    positive: num(r.positive) === 1, comment: optStr(r.comment), ts: num(r.ts),
  }));

  const defaults: Settings = { llmEnabled: true, agentMode: "tools", autoCompleteOnJump: true };
  const settings: Settings = { ...defaults, ...(JSON.parse(meta.get("settings") ?? "{}") as Partial<Settings>) };

  return {
    simNow: Number(meta.get("sim_now")), seq: Number(meta.get("seq") ?? 0),
    rooms, users, rules, lectures, overrides, notes, flags, tasks, agentLogs, notifications, feedback, settings,
    agent: { running: false, pending: [], timer: null, lastRunAt: null, generation: 0 },
  };
}

// ---------------------------------------------------------------- gerçek derslik programı içe aktarımı

interface DerslikJson {
  rooms: { id: string; code: string; type: string; block?: string; floor: number; capacity?: number; examCapacity?: number }[];
  instructors: { id: string; name: string }[];
  lectures: {
    id: string; roomId: string; weekday: number; start: string; end: string; courseCode: string; courseName?: string;
    section?: number; studentCount?: number; instructorIds?: string[]; department?: string;
  }[];
}

/** data/derslikler.json → 'pau-muh-a' veri kümesi (sınıflar, hocalar academic, dersler). Tekrar çalıştırılabilir. */
export function importDerslik(db: Db, jsonPath: string): { rooms: number; users: number; lectures: number } {
  const d = JSON.parse(readFileSync(jsonPath, "utf8")) as DerslikJson;
  const D = DERSLIK_DATASET;
  tx(db, () => {
    upsertRooms(db, D, d.rooms.map((r) => ({
      id: r.id, code: r.code, type: "classroom", floor: r.floor, x: null, y: null, block: r.block ?? null,
      capacity: r.capacity ?? null, examCapacity: r.examCapacity ?? null, lastCleanedAt: null, lastCleanedBy: null,
    })));
    upsertUsers(db, D, d.instructors.map((h) => ({ id: h.id, name: h.name, role: "academic", floor: null, entryWhenAway: null })));
    upsertLectures(db, D, d.lectures.map((l) => ({
      id: l.id, roomId: l.roomId, userId: l.instructorIds?.[0] ?? null, course: l.courseCode, courseName: l.courseName ?? null,
      courseCode: l.courseCode, section: l.section ?? null, studentCount: l.studentCount ?? null, department: l.department ?? null,
      weekday: l.weekday, start: l.start, end: l.end,
    })));
    pruneDataset(db, D, { rooms: d.rooms.map((r) => r.id), users: d.instructors.map((h) => h.id), lectures: d.lectures.map((l) => l.id) });
  });
  return { rooms: d.rooms.length, users: d.instructors.length, lectures: d.lectures.length };
}

// ---------------------------------------------------------------- rapor sorguları

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export interface FreeWindow { start: string; end: string; minutes: number }
export interface ClassroomWindows { roomId: string; code: string; capacity: number | null; windows: FreeWindow[] }

/**
 * Bir veri kümesindeki sınıfların verilen haftanın gününde (1=Pzt..7=Paz) 08:00-18:00 arası boş pencereleri.
 * minMinutes'tan kısa aralar (ör. ders arası 10 dk) atılır. roomId verilirse yalnızca o sınıf.
 */
export function classroomFreeWindows(
  db: Db, dataset: string, weekday: number, minMinutes = 15, roomId?: string,
  dayStart = "08:00", dayEnd = "18:00",
): ClassroomWindows[] {
  const rooms = all(db,
    `SELECT id, code, capacity FROM rooms WHERE dataset = ? AND type = 'classroom' ${roomId ? "AND id = ?" : ""} ORDER BY ord, code`,
    ...(roomId ? [dataset, roomId] : [dataset]));
  const lec = db.prepare("SELECT start_hhmm, end_hhmm FROM lectures WHERE room_id = ? AND weekday = ? ORDER BY start_hhmm");
  const d0 = toMin(dayStart), d1 = toMin(dayEnd);
  return rooms.map((r) => {
    // Gece yarısını aşan son slot (23:40-00:25) gün sonuna kırpılır
    const busy = (lec.all(str(r.id), weekday) as Row[])
      .map((l) => [toMin(str(l.start_hhmm)), toMin(str(l.end_hhmm))] as const)
      .map(([s, e]) => [s, e <= s ? 24 * 60 : e] as const)
      .sort((a, z) => a[0] - z[0]);
    const windows: FreeWindow[] = [];
    let cur = d0;
    const push = (s: number, e: number) => {
      if (e - s >= minMinutes) windows.push({ start: toHHMM(s), end: toHHMM(e), minutes: e - s });
    };
    for (const [s, e] of busy) {
      if (e <= cur) continue;
      if (s >= d1) break;
      if (s > cur) push(cur, Math.min(s, d1));
      cur = Math.max(cur, e);
    }
    if (cur < d1) push(cur, d1);
    return { roomId: str(r.id), code: str(r.code), capacity: optNum(r.capacity), windows };
  });
}

export interface CleaningRecord {
  taskId: string; status: string; taskType: string; staffId: string | null; staffName: string | null;
  createdAt: number; startedAt: number | null; doneAt: number | null; reason: string;
  feedback: { positive: boolean; comment: string | null } | null;
}

/** Bir odanın görev geçmişi (yeniden eskiye) ve varsa hoca geri bildirimi. */
export function cleaningHistory(db: Db, roomId: string): CleaningRecord[] {
  return all(db, `
    SELECT t.id, t.status, t.task_type, t.staff_id, u.name AS staff_name, t.created_at, t.started_at, t.done_at, t.reason,
           f.positive AS fb_positive, f.comment AS fb_comment
    FROM tasks t
    LEFT JOIN users u ON u.id = t.staff_id
    LEFT JOIN feedback f ON f.id = (SELECT id FROM feedback x WHERE x.task_id = t.id ORDER BY x.ts DESC LIMIT 1)
    WHERE t.room_id = ?
    ORDER BY COALESCE(t.done_at, t.started_at, t.created_at) DESC, t.ord DESC`, roomId).map((r) => ({
    taskId: str(r.id), status: str(r.status), taskType: str(r.task_type), staffId: optStr(r.staff_id), staffName: optStr(r.staff_name),
    createdAt: num(r.created_at), startedAt: optNum(r.started_at), doneAt: optNum(r.done_at), reason: str(r.reason),
    feedback: r.fb_positive === null ? null : { positive: num(r.fb_positive) === 1, comment: optStr(r.fb_comment) },
  }));
}

export interface StaffLoad {
  staffId: string; name: string; floor: number | null; openTasks: number; inProgress: number; doneTasks: number;
  bouncedTasks: number; cleaningMinutes: number;
}

/** Personel başına açık/tamamlanan görev sayıları (v_staff_load). */
export function staffLoad(db: Db): StaffLoad[] {
  return all(db, "SELECT * FROM v_staff_load").map((r) => ({
    staffId: str(r.staff_id), name: str(r.name), floor: optNum(r.floor), openTasks: num(r.open_tasks ?? 0),
    inProgress: num(r.in_progress ?? 0), doneTasks: num(r.done_tasks ?? 0), bouncedTasks: num(r.bounced_tasks ?? 0),
    cleaningMinutes: num(r.cleaning_minutes ?? 0),
  }));
}

const STAT_TABLES = [
  "rooms", "users", "user_rooms", "rules", "lectures", "status_overrides", "staff_notes", "room_flags", "tasks",
  "agent_logs", "agent_actions", "notifications", "feedback",
] as const;

/** Tablo satır sayıları + referans tablolarının veri kümesi kırılımı. */
export function dbStats(db: Db): { version: number; tables: Record<string, number>; byDataset: Record<string, Record<string, number>> } {
  const tables: Record<string, number> = {};
  for (const t of STAT_TABLES) tables[t] = num((db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get() as Row).c);
  const byDataset: Record<string, Record<string, number>> = {};
  for (const t of ["rooms", "users", "lectures"] as const)
    for (const r of all(db, `SELECT dataset, COUNT(*) AS c FROM ${t} GROUP BY dataset`))
      (byDataset[str(r.dataset)] ??= {})[t] = num(r.c);
  return { version: userVersion(db), tables, byDataset };
}
