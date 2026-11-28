import { beforeEach, describe, expect, it, vi } from "vitest";

// seed.json'a bağımlı olmamak için seed modülü sahte; testler kendi fixture'ını kurar.
vi.mock("../seed", () => ({
  SeedSchema: {},
  createInitialState: () => {
    throw new Error("testte kullanılmaz");
  },
}));

import type { AppState, StatusOverride } from "../types";
import { at } from "../time";
import { classroomWindows, cleanState, needsCleaning, personalStatus, roomAvailability } from "../availability";
import { validateAssignment, validateNotify } from "../rules";
import { autoCompleteForJump, cancelTask, createTask, revalidateOpenTasks, syncPlannedTasks, transition } from "../tasks";
import { advanceTo } from "../clock";
import { buildSnapshot, computeMetrics } from "../snapshot";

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
      { id: "u-ayse", name: "Dr. Ayşe", role: "academic", roomIds: ["r-a205"] },
      { id: "u-mehmet", name: "Dr. Mehmet", role: "academic", roomIds: ["r-a212"] },
      { id: "u-hakan", name: "Dr. Hakan", role: "academic", roomIds: ["r-a214"] },
      { id: "u-ra1", name: "Arş. Gör. Bir", role: "academic", roomIds: ["r-a220"] },
      { id: "u-ra2", name: "Arş. Gör. İki", role: "academic", roomIds: ["r-a220"] },
      { id: "s-ali", name: "Ali", role: "staff", roomIds: [], floor: 1 },
      { id: "s-fatma", name: "Fatma", role: "staff", roomIds: [], floor: 2 },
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
    settings: { llmEnabled: false, agentMode: "tools", autoCompleteOnJump: true },
    agent: { running: false, pending: [], timer: null, lastRunAt: null },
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
