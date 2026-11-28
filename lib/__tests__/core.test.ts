import { beforeEach, describe, expect, it, vi } from "vitest";

// seed.json'a bağımlı olmamak için seed modülü sahte; testler kendi fixture'ını kurar.
vi.mock("../seed", () => ({
  SeedSchema: {},
  createInitialState: () => {
    throw new Error("testte kullanılmaz");
  },
}));

import type { AppState, StatusOverride } from "../types";
import { at, DAY } from "../time";
import { classroomWindows, cleanState, needsCleaning, personalStatus, roomAvailability } from "../availability";
import { isOverdueOccupant, privacyLeak, privacyLeakFor, validateAssignment, validateCancel, validateDefer, validateNotify } from "../rules";
import {
  applyStatus,
  autoCompleteForJump,
  cancelTask,
  createTask,
  deferRoom,
  mergeNotes,
  recordFeedback,
  revalidateOpenTasks,
  SANITIZED_NOTE,
  syncPlannedTasks,
  transition,
} from "../tasks";
import { advanceTo, boundaryEvents } from "../clock";
import { buildSnapshot, buildStaffSnapshot, computeMetrics } from "../snapshot";

const T = (hhmm: string) => at(0, hhmm); // demo günü (Çarşamba)

function fixture(): AppState {
  return {
    simNow: T("08:45"),
    seq: 0,
    rooms: [
      { id: "r-a205", code: "A-205", type: "office", floor: 2, x: 3, y: 0, lastCleanedAt: at(-1, "16:30"), lastCleanedBy: null },
      { id: "r-a212", code: "A-212", type: "office", floor: 2, x: 5, y: 0, lastCleanedAt: at(-1, "16:30"), lastCleanedBy: null },
      { id: "r-a220", code: "A-220", type: "office", floor: 2, x: 7, y: 0, lastCleanedAt: at(-1, "16:30"), lastCleanedBy: null },
      { id: "r-a214", code: "A-214", type: "office", floor: 2, x: 6, y: 0, lastCleanedAt: at(-3, "16:30"), lastCleanedBy: null },
      { id: "r-b104", code: "B-104", type: "classroom", floor: 1, x: 3, y: 2, lastCleanedAt: at(-1, "17:30"), lastCleanedBy: null },
      { id: "r-b101", code: "B-101", type: "classroom", floor: 1, x: 0, y: 2, lastCleanedAt: at(-1, "17:30"), lastCleanedBy: null },
    ],
    users: [
      { id: "u-ayse", name: "Dr. Öğr. Üyesi Ayşe Yıldırım", role: "academic", roomIds: ["r-a205"], entryWhenAway: true },
      { id: "u-mehmet", name: "Doç. Dr. Mehmet Kurtuluş", role: "academic", roomIds: ["r-a212"], entryWhenAway: true },
      { id: "u-hakan", name: "Prof. Dr. Hakan Özdemirci", role: "academic", roomIds: ["r-a214"] },
      { id: "u-ra1", name: "Arş. Gör. Bir", role: "academic", roomIds: ["r-a220"], entryWhenAway: true },
      { id: "u-ra2", name: "Arş. Gör. İki", role: "academic", roomIds: ["r-a220"], entryWhenAway: true },
      { id: "s-ali", name: "Ali", role: "staff", roomIds: [], floor: 1 },
      { id: "s-fatma", name: "Fatma", role: "staff", roomIds: [], floor: 2 },
      { id: "u-admin", name: "Yönetici", role: "admin", roomIds: [] },
    ],
    rules: [{ userId: "u-hakan", weekday: 3, start: "09:00", end: "12:00", status: "DND" }],
    lectures: [
      { id: "l-1", course: "MAT101", userId: "u-ayse", roomId: "r-b104", weekday: 3, start: "09:00", end: "10:50" },
      { id: "l-2", course: "FIZ102", userId: "u-mehmet", roomId: "r-b104", weekday: 3, start: "11:30", end: "13:20" },
      { id: "l-3", course: "LAB1", userId: "u-ra1", roomId: "r-b101", weekday: 3, start: "09:00", end: "10:50" },
      { id: "l-4", course: "LAB2", userId: "u-ra2", roomId: "r-b101", weekday: 3, start: "11:00", end: "12:00" },
      { id: "l-5", course: "MAT102", userId: "u-mehmet", roomId: "r-b104", weekday: 3, start: "14:00", end: "15:00" },
      { id: "l-6", course: "PER", userId: "u-ayse", roomId: "r-b104", weekday: 4, start: "09:00", end: "10:00" },
    ],
    overrides: [],
    notes: [],
    flags: [],
    tasks: [],
    agentLogs: [],
    notifications: [],
    feedback: [],
    settings: { llmEnabled: false, agentMode: "tools", autoCompleteOnJump: true },
    agent: { running: false, pending: [], timer: null, lastRunAt: null, generation: 0 },
  };
}

let s: AppState;
beforeEach(() => {
  s = fixture();
});

function override(userId: string, status: StatusOverride["status"], from: string, until: string, createdAt = s.simNow): StatusOverride {
  const o: StatusOverride = { id: `o-${++s.seq}`, userId, status, from: T(from), until: T(until), source: "button", createdAt };
  s.overrides.push(o);
  return o;
}

const assign = (roomId: string, staffId = "s-ali", extra: Partial<{ instructions: string; reason: string; taskType: "light" | "normal" | "deep" }> = {}) =>
  createTask(
    s,
    { roomId, staffId, taskType: extra.taskType ?? "normal", priority: 50, instructions: extra.instructions ?? "", reason: extra.reason ?? "Pencere uygun." },
    "manual",
  );

describe("personalStatus öncelik", () => {
  it("1. DND override → oda NOT_NOW", () => {
    override("u-ayse", "DND", "08:30", "12:00");
    const av = roomAvailability(s, "r-a205", T("10:00"));
    expect(av.status).toBe("NOT_NOW");
    expect(av.publicLabel).toBe("Şu an uygun değil");
    expect(av.publicLabel).not.toMatch(/derste|rahatsız/i);
  });

  it("en son oluşturulan override kazanır", () => {
    override("u-ayse", "DND", "08:00", "18:00", T("08:00"));
    override("u-ayse", "CLEAN_OK", "10:00", "11:00", T("08:50"));
    expect(personalStatus(s, "u-ayse", T("10:30")).status).toBe("AVAILABLE");
    expect(personalStatus(s, "u-ayse", T("11:30")).status).toBe("NOT_NOW");
  });

  it("override > kural > ders > bilinmiyor", () => {
    // Hakan: kural 09:00-12:00 DND
    expect(personalStatus(s, "u-hakan", T("10:00")).status).toBe("NOT_NOW");
    expect(personalStatus(s, "u-hakan", T("10:00")).reason).toMatch(/Ofis saati/);
    override("u-hakan", "CLEAN_OK", "10:00", "10:30");
    expect(personalStatus(s, "u-hakan", T("10:10")).status).toBe("AVAILABLE");
    // Ders yokken, override yokken
    expect(personalStatus(s, "u-hakan", T("13:00")).status).toBe("UNKNOWN");
    // Ayşe dersi var (başka odada) ama SKIP override daha güçlü
    override("u-ayse", "SKIP", "08:00", "18:00");
    expect(personalStatus(s, "u-ayse", T("09:30")).status).toBe("SKIP");
    expect(roomAvailability(s, "r-a205", T("09:30")).status).toBe("SKIP");
  });

  it("2. Ders sürerken ofis AVAILABLE, windowEnd = ders bitişi; sonraki DND pencereyi keser", () => {
    const av = roomAvailability(s, "r-a205", T("09:30"));
    expect(av.status).toBe("AVAILABLE");
    expect(av.windowEnd).toBe(T("10:50"));
    expect(av.reason).toBe("Derste (MAT101)");
    expect(av.publicLabel).toBe("10:50'ye kadar uygun");
    override("u-ayse", "DND", "10:30", "12:00");
    expect(roomAvailability(s, "r-a205", T("09:30")).windowEnd).toBe(T("10:30"));
  });

  it("3. Ortak odada tek bir DND → NOT_NOW; biri bilinmiyorsa UNKNOWN; ikisi derste → AVAILABLE(min)", () => {
    expect(roomAvailability(s, "r-a220", T("09:30")).status).toBe("UNKNOWN"); // ra1 derste, ra2 bilinmiyor
    expect(roomAvailability(s, "r-a220", T("11:10")).status).toBe("UNKNOWN");
    s.lectures.push({ id: "l-x", course: "X", userId: "u-ra2", roomId: "r-b104", weekday: 3, start: "09:00", end: "10:00" });
    const both = roomAvailability(s, "r-a220", T("09:30"));
    expect(both.status).toBe("AVAILABLE");
    expect(both.windowEnd).toBe(T("10:00"));
    override("u-ra2", "DND", "08:00", "18:00");
    const av = roomAvailability(s, "r-a220", T("09:30"));
    expect(av.status).toBe("NOT_NOW");
    expect(av.reason).toMatch(/Ortak oda/);
  });
});

describe("sınıf", () => {
  it("4. 15 dakikadan kısa boşluk → NOT_NOW; 40 dk boşluk → AVAILABLE", () => {
    // B-101: 09:00-10:50, 11:00-12:00 → 10 dk boşluk
    const short = roomAvailability(s, "r-b101", T("10:50"));
    expect(short.status).toBe("NOT_NOW");
    expect(short.reason).toBe("Sıradaki derse az kaldı");
    // B-104: 09:00-10:50, 11:30-13:20 → 40 dk pencere
    const ok = roomAvailability(s, "r-b104", T("10:50"));
    expect(ok.status).toBe("AVAILABLE");
    expect(ok.windowEnd).toBe(T("11:30"));
    expect(ok.publicLabel).toBe("11:30'a kadar uygun");
    expect(roomAvailability(s, "r-b104", T("10:00")).status).toBe("NOT_NOW");
    expect(roomAvailability(s, "r-b104", T("18:30")).status).toBe("NOT_NOW");
  });

  it("classroomWindows en az 15 dakikalık boşlukları döner", () => {
    const w = classroomWindows(s, "r-b104", 0);
    expect(w).toEqual([
      { start: T("08:00"), end: T("09:00") },
      { start: T("10:50"), end: T("11:30") },
      { start: T("13:20"), end: T("14:00") },
      { start: T("15:00"), end: T("18:00") },
    ]);
    const b101 = classroomWindows(s, "r-b101", 0);
    expect(b101.find((x) => x.start === T("10:50"))).toBeUndefined();
  });

  it("needsCleaning: sınıf yalnızca temizlikten sonra ders bittiyse kirli", () => {
    const b104 = s.rooms.find((r) => r.id === "r-b104")!;
    expect(needsCleaning(s, b104, T("10:00"))).toBe(false);
    expect(needsCleaning(s, b104, T("10:50"))).toBe(true);
    const a205 = s.rooms.find((r) => r.id === "r-a205")!;
    expect(needsCleaning(s, a205, T("09:00"))).toBe(true);
  });
});

describe("kurallar", () => {
  it("5. validateAssignment DND odasını ROOM_NOT_AVAILABLE ile reddeder", () => {
    override("u-ayse", "DND", "08:00", "13:00");
    const r = validateAssignment(s, { roomId: "r-a205", staffId: "s-ali", taskType: "normal", instructions: "", reason: "" }, T("09:30"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("ROOM_NOT_AVAILABLE");
  });

  it("6. PRIVACY_LEAK yakalanır (ofis)", () => {
    s.simNow = T("09:30");
    const r = assign("r-a205", "s-ali", { reason: "Hoca derste, rahat temizle." });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("PRIVACY_LEAK");
    const r2 = assign("r-a205", "s-ali", { instructions: "Hoca TOPLANTIDA" });
    expect(r2.ok).toBe(false);
    expect(validateNotify(s, { userId: "s-ali", message: "Hoca izinde, odaya gir" }, s.simNow)).toMatchObject({ ok: false, code: "PRIVACY_LEAK" });
    expect(validateNotify(s, { userId: "s-ali", message: "A-205 10:50'ye kadar uygun." }, s.simNow).ok).toBe(true);
  });

  it("7. Aynı odaya ikinci görev DUPLICATE_TASK alır", () => {
    s.simNow = T("09:30");
    const first = assign("r-a205", "s-ali", { instructions: "Masaya dokunmayın" });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.message).toBe("A-205 → Ali atandı");
      expect(first.task?.windowEnd).toBe(T("10:50"));
    }
    expect(s.notifications.at(-1)?.text).toBe("Yeni görev: A-205 (10:50'ye kadar)");
    const second = assign("r-a205", "s-fatma");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("DUPLICATE_TASK");
  });

  it("WINDOW_TOO_SHORT 'light' önerir; STAFF_OVERLOADED; NOT_NEEDED", () => {
    s.simNow = T("10:35"); // A-205 penceresi 10:50 → 15 dk
    const r = assign("r-a205", "s-ali", { taskType: "normal" });
    expect(r).toMatchObject({ ok: false, code: "WINDOW_TOO_SHORT" });
    if (!r.ok) expect(r.message).toMatch(/'light' dene/);
    expect(assign("r-a205", "s-ali", { taskType: "light" }).ok).toBe(true);

    s.simNow = T("10:50");
    s.lectures.push({ id: "l-y", course: "Y", userId: "u-mehmet", roomId: "r-b101", weekday: 3, start: "12:30", end: "14:00" });
    expect(assign("r-b104", "s-ali").ok).toBe(true); // Ali: 2 açık görev
    const over = validateAssignment(s, { roomId: "r-a220", staffId: "s-ali", taskType: "light", instructions: "", reason: "" }, s.simNow);
    expect(over).toMatchObject({ ok: false, code: "STAFF_OVERLOADED" });

    s.rooms.find((r) => r.id === "r-a212")!.lastCleanedAt = T("08:00");
    expect(validateAssignment(s, { roomId: "r-a212", staffId: "s-fatma", taskType: "light", instructions: "", reason: "" }, s.simNow)).toMatchObject({
      ok: false,
      code: "NOT_NEEDED",
    });
  });

  it("suggest_slot günde bir kez", () => {
    expect(validateNotify(s, { userId: "u-hakan", message: "Yarın 12:00-13:00 uygun mu?", kind: "suggest_slot" }, s.simNow).ok).toBe(true);
    s.notifications.push({ id: "n-1", userId: "u-hakan", text: "x", ts: s.simNow, kind: "suggest_slot" });
    expect(validateNotify(s, { userId: "u-hakan", message: "Tekrar?", kind: "suggest_slot" }, s.simNow)).toMatchObject({ ok: false, code: "DUPLICATE_SUGGESTION" });
    expect(validateNotify(s, { userId: "u-hakan", message: "x".repeat(281) }, s.simNow)).toMatchObject({ ok: false, code: "MESSAGE_TOO_LONG" });
  });
});

describe("görev yaşam döngüsü", () => {
  it("UNKNOWN odaya 'Önce kapıyı çalın.' ve notlar talimata eklenir", () => {
    s.simNow = T("13:30");
    s.notes.push({ id: "note-1", userId: "u-mehmet", roomId: "r-a212", text: "Kâğıtlara dokunmayın", from: T("08:00"), until: T("18:00"), taskType: null, urgent: false });
    const r = assign("r-a212", "s-fatma", { instructions: "Çöpleri boşalt." });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.task!.instructions.startsWith("Önce kapıyı çalın.")).toBe(true);
      expect(r.task!.instructions).toContain("Kâğıtlara dokunmayın");
    }
  });

  it("transition: occupied → RoomFlag, oda NOT_NOW; done → lastCleanedAt", () => {
    s.simNow = T("09:30");
    const a = assign("r-a205", "s-ali");
    if (!a.ok) throw new Error(a.message);
    expect(transition(s, a.task!.id, "start", "s-fatma", s.simNow)).toMatchObject({ ok: false, code: "NOT_YOUR_TASK" });
    const occ = transition(s, a.task!.id, "occupied", "s-ali", s.simNow);
    expect(occ.ok).toBe(true);
    expect(occ.event).toMatchObject({ type: "task_occupied", text: "A-205: personel hocayı odada buldu" });
    expect(roomAvailability(s, "r-a205", T("10:00")).status).toBe("NOT_NOW");
    expect(transition(s, a.task!.id, "done", "s-ali", s.simNow).ok).toBe(false);

    s.simNow = T("10:50");
    const b = assign("r-b104", "s-ali");
    if (!b.ok) throw new Error(b.message);
    expect(transition(s, b.task!.id, "start", "s-ali", T("10:51")).ok).toBe(true);
    const room = s.rooms.find((r) => r.id === "r-b104")!;
    expect(cleanState(s, room, T("10:55"))).toBe("CLEANING");
    const done = transition(s, b.task!.id, "done", "s-ali", T("11:05"));
    expect(done.ok && done.event?.type).toBe("task_done");
    expect(room.lastCleanedAt).toBe(T("11:05"));
    expect(room.lastCleanedBy).toBe("s-ali");
    s.simNow = T("11:06");
    expect(cleanState(s, room, s.simNow)).toBe("CLEAN");
    expect(computeMetrics(s).cleanedToday).toBe(1);
  });

  it("revalidateOpenTasks DND gelince başlamamış görevi iptal eder", () => {
    s.simNow = T("09:30");
    const a = assign("r-a205");
    expect(a.ok).toBe(true);
    override("u-ayse", "DND", "09:40", "13:00");
    expect(revalidateOpenTasks(s, T("09:45"))).toHaveLength(1);
    expect(s.tasks[0].status).toBe("cancelled");
    expect(s.notifications.at(-1)?.text).toBe("A-205 görevi iptal: oda artık uygun değil");
  });

  it("syncPlannedTasks planlı görev açar, createTask dönüştürür, override silinince kalkar", () => {
    s.simNow = T("09:15");
    override("u-ayse", "DND", "09:10", "13:00");
    override("u-ayse", "CLEAN_OK", "15:00", "16:50");
    s.notes.push({ id: "note-2", userId: "u-ayse", roomId: "r-a205", text: "Kâğıtlara dokunmayın", from: T("09:15"), until: T("16:50"), taskType: null, urgent: false });
    expect(syncPlannedTasks(s, s.simNow)).toEqual(["A-205 15:00 için planlandı"]);
    expect(syncPlannedTasks(s, s.simNow)).toEqual([]); // idempotent
    const planned = s.tasks.find((k) => k.status === "planned")!;
    expect(planned.scheduledFor).toBe(T("15:00"));
    expect(planned.instructions).toContain("Kâğıtlara dokunmayın");
    // Planlı görev başka görevi engellemez; 15:00'te createTask onu dönüştürür
    s.simNow = T("15:00");
    const r = assign("r-a205", "s-fatma", { instructions: "Hafif temizlik." });
    expect(r.ok).toBe(true);
    expect(s.tasks.filter((k) => k.roomId === "r-a205")).toHaveLength(1);
    expect(r.ok && r.task!.status).toBe("assigned");
    expect(r.ok && r.task!.instructions).toContain("Kâğıtlara dokunmayın");
    expect(syncPlannedTasks(s, s.simNow)).toEqual([]);
    // İptal edilebilir
    expect(cancelTask(s, r.ok ? r.task!.id : "", "test").ok).toBe(true);

    // Override silinince planlı görev kalkar
    const s2 = fixture();
    s = s2;
    s.simNow = T("09:15");
    override("u-ayse", "CLEAN_OK", "15:00", "16:50");
    syncPlannedTasks(s, s.simNow);
    s.overrides = [];
    expect(syncPlannedTasks(s, s.simNow)).toEqual(["A-205 planlı temizlik kaldırıldı"]);
    expect(s.tasks).toHaveLength(0);
  });
});

describe("saat", () => {
  it("advanceTo sınır olaylarını, sabah planını ve simülasyon tamamlamayı üretir", () => {
    const r1 = advanceTo(s, T("09:05"));
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(r1.events.map((e) => e.type)).toContain("morning_plan");
    s.agent.lastRunAt = T("09:05");
    const a = assign("r-a205");
    expect(a.ok).toBe(true);
    const r2 = advanceTo(s, T("10:50"));
    if (!r2.ok) throw new Error(r2.error);
    const texts = r2.events.map((e) => e.text);
    expect(texts).toContain("B-104: ders bitti (10:50)");
    expect(r2.systemActions.some((x) => x.includes("A-205 tamamlandı (simülasyon"))).toBe(true);
    const task = s.tasks[0];
    expect(task.status).toBe("done");
    expect(task.simulated).toBe(true);
    expect(advanceTo(s, T("10:00")).ok).toBe(false);
    s.agent.lastRunAt = T("10:50");
    const r3 = advanceTo(s, T("10:52"));
    expect(r3.ok && r3.events.length).toBe(0); // sınır yok, son çalışmadan < 30 dk
    const r4 = advanceTo(s, T("11:25"));
    expect(r4.ok && r4.events.map((e) => e.text)).toEqual(["B-101: ders başladı (11:00)"]);
    s.lectures = s.lectures.filter((l) => l.roomId !== "r-b104" && l.roomId !== "r-b101");
    s.agent.lastRunAt = T("11:25");
    const r5 = advanceTo(s, T("11:58"));
    expect(r5.ok && r5.events.map((e) => e.type)).toEqual(["tick"]);
  });

  it("autoCompleteForJump ayar kapalıyken hiçbir şey yapmaz", () => {
    s.simNow = T("09:30");
    assign("r-a205");
    s.settings.autoCompleteOnJump = false;
    expect(autoCompleteForJump(s, T("09:30"), T("12:00"))).toEqual([]);
  });

  it("buildSnapshot şekli", () => {
    const snap = buildSnapshot(s);
    expect(snap.rooms).toHaveLength(6);
    expect(snap.team.map((x) => x.status)).toEqual(["idle", "idle"]);
    const a214 = snap.rooms.find((r) => r.code === "A-214")!;
    expect(a214.daysSinceClean).toBe(3);
    expect(snap.metrics.overdueOffices).toBe(1);
    expect(JSON.stringify(snap)).toBeTruthy();
  });
});

// ---------------------------------------------------------------- Tur 2 düzeltmeleri

describe("fix 1: assignedAt ve simülasyon tamamlama", () => {
  it("planlı görev atanınca assignedAt = t; doneAt hiçbir zaman base/t0'dan önce değil", () => {
    s.simNow = T("09:15");
    override("u-ayse", "DND", "09:10", "13:00");
    override("u-ayse", "CLEAN_OK", "15:00", "16:50");
    syncPlannedTasks(s, s.simNow);
    const planned = s.tasks.find((k) => k.status === "planned")!;
    expect(planned.assignedAt).toBeNull();
    expect(planned.createdAt).toBe(T("09:15"));
    s.simNow = T("15:00");
    const r = assign("r-a205", "s-fatma");
    expect(r.ok && r.task!.assignedAt).toBe(T("15:00"));
    const done = autoCompleteForJump(s, T("15:00"), T("16:00"));
    expect(done).toHaveLength(1);
    const k = s.tasks[0];
    expect(k.doneAt!).toBeGreaterThan(T("15:00"));
    expect(k.startedAt!).toBeGreaterThanOrEqual(T("15:00"));
    expect(k.doneAt).toBe(T("15:25"));
  });

  it("yeni görevde assignedAt = createdAt = t", () => {
    s.simNow = T("09:30");
    const r = assign("r-a205");
    expect(r.ok && r.task!.assignedAt).toBe(T("09:30"));
  });
});

describe("fix 2: planlı görev günü ve iptal", () => {
  it("yarınki planlı görev bugün tüketilmez", () => {
    s.simNow = T("09:30");
    s.overrides.push({ id: "o-y", userId: "u-ayse", status: "CLEAN_OK", from: at(1, "10:00"), until: at(1, "12:00"), source: "button", createdAt: s.simNow });
    expect(syncPlannedTasks(s, s.simNow)).toEqual(["A-205 yarın 10:00 için planlandı"]);
    const r = assign("r-a205");
    expect(r.ok).toBe(true);
    expect(s.tasks).toHaveLength(2);
    expect(s.tasks.find((k) => k.scheduledFor === at(1, "10:00"))!.status).toBe("planned");
  });

  it("bugün ama 30 dk'dan erken atama ayrı görev açar; 30 dk içinde dönüştürür", () => {
    s.simNow = T("09:30");
    override("u-ayse", "CLEAN_OK", "13:00", "14:00");
    syncPlannedTasks(s, s.simNow);
    const r = assign("r-a205");
    expect(r.ok && r.task!.scheduledFor).toBeNull();
    expect(s.tasks.filter((k) => k.status === "planned")).toHaveLength(1);
    // Oda temizlenince bugünkü planlı görev kalkar
    transition(s, r.ok ? r.task!.id : "", "done", "s-ali", T("09:50"));
    s.simNow = T("09:51");
    expect(syncPlannedTasks(s, s.simNow)[0]).toMatch(/zaten temizlendi/);
    expect(s.tasks.filter((k) => k.status === "planned")).toHaveLength(0);
  });

  it("ezilmiş CLEAN_OK planlı görev açmaz; iptal edilen planlı görev geri gelmez", () => {
    s.simNow = T("09:30");
    override("u-ayse", "CLEAN_OK", "15:00", "16:00", T("09:00"));
    override("u-ayse", "DND", "14:00", "17:00", T("09:20")); // daha yeni → ezer
    expect(syncPlannedTasks(s, s.simNow)).toEqual([]);
    s.overrides.pop();
    expect(syncPlannedTasks(s, s.simNow)).toEqual(["A-205 15:00 için planlandı"]);
    const p = s.tasks.find((k) => k.status === "planned")!;
    expect(cancelTask(s, p.id, "gerek yok").ok).toBe(true);
    expect(syncPlannedTasks(s, s.simNow)).toEqual([]);
    expect(s.tasks.filter((k) => k.status === "planned")).toHaveLength(0);
  });
});

describe("fix 3: Oynat (5 dk adımlar) başlanmamış görevi iptal etmez", () => {
  it("B-104 10:50'de atanır, 5'er dk ilerletilir → simülasyonla tamamlanır", () => {
    s.simNow = T("10:50");
    const r = assign("r-b104");
    expect(r.ok).toBe(true);
    const id = r.ok ? r.task!.id : "";
    for (let i = 0; i < 12; i++) {
      const a = advanceTo(s, s.simNow + 5);
      if (!a.ok) throw new Error(a.error);
      expect(a.systemActions.some((x) => x.includes("iptal"))).toBe(false);
    }
    const k = s.tasks.find((x) => x.id === id)!;
    expect(k.status).toBe("done");
    expect(k.simulated).toBe(true);
    expect(k.doneAt!).toBeLessThanOrEqual(T("11:30"));
  });

  it("otomatik tamamlama kapalıyken pencere yetmezse iptal edilir", () => {
    s.settings.autoCompleteOnJump = false;
    s.simNow = T("10:50");
    assign("r-b104");
    expect(revalidateOpenTasks(s, T("11:15"))[0]).toMatch(/pencere yetmiyor/);
  });
});

describe("fix 4/5: snapshot ve personel görünümü", () => {
  it("agentLogs yeniden eskiye ilk 30; rules/feedback/classroomWindows; kapsama yeniden kirlenmeyi saymaz", () => {
    for (let i = 0; i < 40; i++)
      s.agentLogs.unshift({ id: `log-${i}`, ts: i, trigger: "x", mode: "none", actions: [], rejected: [], systemActions: [], summary: "", durationMs: 0, error: null });
    const snap = buildSnapshot(s);
    expect(snap.agentLogs).toHaveLength(30);
    expect(snap.agentLogs[0].id).toBe("log-39");
    expect(snap.rules).toHaveLength(1);
    expect(snap.feedback).toEqual([]);
    const b104 = snap.classroomWindows.find((c) => c.code === "B-104")!;
    expect(b104.windows.at(-1)).toEqual({ start: T("15:00"), end: T("18:00") });
    expect(snap.metrics.feedbackNegative).toBe(0);

    // B-104 10:55'te temizlendi, 13:20'de ders bitti → yeniden kirli: kapsama saymaz
    const room = s.rooms.find((r) => r.id === "r-b104")!;
    room.lastCleanedAt = T("10:55");
    s.simNow = T("11:00");
    const before = computeMetrics(s);
    s.simNow = T("13:30");
    const after = computeMetrics(s);
    expect(after.cleanedToday).toBe(before.cleanedToday);
    expect(after.coveragePct).toBeLessThan(before.coveragePct);
  });

  it("view=staff: gerekçe, not, override, ders, kural, geri bildirim ve isimler yok", () => {
    s.simNow = T("09:30");
    override("u-hakan", "DND", "09:00", "13:00");
    s.notes.push({ id: "note-x", userId: "u-ayse", roomId: "r-a205", text: "Kâğıtlara dokunmayın", from: T("08:00"), until: T("18:00"), taskType: null, urgent: false });
    s.agentLogs.unshift({ id: "l1", ts: T("09:30"), trigger: "A-205 durumu güncellendi", mode: "llm", actions: [{ tool: "assign", input: {}, ok: true, result: "Derste" }], rejected: [], systemActions: ["A-205 → Ali atandı"], summary: "Dr. Ayşe derste", durationMs: 5, error: null });
    s.notifications.push({ id: "n-a", userId: "u-ayse", text: "Yarın uygun mu?", ts: s.simNow, kind: "suggest_slot" });
    const snap = buildStaffSnapshot(s);
    const json = JSON.stringify(snap);
    expect(json).not.toMatch(/Ayşe|Hakan|Mehmet|Derste|MAT101|Kâğıtlara|Ofis saati/);
    for (const r of snap.rooms) expect(r.availability.reason).toBe(r.availability.publicLabel);
    expect(snap.lectures).toEqual([]);
    expect(snap.overrides).toEqual([]);
    expect(snap.notes).toEqual([]);
    expect(snap.rules).toEqual([]);
    expect(snap.users.some((u) => u.role === "academic")).toBe(false); // kimlikler de ad içerdiği için akademisyenler hiç yok (S16b)
    expect(snap.users.find((u) => u.id === "s-ali")!.name).toBe("Ali");
    expect(snap.agentLogs[0]).toMatchObject({ trigger: "A-205 durumu güncellendi", actions: [], summary: "", systemActions: ["A-205 → Ali atandı"] });
    expect(snap.notifications.every((n) => n.userId.startsWith("s-"))).toBe(true);
    // Varsayılan görünüm değişmedi
    expect(buildSnapshot(s).rooms.find((r) => r.id === "r-a205")!.availability.reason).toBe("Derste (MAT101)");
  });
});

describe("fix 6: tetikleyicilerde akademisyen adı yok", () => {
  it("override ve kural olayları oda koduyla", () => {
    override("u-ayse", "DND", "09:10", "10:00");
    const texts = boundaryEvents(s, T("08:45"), T("12:30")).map((e) => e.text).join(" | ");
    expect(texts).toContain('A-205: "Rahatsız etmeyin" başladı (09:10)');
    expect(texts).toContain("A-214: ofis saati başladı (09:00)");
    expect(texts).not.toMatch(/Ayşe|Hakan/);
    const r = applyStatus(s, { userId: "u-ayse", source: "button", items: [{ status: "DND", from: T("09:00"), until: T("10:00") }] });
    expect(r.ok && r.event.text).toBe("A-205 durumu güncellendi");
  });
});

describe("fix 7: Odada bayrağı", () => {
  it("until = max(t+60, pencere sonu); bayraklı oda retry saatini gösterir", () => {
    s.simNow = T("09:00");
    const a = assign("r-a205"); // ders 10:50'ye kadar
    if (!a.ok) throw new Error(a.message);
    transition(s, a.task!.id, "occupied", "s-ali", T("09:05"));
    expect(s.flags.at(-1)!.until).toBe(T("10:50"));
    const av = roomAvailability(s, "r-a205", T("10:00"));
    expect(av.status).toBe("NOT_NOW");
    expect(av.windowEnd).toBe(T("10:50"));
    expect(av.publicLabel).toBe("10:50'den sonra yeniden denenir");
    // Bloke bayrağı t+30
    s.simNow = T("13:30");
    const b = assign("r-a212");
    if (!b.ok) throw new Error(b.message);
    transition(s, b.task!.id, "blocked", "s-ali", T("13:30"));
    expect(s.flags.at(-1)!.until).toBe(T("14:00"));
    expect(roomAvailability(s, "r-a212", T("13:40")).publicLabel).toBe("14:00'ten sonra yeniden denenir");
  });
});

describe("fix 8: temizlendi bildirimi", () => {
  it("done → diğer personele room_cleaned; sınıfsa yöneticiye de", () => {
    s.simNow = T("10:50");
    const a = assign("r-b104", "s-ali");
    if (!a.ok) throw new Error(a.message);
    transition(s, a.task!.id, "done", "s-ali", T("11:10"));
    const cleaned = s.notifications.filter((n) => n.kind === "room_cleaned");
    expect(cleaned.map((n) => n.userId).sort()).toEqual(["s-fatma", "u-admin"]);
    expect(cleaned[0].text).toBe("B-104 temizlendi · Ali 11:10");
    expect(cleaned[0].payload).toMatchObject({ roomId: "r-b104", roomCode: "B-104", staffId: "s-ali", at: T("11:10") });
  });

  it("temizlik sürerken DND gelince personel bir kez uyarılır", () => {
    s.simNow = T("09:30");
    const a = assign("r-a205", "s-ali");
    if (!a.ok) throw new Error(a.message);
    transition(s, a.task!.id, "start", "s-ali", T("09:31"));
    override("u-ayse", "DND", "09:35", "12:00");
    expect(revalidateOpenTasks(s, T("09:36"))).toHaveLength(1);
    expect(revalidateOpenTasks(s, T("09:40"))).toHaveLength(0);
    const info = s.notifications.filter((n) => n.kind === "info");
    expect(info).toHaveLength(1);
    expect(info[0].text).toBe("A-205: oda artık uygun değil, işinizi kısa sürede bitirin.");
    expect(s.tasks[0].status).toBe("in_progress");
  });
});

describe("fix 9: geri bildirim", () => {
  it("olumsuz → yönetici bildirimi, olay, oda yeniden kirli; olumlu → yalnızca kayıt", () => {
    s.simNow = T("09:30");
    const a = assign("r-a205", "s-ali");
    if (!a.ok) throw new Error(a.message);
    transition(s, a.task!.id, "done", "s-ali", T("09:50"));
    s.simNow = T("10:00");
    const room = s.rooms.find((r) => r.id === "r-a205")!;
    expect(needsCleaning(s, room, s.simNow)).toBe(false);

    const pos = recordFeedback(s, { userId: "u-ayse", positive: true });
    expect(pos.ok && pos.event).toBeUndefined();
    const neg = recordFeedback(s, { userId: "u-ayse", positive: false, comment: "Çöp alınmamış" });
    if (!neg.ok) throw new Error(neg.message);
    expect(neg.feedback).toMatchObject({ roomId: "r-a205", taskId: a.task!.id, positive: false, comment: "Çöp alınmamış" });
    expect(neg.event).toMatchObject({ type: "feedback", text: "A-205: olumsuz geri bildirim" });
    expect(s.notifications.at(-1)).toMatchObject({ userId: "u-admin", kind: "feedback", text: "A-205: hoca temizlikten memnun değil: Çöp alınmamış" });
    expect(needsCleaning(s, room, s.simNow)).toBe(true);
    expect(computeMetrics(s)).toMatchObject({ feedbackPositive: 1, feedbackNegative: 1 });
    expect(recordFeedback(s, { userId: "s-ali", positive: false })).toMatchObject({ ok: false, code: "NO_ROOM" });
  });
});

describe("fix 10/11: opt-in giriş, mesai dışı, sınıf pencereleri", () => {
  it("izin yoksa ders saatinde UNKNOWN", () => {
    s.users.find((u) => u.id === "u-ayse")!.entryWhenAway = false;
    const p = personalStatus(s, "u-ayse", T("09:30"));
    expect(p).toMatchObject({ status: "UNKNOWN", reason: "Derste; yokken girme izni yok" });
    expect(roomAvailability(s, "r-a205", T("09:30")).status).toBe("UNKNOWN");
  });

  it("ofis mesai dışında NOT_NOW; açık CLEAN_OK override varsa uygun", () => {
    expect(roomAvailability(s, "r-a212", T("18:30"))).toMatchObject({ status: "NOT_NOW", reason: "Mesai dışı" });
    expect(roomAvailability(s, "r-a212", T("07:30")).status).toBe("NOT_NOW");
    override("u-mehmet", "CLEAN_OK", "18:00", "19:00");
    expect(roomAvailability(s, "r-a212", T("18:30")).status).toBe("AVAILABLE");
  });

  it("sınıf pencereleri 18:00'e kırpılır, ters pencere yok; dünkü ders sabah kirli yapar", () => {
    s.lectures.push({ id: "l-late", course: "GEC", userId: "u-mehmet", roomId: "r-b101", weekday: 3, start: "17:50", end: "19:00" });
    const w = classroomWindows(s, "r-b101", 0);
    expect(w.every((x) => x.end > x.start && x.end <= T("18:00"))).toBe(true);
    expect(w.at(-1)).toEqual({ start: T("12:00"), end: T("17:50") });
    s.lectures.push({ id: "l-late2", course: "GEC2", userId: "u-mehmet", roomId: "r-b104", weekday: 3, start: "17:30", end: "19:00" });
    expect(roomAvailability(s, "r-b104", T("17:20")).status).toBe("NOT_NOW"); // 10 dk kaldı
    // Dün (Salı) 17:00-18:30 ders, son temizlik dün 17:30 → bugün sabah kirli
    s.lectures.push({ id: "l-tue", course: "SAL", userId: "u-mehmet", roomId: "r-b101", weekday: 2, start: "17:00", end: "18:30" });
    const b101 = s.rooms.find((r) => r.id === "r-b101")!;
    expect(needsCleaning(s, b101, T("08:30"))).toBe(true);
  });
});

describe("fix 12: kurallar", () => {
  it("privacyLeak: Türkçe büyük harf, ekler, ASCII, ders kodu, isim", () => {
    expect(privacyLeak("HOCA TOPLANTIDA")).toBeTruthy();
    expect(privacyLeak("Hoca toplantida")).toBeTruthy();
    expect(privacyLeak("İZİNDE")).toBeTruthy();
    expect(privacyLeak("dersin bitmesini bekleyin")).toBeTruthy();
    expect(privacyLeak("Hoca ders veriyor")).toBeTruthy();
    expect(privacyLeak("lab’da")).toBeTruthy();
    expect(privacyLeak("MAT101 sürüyor")).toBe("MAT101");
    expect(privacyLeak("A-205 10:50'ye kadar uygun. Sınav kâğıtlarına dokunmayın.")).toBeNull();
    expect(privacyLeak("Derslik B-104 boş")).toBeNull();
    expect(privacyLeakFor(s, "Ayşe Hoca'nın odası")).toBe("ayse");
    expect(privacyLeakFor(s, "ÖZDEMİRCİ yok")).toBe("ozdemirci");
    expect(privacyLeakFor(s, "Bir kez silin, iki kez kurulayın")).toBeNull();
  });

  it("geçersiz tip (prototip anahtarı) reddedilir", () => {
    s.simNow = T("09:30");
    const r = validateAssignment(s, { roomId: "r-a205", staffId: "s-ali", taskType: "toString" as never, instructions: "", reason: "" }, s.simNow);
    expect(r).toMatchObject({ ok: false, code: "INVALID_TYPE" });
  });

  it("validateNotify: akademisyene yalnızca gecikmiş ofis sakinine; personel mesajında isim yok", () => {
    expect(isOverdueOccupant(s, "u-hakan", s.simNow)).toBe(true);
    expect(isOverdueOccupant(s, "u-ayse", s.simNow)).toBe(false);
    expect(validateNotify(s, { userId: "u-ayse", message: "Yarın uygun mu?", kind: "suggest_slot" }, s.simNow)).toMatchObject({ ok: false, code: "NOTIFY_NOT_ALLOWED" });
    expect(validateNotify(s, { userId: "u-ayse", message: "Merhaba" }, s.simNow)).toMatchObject({ ok: false, code: "NOTIFY_NOT_ALLOWED" });
    expect(validateNotify(s, { userId: "s-ali", message: "Yarın uygun mu?", kind: "suggest_slot" }, s.simNow)).toMatchObject({ ok: false, code: "NOTIFY_NOT_ALLOWED" });
    expect(validateNotify(s, { userId: "s-ali", message: "A-205'e Mehmet Bey için gir" }, s.simNow)).toMatchObject({ ok: false, code: "PRIVACY_LEAK" });
    expect(validateNotify(s, { userId: "u-admin", message: "Bilgi" }, s.simNow).ok).toBe(true);
  });

  it("validateDefer: temizlenen oda ertelenemez; deferRoom açık görevi iptal eder", () => {
    s.simNow = T("09:30");
    const a = assign("r-a205", "s-ali");
    if (!a.ok) throw new Error(a.message);
    const d = deferRoom(s, "r-a205", T("11:00"), "test", "agent");
    expect(d.ok).toBe(true);
    expect(s.tasks[0].status).toBe("cancelled");
    s.simNow = T("10:50");
    const b = assign("r-b104", "s-ali");
    if (!b.ok) throw new Error(b.message);
    transition(s, b.task!.id, "start", "s-ali", s.simNow);
    expect(validateDefer(s, { roomId: "r-b104", until: T("11:20") }, s.simNow)).toMatchObject({ ok: false, code: "TASK_IN_PROGRESS" });
    expect(validateDefer(s, { roomId: "nope", until: T("11:20") }, s.simNow)).toMatchObject({ ok: false, code: "UNKNOWN_ROOM" });
  });

  it("validateCancel: ajan yalnızca kendi başlamamış görevini iptal eder", () => {
    s.simNow = T("10:50");
    const m = assign("r-b104", "s-ali"); // manual
    const g = createTask(s, { roomId: "r-a205", staffId: "s-fatma", taskType: "light", priority: 50, instructions: "", reason: "x" }, "agent");
    if (!m.ok || !g.ok) throw new Error("atama");
    expect(validateCancel(s, m.task!.id, "agent")).toMatchObject({ ok: false, code: "NOT_ALLOWED" });
    expect(validateCancel(s, g.task!.id, "agent").ok).toBe(true);
    transition(s, g.task!.id, "start", "s-fatma", s.simNow);
    expect(validateCancel(s, g.task!.id, "agent")).toMatchObject({ ok: false, code: "INVALID_STATE" });
    expect(validateCancel(s, "yok", "agent")).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(validateCancel(s, m.task!.id, "admin").ok).toBe(true);
  });
});

describe("fix 13: hoca notu talimata bir kez ve gizlilik denetimiyle eklenir", () => {
  it("sızdıran not genel uyarıya dönüşür; tekrar eklenmez; boş not eklenmez", () => {
    expect(mergeNotes(s, "Çöpleri boşalt.", ["Toplantıdayım, masaya dokunmayın"])).toEqual({ text: `Çöpleri boşalt. ${SANITIZED_NOTE}`, sanitized: 1 });
    expect(mergeNotes(s, `Çöp. ${SANITIZED_NOTE}`, ["Derse gidiyorum"]).text).toBe(`Çöp. ${SANITIZED_NOTE}`);
    expect(mergeNotes(s, "Hocanın notu: Kâğıtlara dokunmayın", ["Kâğıtlara dokunmayın", ""]).text).toBe("Hocanın notu: Kâğıtlara dokunmayın");
    s.simNow = T("09:30");
    s.notes.push({ id: "n1", userId: "u-ayse", roomId: "r-a205", text: "Ayşe'nin kitaplarına dokunmayın", from: T("08:00"), until: T("18:00"), taskType: null, urgent: false });
    const r = assign("r-a205");
    expect(r.ok && r.task!.instructions).toBe(SANITIZED_NOTE);
    expect(r.ok && r.message).toMatch(/hassas not/);
  });
});

describe("fix 14: durum güncellemesi", () => {
  it("metinsiz not: acil ya da tip varsa geçerli; yoksa reddedilir", () => {
    expect(applyStatus(s, { userId: "u-ayse", source: "button", items: [], note: { text: "", taskType: "normal", urgent: false } })).toMatchObject({ ok: false });
    expect(applyStatus(s, { userId: "u-ayse", source: "button", items: [], note: { text: "  ", taskType: null } })).toMatchObject({ ok: false });
    expect(applyStatus(s, { userId: "u-ayse", source: "button", items: [], note: { text: "", taskType: "deep", urgent: false } }).ok).toBe(true);
    expect(applyStatus(s, { userId: "u-ayse", source: "button", items: [], note: { text: "", taskType: null, urgent: true } }).ok).toBe(true);
    s.simNow = T("09:30");
    const av = roomAvailability(s, "r-a205", s.simNow);
    expect(av).toMatchObject({ urgent: true, taskTypeHint: "deep", notes: [] });
  });

  it("en fazla 7 gün; ofisi olmayan kullanıcı not bırakamaz; clear", () => {
    const r = applyStatus(s, { userId: "u-ayse", source: "button", items: [{ status: "DND", from: T("09:00"), until: T("09:00") + 30 * DAY }] });
    expect(r.ok).toBe(true);
    expect(s.overrides[0].until).toBe(T("09:00") + 7 * DAY);
    expect(applyStatus(s, { userId: "s-ali", source: "button", items: [], note: { text: "x" } })).toMatchObject({ ok: false });
    expect(applyStatus(s, { userId: "nope", clear: true })).toMatchObject({ ok: false });
    const c = applyStatus(s, { userId: "u-ayse", clear: true });
    expect(c.ok && c.event.text).toBe("A-205 durumu sıfırlandı");
    expect(s.overrides).toHaveLength(0);
  });
});
