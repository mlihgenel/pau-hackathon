// SQLite kalıcılık katmanı testleri: şema/göç, kısıtlar, saveState↔loadState gidiş-dönüşü, derslik içe aktarımı,
// rapor sorguları ve store entegrasyonu. Varsayılan DB dosyasına (data/kapikolu.db) asla dokunmaz.
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppState } from "../types";
import {
  classroomFreeWindows, cleaningHistory, DERSLIK_DATASET, dbStats, importDerslik, loadState, migrate, openDb, saveState,
  staffLoad, userVersion, type Db,
} from "../db";
import { SCHEMA_VERSION } from "../db/schema";
import { createInitialState } from "../seed";
import { configurePersistence, getState, persistenceEnabled, persistNow, persistSoon, resetState } from "../store";
import { advanceTo } from "../clock";
import { applyStatus, deferRoom, recordFeedback, transition } from "../tasks";
import { runCoordinator } from "../agent";
import { at } from "../time";

const DERSLIK_JSON = join(process.cwd(), "data", "derslikler.json");
const derslik = JSON.parse(readFileSync(DERSLIK_JSON, "utf8")) as { rooms: unknown[]; lectures: unknown[]; instructors: unknown[] };

/** Karşılaştırma: ajan çalışma alanları hariç, JSON gidiş-dönüşünden sonra. */
const comparable = (s: AppState) => {
  const { agent: _agent, ...rest } = s;
  return JSON.parse(JSON.stringify(rest)) as Omit<AppState, "agent">;
};
const count = (db: Db, table: string) => Number((db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c);
const g = globalThis as unknown as { __kapikolu?: AppState };

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "kapikolu-db-"));
});
afterEach(() => {
  configurePersistence(null);
  rmSync(tmp, { recursive: true, force: true });
});
afterAll(() => {
  delete g.__kapikolu; // diğer test dosyaları temiz durumla başlasın
});

/** Gerçek işlemlerle (greedy ajan dahil) her tabloya satır düşen bir durum üretir. Kalıcılık kapalıyken çalışır. */
async function mutatedState(): Promise<AppState> {
  const s = resetState();
  s.settings.llmEnabled = false;
  s.settings.agentMode = "single";
  s.settings.autoCompleteOnJump = false; // tamamlamayı test kendisi yapsın

  const r1 = advanceTo(s, at(0, "09:00"));
  if (!r1.ok) throw new Error(r1.error);
  await runCoordinator(r1.events);

  const st = applyStatus(s, {
    userId: "u-ayse", source: "nl",
    items: [{ status: "DND", from: s.simNow, until: at(0, "13:00") }, { status: "CLEAN_OK", from: at(0, "15:00"), until: at(0, "16:50") }],
    note: { text: "Kâğıtlara dokunmayın.", taskType: "normal", urgent: false },
  });
  if (!st.ok) throw new Error(st.error);
  await runCoordinator([st.event]);

  const open = () => s.tasks.filter((k) => k.status === "assigned");
  const [t1, t2] = open();
  expect(t1 && t2, "greedy ajan en az iki görev atamalı").toBeTruthy();
  expect(transition(s, t1.id, "start", t1.staffId!, s.simNow).ok).toBe(true);
  const r2 = advanceTo(s, at(0, "09:30"));
  if (!r2.ok) throw new Error(r2.error);
  expect(transition(s, t1.id, "done", t1.staffId!, s.simNow).ok).toBe(true);
  expect(transition(s, t2.id, "occupied", t2.staffId!, s.simNow).ok).toBe(true);
  await runCoordinator(r2.events);

  const occupant = s.users.find((u) => u.roomIds.includes(t1.roomId))!;
  const fb = recordFeedback(s, { userId: occupant.id, roomId: t1.roomId, taskId: t1.id, positive: false, comment: "Çöp alınmamış" });
  expect(fb.ok).toBe(true);
  const other = s.rooms.find((r) => r.type === "office" && !s.flags.some((f) => f.roomId === r.id))!;
  expect(deferRoom(s, other.id, at(0, "12:00"), "Test ertelemesi", "agent").ok).toBe(true);

  // Uç durumlar: simulated, açıkça null payload, tanımsız eylem girdisi
  s.tasks[0].simulated = true;
  s.notifications.push({ id: "n-null", userId: "u-admin", text: "null payload", ts: s.simNow, kind: "info", payload: null });
  s.notifications.push({ id: "n-plain", userId: "u-admin", text: "kind/payload yok", ts: s.simNow });
  s.agentLogs.push({
    id: "log-x", ts: s.simNow, trigger: "test", mode: "none", actions: [{ tool: "noop", input: undefined, ok: true, result: "-" }],
    rejected: [{ tool: "assign_task", input: { room_id: "r-a205", nested: [1, { a: "ç" }] }, ok: false, result: "ROOM_NOT_AVAILABLE" }],
    systemActions: ["a", "b"], summary: "x", durationMs: 3, error: "e",
  });
  return s;
}

describe("şema ve göç", () => {
  it("user_version ayarlanır ve migrate idempotent", () => {
    const db = openDb(":memory:");
    expect(userVersion(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(2);
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(migrate(db)).toBe(SCHEMA_VERSION);
    expect(userVersion(db)).toBe(SCHEMA_VERSION);
    db.close();
  });

  it("dosya DB'de yeniden açınca göç tekrar uygulanmaz ve WAL açıktır", () => {
    const p = join(tmp, "a.db");
    openDb(p).close();
    const db = openDb(p);
    expect(userVersion(db)).toBe(SCHEMA_VERSION);
    expect((db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode).toBe("wal");
    expect((db.prepare("PRAGMA foreign_keys").get() as { foreign_keys: number }).foreign_keys).toBe(1);
    db.close();
  });

  it("beklenen tablolar, görünümler ve indeksler var", () => {
    const db = openDb(":memory:");
    const names = (type: string) =>
      (db.prepare("SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%'").all(type) as { name: string }[]).map((r) => r.name);
    expect(names("table")).toEqual(expect.arrayContaining([
      "app_meta", "rooms", "users", "user_rooms", "rules", "lectures", "status_overrides", "staff_notes", "room_flags",
      "tasks", "agent_logs", "agent_actions", "notifications", "feedback", "auth_users",
    ]));
    expect(names("view")).toEqual(expect.arrayContaining(["v_room_last_clean", "v_staff_load"]));
    expect(names("index")).toEqual(expect.arrayContaining([
      "idx_lectures_room_day", "idx_lectures_user_day", "idx_tasks_status", "idx_tasks_staff_status", "idx_tasks_room",
    ]));
    db.close();
  });
});

describe("kısıtlar", () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(":memory:");
    saveState(db, createInitialState());
  });
  afterEach(() => db.close());

  const insertTask = (roomId: string, over: Record<string, string> = {}) =>
    db.prepare(`INSERT INTO tasks (id, room_id, staff_id, status, priority, task_type, instructions, reason, created_by, created_at)
      VALUES (?, ?, ?, ?, 1, ?, '', '', ?, 0)`)
      .run("t-x", roomId, "s-ali", over.status ?? "assigned", over.taskType ?? "normal", over.createdBy ?? "agent");

  it("FK: olmayan odaya görev eklenemez", () => {
    expect(() => insertTask("r-yok")).toThrow(/FOREIGN KEY/);
    expect(() => insertTask("r-a101")).not.toThrow();
  });

  it("FK: olmayan kullanıcıya override eklenemez", () => {
    expect(() =>
      db.prepare("INSERT INTO status_overrides (id, user_id, status, from_at, until_at, source, created_at) VALUES ('o', 'u-yok', 'DND', 0, 1, 'button', 0)").run(),
    ).toThrow(/FOREIGN KEY/);
  });

  it("CHECK: geçersiz enum değerleri reddedilir", () => {
    expect(() => insertTask("r-a101", { status: "lost" })).toThrow(/CHECK/);
    expect(() => insertTask("r-a101", { taskType: "ultra" })).toThrow(/CHECK/);
    expect(() => insertTask("r-a101", { createdBy: "robot" })).toThrow(/CHECK/);
    expect(() => db.prepare("UPDATE rooms SET type = 'kitchen' WHERE id = 'r-a101'").run()).toThrow(/CHECK/);
    expect(() => db.prepare("UPDATE users SET role = 'dean' WHERE id = 'u-ayse'").run()).toThrow(/CHECK/);
    expect(() => db.prepare("UPDATE lectures SET weekday = 8 WHERE dataset = 'demo'").run()).toThrow(/CHECK/);
    expect(() =>
      db.prepare("INSERT INTO room_flags (id, room_id, kind, until_at, reason, by_who) VALUES ('f', 'r-a101', 'wet', 0, '', '')").run(),
    ).toThrow(/CHECK/);
  });

  it("agent_logs silinince eylemleri de silinir (CASCADE)", () => {
    db.prepare("INSERT INTO agent_logs (id, ts, trigger_text, mode, summary, duration_ms) VALUES ('L', 0, 't', 'none', '', 0)").run();
    db.prepare("INSERT INTO agent_actions (log_id, rejected, seq, tool, ok, result) VALUES ('L', 0, 0, 'x', 1, '')").run();
    db.prepare("DELETE FROM agent_logs WHERE id = 'L'").run();
    expect(count(db, "agent_actions")).toBe(0);
  });
});

describe("saveState ↔ loadState", () => {
  it("boş DB'de loadState null döner", () => {
    const db = openDb(":memory:");
    expect(loadState(db)).toBeNull();
    db.close();
  });

  it("seed durumu birebir geri gelir; ajan alanları sıfırlıdır", () => {
    const db = openDb(":memory:");
    const s = createInitialState();
    saveState(db, s);
    const back = loadState(db)!;
    expect(comparable(back)).toEqual(comparable(s));
    expect(back.agent).toEqual({ running: false, pending: [], timer: null, lastRunAt: null, generation: 0 });
    db.close();
  });

  it("gerçek işlemlerle değişmiş durum birebir geri gelir (görev, override, not, işaret, günlük, bildirim, geri bildirim)", async () => {
    const s = await mutatedState();
    for (const k of ["tasks", "overrides", "notes", "flags", "agentLogs", "notifications", "feedback"] as const)
      expect(s[k].length, k).toBeGreaterThan(0);
    expect(s.agentLogs.some((l) => l.actions.length > 0)).toBe(true);
    expect(s.tasks.some((k) => k.status === "done")).toBe(true);
    expect(s.notifications.some((n) => n.kind !== undefined && n.payload !== undefined)).toBe(true);

    const db = openDb(":memory:");
    saveState(db, s);
    const back = loadState(db)!;
    expect(comparable(back)).toEqual(comparable(s));
    // isteğe bağlı alanlar: yokken yok, varken aynı
    expect(back.tasks[0].simulated).toBe(true);
    expect("simulated" in back.tasks[1]).toBe(false);
    expect(back.notifications.find((n) => n.id === "n-null")!.payload).toBeNull();
    const plain = back.notifications.find((n) => n.id === "n-plain")!;
    expect("payload" in plain || "kind" in plain).toBe(false);
    expect(back.users.find((u) => u.id === "u-hakan")!.entryWhenAway).toBe(s.users.find((u) => u.id === "u-hakan")!.entryWhenAway);
    expect(back.settings).toEqual({ llmEnabled: false, agentMode: "single", autoCompleteOnJump: false });
    db.close();
  });

  it("iki kez kaydetmek idempotent (yinelenen satır yok)", async () => {
    const s = await mutatedState();
    const db = openDb(":memory:");
    saveState(db, s);
    const first = dbStats(db).tables;
    saveState(db, s);
    expect(dbStats(db).tables).toEqual(first);
    expect(first.tasks).toBe(s.tasks.length);
    expect(first.agent_actions).toBe(s.agentLogs.reduce((n, l) => n + l.actions.length + l.rejected.length, 0));
    expect(comparable(loadState(db)!)).toEqual(comparable(s));
    db.close();
  });

  it("silinen kayıtlar ve seed'den çıkan referans satırları budanır", async () => {
    const s = await mutatedState();
    const db = openDb(":memory:");
    saveState(db, s);
    const fresh = createInitialState();
    fresh.lectures = fresh.lectures.slice(1);
    saveState(db, fresh);
    expect(count(db, "tasks")).toBe(0);
    expect(count(db, "agent_actions")).toBe(0);
    expect(comparable(loadState(db)!)).toEqual(comparable(fresh));
    db.close();
  });

  it("dosya DB'de kalıcılık yeniden açınca korunur", async () => {
    const p = join(tmp, "k.db");
    const s = await mutatedState();
    const db1 = openDb(p);
    saveState(db1, s);
    db1.close();
    const db2 = openDb(p);
    expect(comparable(loadState(db2)!)).toEqual(comparable(s));
    db2.close();
  });
});

describe("derslik içe aktarımı ve raporlar", () => {
  let db: Db;
  beforeEach(() => {
    db = openDb(":memory:");
    saveState(db, createInitialState());
  });
  afterEach(() => db.close());

  it("sayılar JSON ile tutar ve tekrar içe aktarmak idempotent", () => {
    expect(derslik.rooms.length).toBe(26);
    expect(derslik.lectures.length).toBe(356);
    expect(derslik.instructors.length).toBe(144);
    const r = importDerslik(db, DERSLIK_JSON);
    expect(r).toEqual({ rooms: 26, users: 144, lectures: 356 });
    const once = dbStats(db);
    expect(once.byDataset[DERSLIK_DATASET]).toEqual({ rooms: 26, users: 144, lectures: 356 });
    importDerslik(db, DERSLIK_JSON);
    expect(dbStats(db)).toEqual(once);
    const row = db.prepare("SELECT * FROM lectures WHERE id = 'L0001'").get() as Record<string, unknown>;
    expect(row).toMatchObject({ room_id: "MUH-A-K2-36", user_id: "H025", course_code: "MENG 489", weekday: 1, start_hhmm: "08:55", end_hhmm: "11:30", section: 1, student_count: 23 });
    expect((db.prepare("SELECT capacity, type FROM rooms WHERE id = 'MUH-A-K2-36'").get() as Record<string, unknown>)).toEqual({ capacity: 77, type: "classroom" });
  });

  it("demo veri kümesi kirlenmez: loadState yalnızca demo verisini döner, sonraki saveState gerçek veriyi silmez", () => {
    const s = createInitialState();
    importDerslik(db, DERSLIK_JSON);
    expect(comparable(loadState(db)!)).toEqual(comparable(s));
    saveState(db, s);
    expect(dbStats(db).byDataset[DERSLIK_DATASET]).toEqual({ rooms: 26, users: 144, lectures: 356 });
  });

  it("classroomFreeWindows: MUH-A-K2-36 Pazartesi (10 dk ara atılır)", () => {
    importDerslik(db, DERSLIK_JSON);
    const [w] = classroomFreeWindows(db, DERSLIK_DATASET, 1, 15, "MUH-A-K2-36");
    expect(w.code).toBe("MUH-A-K2-36");
    expect(w.windows).toEqual([
      { start: "08:00", end: "08:55", minutes: 55 },
      { start: "11:30", end: "12:35", minutes: 65 },
      { start: "16:55", end: "18:00", minutes: 65 },
    ]);
    // eşik düşünce 15:10-15:20 arası da görünür
    const [w5] = classroomFreeWindows(db, DERSLIK_DATASET, 1, 5, "MUH-A-K2-36");
    expect(w5.windows.map((x) => `${x.start}-${x.end}`)).toContain("15:10-15:20");
  });

  it("classroomFreeWindows: dersi olmayan sınıf tüm gün boş; tüm sınıflar listelenir", () => {
    importDerslik(db, DERSLIK_JSON);
    const all = classroomFreeWindows(db, DERSLIK_DATASET, 3);
    expect(all).toHaveLength(26);
    expect(all.find((x) => x.roomId === "MUH-A-K4-41")!.windows).toEqual([{ start: "08:00", end: "18:00", minutes: 600 }]);
    for (const r of all) for (const x of r.windows) expect(x.minutes).toBeGreaterThanOrEqual(15);
  });

  it("cleaningHistory, staffLoad ve v_room_last_clean görevleri yansıtır", async () => {
    const s = await mutatedState();
    saveState(db, s);
    const done = s.tasks.find((k) => k.status === "done")!;
    const h = cleaningHistory(db, done.roomId);
    const rec = h.find((x) => x.taskId === done.id)!;
    expect(rec).toMatchObject({ status: "done", staffId: done.staffId, doneAt: done.doneAt });
    expect(rec.staffName).toBe(s.users.find((u) => u.id === done.staffId)!.name);
    expect(rec.feedback).toEqual({ positive: false, comment: "Çöp alınmamış" });

    const load = staffLoad(db);
    expect(load.map((x) => x.staffId)).toEqual(s.users.filter((u) => u.role === "staff").map((u) => u.id));
    for (const x of load) {
      const mine = s.tasks.filter((k) => k.staffId === x.staffId);
      expect(x.openTasks).toBe(mine.filter((k) => k.status === "assigned" || k.status === "in_progress").length);
      expect(x.doneTasks).toBe(mine.filter((k) => k.status === "done").length);
    }
    const last = db.prepare("SELECT last_cleaned_at, last_cleaned_by FROM v_room_last_clean WHERE room_id = ?").get(done.roomId) as Record<string, unknown>;
    expect(last).toEqual({ last_cleaned_at: done.doneAt, last_cleaned_by: done.staffId });
  });
});

describe("store entegrasyonu", () => {
  it("vitest altında kalıcılık varsayılan olarak kapalı; persistSoon/persistNow no-op", () => {
    configurePersistence(null);
    expect(persistenceEnabled()).toBe(false);
    resetState();
    persistSoon();
    expect(persistNow()).toBe(false);
  });

  it("configurePersistence ile açılınca mutasyon + persistNow yeni bağlantıda görünür; getState kayıtlı durumu yükler", () => {
    const p = join(tmp, "store.db");
    configurePersistence({ enabled: true, path: p });
    expect(persistenceEnabled()).toBe(true);

    const s = resetState(); // taze durum hemen kaydedilir
    const check = openDb(p);
    expect(loadState(check)!.simNow).toBe(s.simNow);

    const st = applyStatus(s, { userId: "u-hakan", source: "button", items: [{ status: "SKIP", from: s.simNow, until: s.simNow + 60 }] });
    expect(st.ok).toBe(true);
    s.settings.autoCompleteOnJump = false;
    expect(persistNow()).toBe(true);
    const back = loadState(check)!;
    expect(back.overrides.some((o) => o.userId === "u-hakan" && o.status === "SKIP")).toBe(true);
    expect(back.settings.autoCompleteOnJump).toBe(false);
    expect(comparable(back)).toEqual(comparable(s));
    check.close();

    // Süreç yeniden başlamış gibi: bellek içi durum yok → getState DB'den yükler
    delete g.__kapikolu;
    configurePersistence({ enabled: true, path: p });
    const reloaded = getState();
    expect(reloaded).not.toBe(s);
    expect(comparable(reloaded)).toEqual(comparable(s));
  });

  it("persistSoon debounce ile yazar", async () => {
    const p = join(tmp, "soon.db");
    configurePersistence({ enabled: true, path: p });
    const s = resetState();
    const r = advanceTo(s, s.simNow + 5);
    expect(r.ok).toBe(true);
    persistSoon();
    persistSoon();
    await new Promise((res) => setTimeout(res, 450));
    const db = openDb(p);
    expect(loadState(db)!.simNow).toBe(s.simNow);
    db.close();
  });
});
