// Akademisyen + uygunluk senaryoları: "hocalar ne yapar, sistem odanın temizlenebilirliğine nasıl karar verir".
// GERÇEK seed (data/seed.json) ile çalışır: her test resetState() ile temiz başlar.
// Sistem, API route'larının kendisi üzerinden sürülür (app/api/{status,clock,feedback,tasks/[id]}/route.ts).
// "@/lib/..." takma adları gerçek modüllere yönlendirilir; yalnızca emit() (ajan zamanlayıcısı) yakalanır,
// ajan gerekirse runCoordinator() ile LLM'siz (greedy) ve beklenerek çalıştırılır. LLM ÇAĞRILMAZ.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, AgentLog, ManualStatus, RoomAvailability, Task, TaskType } from "../types";

const mocks = vi.hoisted(() => ({ emitted: [] as import("../types").AgentEvent[] }));
vi.mock("@/lib/events", () => ({
  emit: (e: AgentEvent) => {
    mocks.emitted.push(e);
  },
}));
vi.mock("@/lib/store", async () => await import("../store"));
vi.mock("@/lib/tasks", async () => await import("../tasks"));
vi.mock("@/lib/clock", async () => await import("../clock"));
vi.mock("@/lib/time", async () => await import("../time"));

import { POST as statusPOST } from "../../app/api/status/route";
import { POST as clockPOST } from "../../app/api/clock/route";
import { POST as feedbackPOST } from "../../app/api/feedback/route";
import { POST as taskPOST } from "../../app/api/tasks/[id]/route";

import { at, DAY, dayIndex, weekdayOf } from "../time";
import { getState, resetState } from "../store";
import { classroomWindows, cleanState, needsCleaning, roomAvailability } from "../availability";
import { privacyLeakFor, validateAssignment } from "../rules";
import { createTask, SANITIZED_NOTE } from "../tasks";
import { advanceTo } from "../clock";
import { buildSnapshot, buildStaffSnapshot, computeMetrics } from "../snapshot";
import { buildParseNote, validateParse, type ParseResult } from "../parse";
import { buildPerception } from "../scoring";
import { runCoordinator } from "../agent";

// ---------------------------------------------------------------- yardımcılar

const S = () => getState();
const T = (hhmm: string, day = 0) => at(day, hhmm);
const KNOCK = "Önce kapıyı çalın.";

function rid(code: string): string {
  const r = S().rooms.find((x) => x.code === code);
  if (!r) throw new Error(`oda yok: ${code}`);
  return r.id;
}
const room = (code: string) => S().rooms.find((x) => x.id === rid(code))!;
const av = (code: string, t: number = S().simNow): RoomAvailability => roomAvailability(S(), rid(code), t);
const tasksOf = (code: string) => S().tasks.filter((k) => k.roomId === rid(code));
const openTaskOf = (code: string) => tasksOf(code).find((k) => k.status === "assigned" || k.status === "in_progress");

type Res = { status: number; json: any };
async function call(fn: (req: Request, ctx?: any) => Promise<Response>, body: unknown, params?: Record<string, string>): Promise<Res> {
  const req = new Request("http://test.local/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = params ? await (fn as any)(req, { params: Promise.resolve(params) }) : await fn(req);
  return { status: res.status, json: await res.json() };
}

/** POST /api/status */
const postStatus = (body: unknown) => call(statusPOST, body);
/** Buton: "<status> şimdi → +dk" (from = simNow). */
async function press(userId: string, status: ManualStatus, minutes: number | "eod", from = S().simNow) {
  const until = minutes === "eod" ? at(dayIndex(from), "18:00") : from + minutes;
  const r = await postStatus({ userId, source: "button", items: [{ status, from, until }] });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json;
}
/** POST /api/clock {action:"set"} */
async function setClock(hhmm: string) {
  const r = await call(clockPOST, { action: "set", time: hhmm });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json as { ok: true; simNow: number; events: AgentEvent[]; systemActions: string[] };
}
/** Çok günlü atlama: route en fazla 1440 dk ilerletebilir; doğrudan advanceTo (route'un çağırdığı fonksiyon). */
function jumpTo(t: number) {
  const r = advanceTo(S(), t);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  if (r.ok) mocks.emitted.push(...r.events);
  return r;
}
/** POST /api/tasks/[id] */
async function act(task: Task | string, action: "start" | "done" | "occupied" | "blocked", staffId?: string) {
  const id = typeof task === "string" ? task : task.id;
  const sid = staffId ?? (typeof task === "string" ? "" : task.staffId!);
  return call(taskPOST, { action, staffId: sid }, { id });
}
/** POST /api/feedback */
const postFeedback = (body: unknown) => call(feedbackPOST, body);

/** emit() ile biriken olaylarla ajanı (greedy) çalıştırır: events.ts flush() ile aynı. */
async function runAgent(): Promise<AgentLog | null> {
  const evs = mocks.emitted.splice(0);
  const events: AgentEvent[] = evs.length ? evs : [{ type: "manual", at: S().simNow, text: "Elle tetikleme" }];
  return runCoordinator(events);
}

/** Ajanın yapacağı atamanın aynısı (createTask), deterministik testler için. */
function assign(code: string, staffId: string, taskType: TaskType = "normal", createdBy: Task["createdBy"] = "fallback") {
  const r = createTask(
    S(),
    { roomId: rid(code), staffId, taskType, priority: 50, instructions: "Standart ofis temizliği.", reason: "Oda şu an uygun." },
    createdBy,
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r as { task: Task }).task;
}

const PR = (intervals: ParseResult["intervals"], extra: Partial<ParseResult> = {}): ParseResult => ({
  intervals,
  staff_note: null,
  task_type: "normal",
  urgent: false,
  summary_tr: "Şunu anladım: test.",
  needs_clarification: null,
  ...extra,
});
const iv = (date: string, start: string, end: string, status: ManualStatus = "DND") => ({ date, start, end, status });

beforeAll(() => {
  delete process.env.ANTHROPIC_API_KEY; // LLM asla çağrılmasın
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

beforeEach(() => {
  const s = resetState();
  s.settings.llmEnabled = false;
  mocks.emitted.length = 0;
});

// ================================================================= 1
describe("S1: Rahatsız Etmeyin 1 saat", () => {
  it("S1a: DND 1 saat → oda NOT_NOW; 1 saat sonra kendiliğinden kalkar ve önceki duruma (UNKNOWN) döner", async () => {
    expect(S().simNow).toBe(T("08:45"));
    const before = av("A-207");
    expect(before.status).toBe("UNKNOWN");

    await press("u-cem", "DND", 60);
    const a = av("A-207");
    expect(a.status).toBe("NOT_NOW");
    expect(a.publicLabel).toBe("Şu an uygun değil");
    expect(a.reason).toMatch(/Rahatsız etmeyin/);

    await setClock("09:44");
    expect(av("A-207").status).toBe("NOT_NOW");

    const r = await setClock("09:45");
    expect(av("A-207").status).toBe("UNKNOWN");
    expect(r.events.some((e) => e.text.includes('A-207: "Rahatsız etmeyin" bitti (09:45)'))).toBe(true);
    // validateAssignment DND süresince reddeder, sonra kabul eder
    expect(validateAssignment(S(), { roomId: rid("A-207"), staffId: "s-fatma", taskType: "normal", instructions: "x", reason: "y" }, T("09:30")))
      .toMatchObject({ ok: false, code: "ROOM_NOT_AVAILABLE" });
  });

  it("S1b: derse girecek hoca (izinli) DND 1 saat → ders saatinde de NOT_NOW (manuel > ders), bitince ders penceresi açılır", async () => {
    await press("u-kemal", "DND", 60); // 08:45-09:45
    await setClock("09:30");
    expect(av("A-101").status).toBe("NOT_NOW");
    await setClock("09:45");
    const a = av("A-101");
    expect(a.status).toBe("AVAILABLE");
    expect(a.windowEnd).toBe(T("10:50"));
    expect(a.reason).toContain("Derste (MAT101)");
  });
});

// ================================================================= 2
describe("S2: Hoca fikrini değiştirir", () => {
  it("S2a: DND (gün sonu) → sonra 'Temizlenebilir 1 saat' en son geçerli → süre bitince DND geri gelir → 'Durumu temizle' ders programına döner", async () => {
    await press("u-kemal", "DND", "eod");
    expect(av("A-101").status).toBe("NOT_NOW");

    await setClock("09:10");
    await press("u-kemal", "CLEAN_OK", 60); // 09:10-10:10
    const a = av("A-101");
    expect(a.status).toBe("AVAILABLE");
    expect(a.windowEnd).toBe(T("10:10"));
    // DND tamamen kapsanmadığı için silinmez; ikisi de durur, yenisi kazanır
    expect(S().overrides.filter((o) => o.userId === "u-kemal").map((o) => o.status).sort()).toEqual(["CLEAN_OK", "DND"]);

    await setClock("10:10");
    expect(av("A-101").status).toBe("NOT_NOW");

    await setClock("10:15");
    const r = await postStatus({ userId: "u-kemal", clear: true });
    expect(r.status).toBe(200);
    expect(S().overrides.filter((o) => o.userId === "u-kemal" && o.until > S().simNow)).toHaveLength(0);
    const b = av("A-101");
    expect(b.status).toBe("AVAILABLE");
    expect(b.windowEnd).toBe(T("10:50"));
    expect(b.reason).toContain("Derste (MAT101)");
  });

  it("S2b: gün boyu Temizlenebilir → sonra DND 09:00-10:00 (daha yeni): pencere 09:00'da kesilir, DND bitince Temizlenebilir sürer", async () => {
    await press("u-cem", "CLEAN_OK", "eod");
    expect(av("A-207")).toMatchObject({ status: "AVAILABLE", windowEnd: T("18:00") });
    await setClock("08:50");
    const r = await postStatus({ userId: "u-cem", source: "button", items: [{ status: "DND", from: T("09:00"), until: T("10:00") }] });
    expect(r.status).toBe(200);
    expect(av("A-207")).toMatchObject({ status: "AVAILABLE", windowEnd: T("09:00") });
    await setClock("09:30");
    expect(av("A-207").status).toBe("NOT_NOW");
    await setClock("10:00");
    expect(av("A-207")).toMatchObject({ status: "AVAILABLE", windowEnd: T("18:00") });
  });

  it("S2c: 'Durumu temizle' hocanın notlarını da siler", async () => {
    const r = await postStatus({ userId: "u-cem", items: [], note: { text: "Sadece çöpleri alın.", taskType: "light", urgent: false } });
    expect(r.status).toBe(200);
    expect(av("A-207").notes).toEqual(["Sadece çöpleri alın."]);
    await postStatus({ userId: "u-cem", clear: true });
    expect(av("A-207").notes).toEqual([]);
    expect(av("A-207").taskTypeHint).toBeNull();
  });
});

// ================================================================= 3
describe("S3: Bugün Gerek Yok", () => {
  it("S3a: SKIP → oda SKIP/SKIPPED, görev atanmaz, kapsama paydasından düşer; ertesi gün normale döner", async () => {
    const need0 = computeMetrics(S()).needToday;
    await press("u-cem", "SKIP", "eod");
    const a = av("A-207");
    expect(a.status).toBe("SKIP");
    expect(a.publicLabel).toBe("Bugün gerek yok");
    expect(cleanState(S(), room("A-207"), S().simNow)).toBe("SKIPPED");
    expect(computeMetrics(S()).needToday).toBe(need0 - 1);

    await setClock("09:10");
    await runAgent();
    expect(tasksOf("A-207")).toHaveLength(0);
    expect(validateAssignment(S(), { roomId: rid("A-207"), staffId: "s-fatma", taskType: "light", instructions: "x", reason: "y" }, S().simNow))
      .toMatchObject({ ok: false, code: "ROOM_NOT_AVAILABLE" });

    jumpTo(T("08:30", 1));
    expect(av("A-207").status).not.toBe("SKIP");
    expect(cleanState(S(), room("A-207"), S().simNow)).toBe("DIRTY");
  });

  it("S3b: atanmış (başlamamış) görev varken SKIP → görev iptal edilir, personele bildirim gider", async () => {
    await setClock("09:10");
    const k = assign("A-101", "s-ali");
    await press("u-kemal", "SKIP", "eod");
    expect(k.status).toBe("cancelled");
    expect(S().notifications.some((n) => n.userId === "s-ali" && n.text.includes("A-101 görevi iptal"))).toBe(true);
  });
});

// ================================================================= 4
describe("S4: Ortak oda kuralı (A-110 / A-120 / A-220)", () => {
  it("S4a: A-220'de biri DND (seed) → oda NOT_NOW, gerekçe 'Ortak oda'", () => {
    const a = av("A-220");
    expect(a.status).toBe("NOT_NOW");
    expect(a.reason).toMatch(/^Ortak oda:/);
  });

  it("S4b: A-110: biri SKIP + diğeri UNKNOWN → UNKNOWN; ikisi de SKIP → SKIP; biri SKIP diğeri DND → NOT_NOW", async () => {
    expect(av("A-110").status).toBe("UNKNOWN");
    await press("u-ra1", "SKIP", "eod");
    expect(av("A-110").status).toBe("UNKNOWN");
    await press("u-ra2", "DND", 60);
    expect(av("A-110").status).toBe("NOT_NOW");
    await press("u-ra2", "SKIP", "eod");
    expect(av("A-110").status).toBe("SKIP");
  });

  it("S4c: A-120: iki sakin de derste ve izinli → AVAILABLE, pencere en erken bitiş", async () => {
    await setClock("09:30");
    expect(av("A-120")).toMatchObject({ status: "AVAILABLE", windowEnd: T("12:00") });
    await press("u-ra3", "CLEAN_OK", 90); // 09:30-11:00
    expect(av("A-120")).toMatchObject({ status: "AVAILABLE", windowEnd: T("11:00") });
  });

  it("S4d: A-220 11:30: iki sakin derste, üçüncüsü DND → NOT_NOW; DND'li sakin Temizlenebilir derse → AVAILABLE, pencere = min(12:30, 12:50)", async () => {
    await setClock("11:30");
    expect(av("A-220").status).toBe("NOT_NOW");
    await press("u-ra5", "CLEAN_OK", 60); // 11:30-12:30 (seed DND'den daha yeni)
    expect(av("A-220")).toMatchObject({ status: "AVAILABLE", windowEnd: T("12:30") });
    await setClock("12:30");
    expect(av("A-220").status).toBe("NOT_NOW"); // seed DND (18:00'e kadar) geri gelir
  });

  it("S4e: ortak odada tek sakinin 'Durumu temizle'si diğerlerinin durumunu silmez", async () => {
    await press("u-ra1", "DND", "eod");
    await press("u-ra2", "DND", "eod");
    await postStatus({ userId: "u-ra1", clear: true });
    expect(av("A-110").status).toBe("NOT_NOW");
  });
});

// ================================================================= 5
describe("S5: Opt-in (entryWhenAway)", () => {
  it("S5a: entryWhenAway=false hoca derste → UNKNOWN ('girme izni yok'); true → AVAILABLE", async () => {
    await setClock("13:45"); // u-orhan (false) BIL301 13:30-15:20
    const a = av("A-201");
    expect(a.status).toBe("UNKNOWN");
    expect(a.reason).toContain("girme izni yok");
    expect(a.publicLabel).toBe("Durum bilinmiyor: önce kapıyı çalın");

    resetState().settings.llmEnabled = false;
    await setClock("09:30"); // u-kemal (true) MAT101
    expect(av("A-101")).toMatchObject({ status: "AVAILABLE", windowEnd: T("10:50") });
  });

  it("S5b: entryWhenAway tanımsız → izin yok sayılır (UNKNOWN)", async () => {
    // u-murat'ta entryWhenAway yok; test verisi olarak bir ders eklenir
    S().lectures.push({ id: "l-test", course: "TST100", userId: "u-murat", roomId: "r-b201", weekday: 3, start: "13:00", end: "14:00" });
    await setClock("13:30");
    expect(av("A-105").status).toBe("UNKNOWN");
  });

  it("S5c: izinsiz odaya (UNKNOWN) atanan görevin talimatı 'Önce kapıyı çalın.' ile başlar", async () => {
    await setClock("13:45");
    const k = assign("A-201", "s-fatma");
    expect(k.instructions.startsWith(KNOCK)).toBe(true);
  });

  it("S5d: ortak odada sakinlerden birinin izni yoksa (diğeri izinli, ikisi derste) → UNKNOWN", async () => {
    S().users.find((u) => u.id === "u-ra4")!.entryWhenAway = false;
    await setClock("09:30");
    expect(av("A-120").status).toBe("UNKNOWN");
  });
});

// ================================================================= 6
describe("S6: Haftalık kural (u-hakan A-214 Çar 09-12, u-zehra A-106 Çar 09-11)", () => {
  it("S6a: kural süresince NOT_NOW, kural bitince UNKNOWN; kural başlangıcı UNKNOWN penceresini keser", async () => {
    expect(av("A-214")).toMatchObject({ status: "UNKNOWN", windowEnd: T("09:00") });
    const r = await setClock("09:00");
    expect(r.events.some((e) => e.text === "A-214: ofis saati başladı (09:00)")).toBe(true);
    expect(av("A-214").status).toBe("NOT_NOW");
    expect(av("A-214").reason).toBe("Ofis saati (09:00-12:00)");
    await setClock("11:59");
    expect(av("A-214").status).toBe("NOT_NOW");
    expect(validateAssignment(S(), { roomId: rid("A-214"), staffId: "s-fatma", taskType: "light", instructions: "x", reason: "y" }, S().simNow))
      .toMatchObject({ ok: false, code: "ROOM_NOT_AVAILABLE" });
    await setClock("12:00");
    expect(av("A-214").status).toBe("UNKNOWN");
  });

  it("S6b: A-106: 09-11 NOT_NOW, 11:00'de UNKNOWN; 14:30'da derste ama izinsiz → UNKNOWN", async () => {
    await setClock("09:00");
    expect(av("A-106").status).toBe("NOT_NOW");
    await setClock("11:00");
    expect(av("A-106").status).toBe("UNKNOWN");
    await setClock("14:30");
    expect(av("A-106").status).toBe("UNKNOWN");
  });

  it("S6c: kural, ders kaynaklı AVAILABLE penceresini kural başında keser ve kısa pencereye uzun görev sığmaz", async () => {
    S().lectures.push({ id: "l-test", course: "TST100", userId: "u-hakan", roomId: "r-b201", weekday: 3, start: "08:00", end: "10:00" });
    expect(av("A-214")).toMatchObject({ status: "AVAILABLE", windowEnd: T("09:00") });
    const v = validateAssignment(S(), { roomId: rid("A-214"), staffId: "s-fatma", taskType: "normal", instructions: "x", reason: "y" }, S().simNow);
    expect(v).toMatchObject({ ok: false, code: "WINDOW_TOO_SHORT" });
    await setClock("09:00");
    expect(av("A-214").status).toBe("NOT_NOW"); // kural derse üstün
  });

  it("S6d: [tutarlılık] kuralı kapsayan açık 'Temizlenebilir' (manuel > kural) varken pencere kural başında kesilmemeli", async () => {
    // Hoca normalde 09-12 ofis saatinde; bugün 08:45-10:00 'Temizlenebilir' dedi. 09:30'da oda AVAILABLE (manuel kazanır),
    // dolayısıyla 08:45'teki pencere de 10:00 olmalı; 09:00'da kesmek personeli gereksiz yere kısa göreve zorlar.
    await press("u-hakan", "CLEAN_OK", 75); // 08:45-10:00
    expect(av("A-214", T("09:30")).status).toBe("AVAILABLE");
    expect(av("A-214").windowEnd).toBe(T("10:00"));
  });
});

// ================================================================= 7
describe("S7: Ders iptali / beklenmedik: hoca 'derste' görünüyor ama odada", () => {
  it("S7a: 'Odada' → bayrak pencere sonuna kadar (NOT_NOW), ajan atamaz; bayrak bitince yeniden aday; aynı gün ikinci 'Odada'", async () => {
    await setClock("10:30"); // u-mehmet IST202 10:30-12:20, izinli
    expect(av("A-212")).toMatchObject({ status: "AVAILABLE", windowEnd: T("12:20") });
    const k1 = assign("A-212", "s-fatma");
    await setClock("10:40");
    const r1 = await act(k1, "occupied");
    expect(r1.status).toBe(200);
    expect(k1.status).toBe("occupied");
    const a = av("A-212");
    expect(a.status).toBe("NOT_NOW");
    expect(a.windowEnd).toBe(T("12:20")); // max(10:40+60, pencere sonu 12:20)
    expect(a.publicLabel).toBe("12:20'den sonra yeniden denenir");

    await setClock("10:45");
    await runAgent();
    expect(openTaskOf("A-212")).toBeUndefined();
    expect(buildPerception(S()).candidates.some((c) => c.roomId === rid("A-212"))).toBe(false);

    const r = await setClock("12:20");
    expect(r.events.some((e) => e.text === "A-212: oda yeniden denenebilir (12:20)")).toBe(true);
    expect(av("A-212").status).toBe("UNKNOWN");
    expect(buildPerception(S()).candidates.some((c) => c.roomId === rid("A-212"))).toBe(true);

    // Aynı gün ikinci "Odada"
    const k2 = assign("A-212", "s-fatma");
    expect(k2.id).not.toBe(k1.id);
    expect(k2.instructions.startsWith(KNOCK)).toBe(true);
    await setClock("12:25");
    expect((await act(k2, "occupied")).status).toBe(200);
    expect(av("A-212")).toMatchObject({ status: "NOT_NOW", windowEnd: T("13:25") });
    expect(computeMetrics(S()).occupiedToday).toBe(2);
    await setClock("13:25");
    expect(av("A-212").status).toBe("UNKNOWN");
  });

  it("S7b: occupied sonrası aynı göreve tekrar işlem 409 döner", async () => {
    await setClock("10:30");
    const k = assign("A-212", "s-fatma");
    await act(k, "occupied");
    const again = await act(k, "done");
    expect(again.status).toBe(409);
  });
});

// ================================================================= 8
describe("S8: Temizlik sürerken hoca DND basar", () => {
  it("S8a: in_progress görev iptal edilmez, personele bir kez 'info' bildirimi gider, yeni atama yapılmaz", async () => {
    await setClock("09:10");
    const k = assign("A-101", "s-ali");
    expect((await act(k, "start")).status).toBe(200);
    await setClock("09:15");
    const res = await press("u-kemal", "DND", "eod");
    expect(k.status).toBe("in_progress");
    const infos = S().notifications.filter((n) => n.userId === "s-ali" && n.kind === "info");
    expect(infos).toHaveLength(1);
    expect((infos[0].payload as { taskId: string }).taskId).toBe(k.id);
    expect(privacyLeakFor(S(), infos[0].text)).toBeNull();
    expect(res.systemActions.join(" ")).toMatch(/uyarıldı/);

    // İkinci DND basışı yinelenen uyarı üretmez
    await press("u-kemal", "DND", 120);
    expect(S().notifications.filter((n) => n.userId === "s-ali" && n.kind === "info")).toHaveLength(1);

    await runAgent();
    expect(tasksOf("A-101")).toHaveLength(1);

    // Personel işi bitirebilir; sonrasında oda DND olduğu için yeni görev açılmaz
    await setClock("09:30");
    expect((await act(k, "done")).status).toBe(200);
    await runAgent();
    expect(tasksOf("A-101")).toHaveLength(1);
  });

  it("S8b: atanmış ama başlamamış görev DND ile iptal olur", async () => {
    await setClock("09:10");
    const k = assign("A-104", "s-zeynep");
    await press("u-elif", "DND", 60);
    expect(k.status).toBe("cancelled");
    expect(S().notifications.some((n) => n.userId === "s-zeynep" && n.text === "A-104 görevi iptal: oda artık uygun değil")).toBe(true);
  });
});

// ================================================================= 9
describe("S9: Doğal dil doğrulama (validateParse / buildParseNote, LLM'siz)", () => {
  const NOW = T("09:10");

  it("S9a: geçmişe taşan başlangıç şimdiye çekilir; tamamen geçmiş aralık atılır", () => {
    const r = validateParse(PR([iv("2026-12-02", "08:00", "13:00"), iv("2026-12-02", "07:00", "09:00")]), NOW);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ status: "DND", from: NOW, until: T("13:00") });
    expect(r.warnings.some((w) => w.includes("şimdiye çekildi"))).toBe(true);
    expect(r.warnings.some((w) => w.includes("Geçmişte kalan"))).toBe(true);
  });

  it("S9b: bitişte 24:00 kabul edilir (gün sonu = ertesi gün 00:00) ve mesai uyarısı verilir; başlangıçta 24:00 reddedilir", () => {
    const r = validateParse(PR([iv("2026-12-02", "17:00", "24:00", "CLEAN_OK")]), NOW);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].until).toBe(DAY);
    expect(r.items[0].label).toBe("17:00-24:00 Temizlenebilir");
    expect(r.warnings.some((w) => w.includes("18:00"))).toBe(true);
    expect(validateParse(PR([iv("2026-12-02", "24:00", "24:00")]), NOW).items).toHaveLength(0);
  });

  it("S9c: 24:59, 23:60, 9:00 biçimleri reddedilir", () => {
    for (const [st, en] of [["10:00", "24:59"], ["10:00", "23:60"], ["9:00", "10:00"]]) {
      const r = validateParse(PR([iv("2026-12-02", st, en)]), NOW);
      expect(r.items, `${st}-${en}`).toHaveLength(0);
      expect(r.warnings[0]).toMatch(/Geçersiz biçim/);
    }
  });

  it("S9d: 2026-11-32 ve 2026-02-30 gibi var olmayan tarihler reddedilir", () => {
    for (const d of ["2026-11-32", "2026-02-30", "2026-13-01"]) {
      const r = validateParse(PR([iv(d, "10:00", "11:00")]), NOW);
      expect(r.items, d).toHaveLength(0);
      expect(r.warnings[0]).toMatch(/Geçersiz tarih|Tarih bugün/);
    }
  });

  it("S9e: start >= end reddedilir", () => {
    const r = validateParse(PR([iv("2026-12-02", "13:00", "13:00"), iv("2026-12-02", "14:00", "13:00")]), NOW);
    expect(r.items).toHaveLength(0);
    expect(r.warnings.filter((w) => w.includes("Başlangıç bitişten önce"))).toHaveLength(2);
  });

  it("S9f: tarih bugün ile +7 gün arası olmalı (dün ve +8 gün red, +7 gün kabul)", () => {
    const r = validateParse(PR([iv("2026-12-01", "10:00", "11:00"), iv("2026-12-10", "10:00", "11:00"), iv("2026-12-09", "10:00", "11:00")]), NOW);
    expect(r.items).toHaveLength(1);
    expect(r.items[0].from).toBe(T("10:00", 7));
    expect(r.warnings.filter((w) => w.includes("7 gün"))).toHaveLength(2);
  });

  it("S9g: kırpma sonrası 10 dakikadan kısa kalan aralık atılır (tam 10 dk kabul)", () => {
    expect(validateParse(PR([iv("2026-12-02", "08:00", "09:15")]), NOW).items).toHaveLength(0); // 5 dk kaldı
    expect(validateParse(PR([iv("2026-12-02", "09:10", "09:19")]), NOW).items).toHaveLength(0);
    expect(validateParse(PR([iv("2026-12-02", "09:10", "09:20")]), NOW).items).toHaveLength(1);
  });

  it("S9h: yarın tarihi doğru güne çevrilir, etiket 'Yarın'; yarın SKIP 'O gün gerek yok'; öğeler sıralı", () => {
    const r = validateParse(
      PR([iv("2026-12-03", "10:00", "12:00", "CLEAN_OK"), iv("2026-12-02", "13:00", "14:00", "DND"), iv("2026-12-04", "08:00", "18:00", "SKIP")]),
      NOW,
    );
    expect(r.items.map((i) => i.from)).toEqual([T("13:00"), T("10:00", 1), T("08:00", 2)]);
    expect(r.items[1].label).toBe("Yarın 10:00-12:00 Temizlenebilir");
    expect(r.items[2].label).toBe("2026-12-04 08:00-18:00 O gün gerek yok");
  });

  it("S9i: boş intervals + not → yalnızca not; /api/status kabul eder ve oda notu görünür", async () => {
    const result = PR([], { staff_note: "Masadaki kâğıtlara dokunmayın.", task_type: "light" });
    const v = validateParse(result, NOW);
    expect(v.items).toEqual([]);
    const note = buildParseNote(result);
    expect(note).toEqual({ text: "Masadaki kâğıtlara dokunmayın.", taskType: "light", urgent: false });
    const r = await postStatus({ userId: "u-cem", source: "nl", items: v.items, note });
    expect(r.status).toBe(200);
    expect(av("A-207").notes).toEqual(["Masadaki kâğıtlara dokunmayın."]);
    expect(av("A-207").taskTypeHint).toBe("light");
  });

  it("S9j: urgent ama staff_note null → buildParseNote metinsiz not üretir; route kabul eder, oda acil olur", async () => {
    const note = buildParseNote(PR([], { urgent: true }));
    expect(note).toEqual({ text: "", taskType: "normal", urgent: true });
    const r = await postStatus({ userId: "u-cem", source: "nl", items: [], note });
    expect(r.status).toBe(200);
    expect(av("A-207").urgent).toBe(true);
    expect(av("A-207").notes).toEqual([]); // boş metin talimat olarak eklenmez
  });

  it("S9k: not yok + normal + acil değil → null; boşluk karakterli not → null", () => {
    expect(buildParseNote(PR([]))).toBeNull();
    expect(buildParseNote(PR([], { staff_note: "   " }))).toBeNull();
    expect(buildParseNote(PR([], { task_type: "deep" }))).toEqual({ text: "", taskType: "deep", urgent: false });
  });

  it("S9l: ayrıştırılan öğeler /api/status'a olduğu gibi gönderilince kaydedilir (24:00 dahil)", async () => {
    await setClock("09:10");
    const v = validateParse(PR([iv("2026-12-02", "08:00", "13:00", "DND"), iv("2026-12-02", "17:00", "24:00", "CLEAN_OK")]), S().simNow);
    const r = await postStatus({ userId: "u-cem", source: "nl", items: v.items.map(({ status, from, until }) => ({ status, from, until })) });
    expect(r.status).toBe(200);
    expect(av("A-207").status).toBe("NOT_NOW");
  });
});

// ================================================================= 10
describe("S10: /api/status sınırları", () => {
  it("S10a: 30 günlük DND en fazla 7 güne kırpılır; 8. gün oda artık DND değil", async () => {
    const from = S().simNow;
    const r = await postStatus({ userId: "u-cem", source: "button", items: [{ status: "DND", from, until: from + 30 * DAY }] });
    expect(r.status).toBe(200);
    const o = S().overrides.find((x) => x.userId === "u-cem")!;
    expect(o.until).toBeLessThanOrEqual(from + 7 * DAY);
    expect(o.until).toBe(from + 7 * DAY);
    jumpTo(T("10:00", 3));
    expect(av("A-207").status).toBe("NOT_NOW");
    jumpTo(T("10:00", 8));
    expect(av("A-207").status).not.toBe("NOT_NOW");
  });

  it("S10b: clear + items birlikte → 400; clear + note → 400", async () => {
    const t = S().simNow;
    const a = await postStatus({ userId: "u-cem", clear: true, items: [{ status: "DND", from: t, until: t + 60 }] });
    expect(a.status).toBe(400);
    const b = await postStatus({ userId: "u-cem", clear: true, note: { text: "x" } });
    expect(b.status).toBe(400);
    expect(S().overrides.filter((o) => o.userId === "u-cem")).toHaveLength(0);
  });

  it("S10c: ofisi olmayan kullanıcı (personel/yönetici) not bırakamaz → 400", async () => {
    for (const userId of ["s-ali", "u-admin"]) {
      const r = await postStatus({ userId, items: [], note: { text: "Merhaba", urgent: false } });
      expect(r.status, userId).toBe(400);
      expect(r.json.error).toContain("ofis");
    }
    expect(S().notes).toHaveLength(0);
  });

  it("S10d: boş not + urgent → kabul; boş not + normal → red; boş not + tip yok → red", async () => {
    expect((await postStatus({ userId: "u-cem", items: [], note: { text: "", urgent: true } })).status).toBe(200);
    expect((await postStatus({ userId: "u-selin", items: [], note: { text: "", taskType: "normal", urgent: false } })).status).toBe(400);
    expect((await postStatus({ userId: "u-selin", items: [], note: { text: "   " } })).status).toBe(400);
    expect((await postStatus({ userId: "u-selin", items: [], note: { text: "", taskType: "light" } })).status).toBe(200);
  });

  it("S10e: items boş ve not yok → 400; until <= from → 400; bilinmeyen kullanıcı → 400", async () => {
    const t = S().simNow;
    expect((await postStatus({ userId: "u-cem", items: [] })).status).toBe(400);
    expect((await postStatus({ userId: "u-cem", items: [{ status: "DND", from: t, until: t }] })).status).toBe(400);
    expect((await postStatus({ userId: "u-yok", items: [{ status: "DND", from: t, until: t + 60 }] })).status).toBe(400);
  });

  it("S10f: [güvenlik] personel kullanıcısı akademik durum (override) yazamamalı", async () => {
    // Personel/yönetici kimliğiyle DND basmak hiçbir odayı etkilemez ama kalıcı, anlamsız override bırakır.
    const t = S().simNow;
    const r = await postStatus({ userId: "s-ali", items: [{ status: "DND", from: t, until: t + 60 }] });
    expect(r.status).toBe(400);
  });
});

// ================================================================= 11
describe("S11: Hassas not ve acil not", () => {
  it("S11a: 'Ben derste olacağım, kâğıtlara dokunmayın' → planlı görev talimatı SANITIZED_NOTE; isim/konum sızmaz", async () => {
    await setClock("09:10");
    const r = await postStatus({
      userId: "u-ayse",
      source: "nl",
      items: [{ status: "CLEAN_OK", from: T("15:00"), until: T("16:50") }],
      note: { text: "Ben derste olacağım, kâğıtlara dokunmayın", taskType: "normal", urgent: false },
    });
    expect(r.status).toBe(200);
    expect(r.json.systemActions.join(" ")).toContain("hassas not genelleştirildi");
    const planned = tasksOf("A-205").find((k) => k.status === "planned")!;
    expect(planned).toBeDefined();
    expect(planned.instructions).toBe(SANITIZED_NOTE);

    await setClock("15:00");
    const k = assign("A-205", "s-fatma");
    expect(k.id).toBe(planned.id);
    for (const txt of [k.instructions, k.reason]) {
      expect(txt).not.toMatch(/ders/i);
      expect(txt).not.toMatch(/Ayşe|Yıldırım/);
      expect(privacyLeakFor(S(), txt)).toBeNull();
    }
    expect(k.instructions).toContain(SANITIZED_NOTE);
    const staffJson = JSON.stringify(buildStaffSnapshot(S()));
    expect(staffJson).not.toMatch(/derste/i);
    expect(staffJson).not.toContain("kâğıtlara dokunmayın");
  });

  it("S11b: 'Kahve döküldü, şimdi temizlenebilir' (urgent) → oda acil, skor artar, greedy önce o odayı atar", async () => {
    await setClock("09:10");
    const r = await postStatus({
      userId: "u-cem",
      source: "nl",
      items: [{ status: "CLEAN_OK", from: T("09:10"), until: T("10:10") }],
      note: { text: "Kahve döküldü, masayı silin.", taskType: "normal", urgent: true },
    });
    expect(r.status).toBe(200);
    expect(av("A-207")).toMatchObject({ status: "AVAILABLE", urgent: true });
    const p = buildPerception(S());
    const c = p.candidates.find((x) => x.roomId === rid("A-207"))!;
    expect(c.breakdown.some((b) => b.label === "Acil not")).toBe(true);
    expect(p.candidates[0].roomId).toBe(rid("A-207"));

    const log = await runAgent();
    expect(log?.mode).toBe("fallback");
    const first = log!.actions.find((a) => a.tool === "assign_task")!;
    expect((first.input as { room_id: string }).room_id).toBe(rid("A-207"));
    const k = openTaskOf("A-207")!;
    expect(k.instructions).toContain("Kahve döküldü");
    const others = S().tasks.filter((x) => x.id !== k.id && x.status === "assigned");
    for (const o of others) expect(k.priority).toBeGreaterThanOrEqual(o.priority);
  });

  it("S11c: [ürün beklentisi] saat vermeden yalnızca 'Kahve döküldü' (acil) → aynı ajan turunda oda atanır", async () => {
    // Hoca odayı kirli bulup acil not bıraktı; oda UNKNOWN kalıyor. Ajan prompt'u "acil notu en öne al" diyor,
    // ama greedy UNKNOWN odaları yalnızca boştaki personele veriyor.
    await setClock("09:10");
    const r = await postStatus({ userId: "u-cem", source: "nl", items: [], note: { text: "Kahve döküldü.", taskType: "normal", urgent: true } });
    expect(r.status).toBe(200);
    expect(av("A-207")).toMatchObject({ status: "UNKNOWN", urgent: true });
    await runAgent();
    expect(openTaskOf("A-207")).toBeDefined();
  });
});

// ================================================================= 12
describe("S12: Planlı görev (CLEAN_OK ileri saat)", () => {
  it("S12a: bugün 15:00-16:50 CLEAN_OK → planned görev; 15:00'ten önce ajan atamaz; 15:00'te planlı görev atanır", async () => {
    await setClock("09:10");
    await postStatus({ userId: "u-ayse", source: "button", items: [{ status: "CLEAN_OK", from: T("15:00"), until: T("16:50") }] });
    const planned = tasksOf("A-205");
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ status: "planned", scheduledFor: T("15:00"), windowEnd: T("16:50"), staffId: null });
    expect(cleanState(S(), room("A-205"), S().simNow)).toBe("ASSIGNED");

    await setClock("14:40");
    await runAgent();
    expect(planned[0].status).toBe("planned");
    expect(openTaskOf("A-205")).toBeUndefined();
    expect(buildPerception(S()).candidates.some((c) => c.roomId === rid("A-205"))).toBe(false);

    await setClock("15:00");
    const c = buildPerception(S()).candidates.find((x) => x.roomId === rid("A-205"));
    expect(c?.plannedTaskId).toBe(planned[0].id);
    const k = assign("A-205", "s-fatma");
    expect(k.id).toBe(planned[0].id);
    expect(k).toMatchObject({ status: "assigned", assignedAt: T("15:00"), windowEnd: T("16:50") });
  });

  it("S12b: hoca sonra DND'ye çevirirse (tamamen kapsayan) planlı görev silinir", async () => {
    await setClock("09:10");
    await postStatus({ userId: "u-ayse", items: [{ status: "CLEAN_OK", from: T("15:00"), until: T("16:50") }] });
    expect(tasksOf("A-205")).toHaveLength(1);
    const r = await postStatus({ userId: "u-ayse", items: [{ status: "DND", from: T("14:00"), until: T("18:00") }] });
    expect(r.json.systemActions.join(" ")).toContain("planlı temizlik kaldırıldı");
    expect(tasksOf("A-205").filter((k) => k.status === "planned")).toHaveLength(0);
    await setClock("15:10");
    await runAgent();
    expect(openTaskOf("A-205")).toBeUndefined();
  });

  it("S12c: kısmi DND (15:30-16:00) planlı görevi silmez ama penceresini 15:30'a kısaltır", async () => {
    await setClock("09:10");
    await postStatus({ userId: "u-ayse", items: [{ status: "CLEAN_OK", from: T("15:00"), until: T("16:50") }] });
    await postStatus({ userId: "u-ayse", items: [{ status: "DND", from: T("15:30"), until: T("16:00") }] });
    const p = tasksOf("A-205").find((k) => k.status === "planned")!;
    expect(p).toBeDefined();
    expect(p.windowEnd).toBe(T("15:30"));
  });

  it("S12d: yarın için CLEAN_OK → bugün tüketilmez; bugünkü temizlik ayrı görev; yarın planlı görev atanır", async () => {
    await setClock("09:10");
    await postStatus({ userId: "u-ayse", items: [{ status: "CLEAN_OK", from: T("10:00", 1), until: T("12:00", 1) }] });
    const planned = tasksOf("A-205").find((k) => k.status === "planned")!;
    expect(planned.scheduledFor).toBe(T("10:00", 1));
    expect(cleanState(S(), room("A-205"), S().simNow)).toBe("DIRTY"); // yarınki plan bugünü "atanmış" göstermez

    await setClock("15:00");
    const today = assign("A-205", "s-fatma");
    expect(today.id).not.toBe(planned.id);
    expect(planned.status).toBe("planned");
    await setClock("15:20");
    expect((await act(today, "done")).status).toBe(200);
    await runAgent();
    expect(planned.status).toBe("planned");

    jumpTo(T("10:00", 1));
    expect(S().tasks.find((k) => k.id === planned.id)?.status).toBe("planned");
    const c = buildPerception(S()).candidates.find((x) => x.roomId === rid("A-205"));
    expect(c?.plannedTaskId).toBe(planned.id);
    const k = assign("A-205", "s-fatma");
    expect(k.id).toBe(planned.id);
    expect(k.assignedAt).toBe(T("10:00", 1));
  });
});

// ================================================================= 13
describe("S13: Mesai dışı", () => {
  it("S13a: 18:30'da ofis ve sınıf NOT_NOW 'Mesai dışı'; ertesi gün 07:30 da NOT_NOW", async () => {
    await setClock("18:30");
    for (const code of ["A-101", "A-207", "A-110", "B-101"]) {
      expect(av(code).status, code).toBe("NOT_NOW");
      expect(av(code).reason, code).toBe("Mesai dışı");
    }
    expect(buildPerception(S()).candidates).toHaveLength(0);
    jumpTo(T("07:30", 1));
    expect(av("A-101")).toMatchObject({ status: "NOT_NOW", reason: "Mesai dışı" });
  });

  it("S13b: açık 'Temizlenebilir' override mesai dışı istisnasıdır; ortak odada tüm sakinler izin vermeli", async () => {
    await setClock("18:30");
    await press("u-kemal", "CLEAN_OK", 60);
    expect(av("A-101")).toMatchObject({ status: "AVAILABLE", windowEnd: T("19:30") });
    assign("A-101", "s-ali"); // kural katmanı kabul eder

    await press("u-ra3", "CLEAN_OK", 60);
    expect(av("A-120").status).toBe("NOT_NOW");
    await press("u-ra4", "CLEAN_OK", 60);
    expect(av("A-120").status).toBe("AVAILABLE");
  });

  it("S13c: 17:55'te UNKNOWN ofisin penceresi 18:00 → 10 dk'dan kısa, aday değil", async () => {
    await setClock("17:55");
    expect(av("A-207")).toMatchObject({ status: "UNKNOWN", windowEnd: T("18:00") });
    expect(buildPerception(S()).candidates.some((c) => c.roomId === rid("A-207"))).toBe(false);
  });
});

// ================================================================= 14
describe("S14: Sınıf pencereleri", () => {
  it("S14a: classroomWindows ≥15 dk, 08:00-18:00 içinde, sıralı, çakışmasız ve derslerle çakışmıyor (Çar + Per)", () => {
    for (const day of [0, 1]) {
      for (const r of S().rooms.filter((x) => x.type === "classroom")) {
        const ws = classroomWindows(S(), r.id, day);
        const lecs = S().lectures.filter((l) => l.roomId === r.id && l.weekday === weekdayOf(day * DAY));
        let prevEnd = -Infinity;
        for (const w of ws) {
          expect(w.end - w.start, `${r.code} d${day}`).toBeGreaterThanOrEqual(15);
          expect(w.start).toBeGreaterThanOrEqual(T("08:00", day));
          expect(w.end).toBeLessThanOrEqual(T("18:00", day));
          expect(w.start).toBeGreaterThanOrEqual(prevEnd);
          prevEnd = w.end;
          for (const l of lecs) {
            const overlap = w.start < at(day, l.end) && at(day, l.start) < w.end;
            expect(overlap, `${r.code} ${l.course}`).toBe(false);
          }
        }
      }
    }
    expect(classroomWindows(S(), rid("B-104"), 0)).toEqual([
      { start: T("08:00"), end: T("09:00") },
      { start: T("10:50"), end: T("11:30") },
      { start: T("13:20"), end: T("14:00") },
      { start: T("15:50"), end: T("18:00") },
    ]);
    // snapshot de aynı pencereyi taşır
    const snap = buildSnapshot(S());
    expect(snap.classroomWindows.find((x) => x.code === "B-104")!.windows).toEqual(classroomWindows(S(), rid("B-104"), 0));
  });

  it("S14b: ders arası 10 dk olan sınıf (B-202 10:50-11:00) pencere değildir ve o arada NOT_NOW", async () => {
    const ws = classroomWindows(S(), rid("B-202"), 0);
    expect(ws.some((w) => w.start === T("10:50"))).toBe(false);
    await setClock("10:52");
    expect(av("B-202")).toMatchObject({ status: "NOT_NOW", reason: "Sıradaki derse az kaldı" });
    expect(av("B-101").status).toBe("NOT_NOW");
  });

  it("S14c: önceki gün kirlenen (akşam temizlenmeyen) sınıf ertesi sabah DIRTY; ders sonrası temizlenen sınıf CLEAN", async () => {
    await setClock("16:00");
    const k = assign("B-104", "s-ali");
    await setClock("16:20");
    expect((await act(k, "done")).status).toBe(200);
    jumpTo(T("08:30", 1));
    expect(cleanState(S(), room("B-103"), S().simNow)).toBe("DIRTY");
    expect(cleanState(S(), room("B-101"), S().simNow)).toBe("DIRTY");
    expect(cleanState(S(), room("B-104"), S().simNow)).toBe("CLEAN");
    expect(av("B-104")).toMatchObject({ status: "AVAILABLE", windowEnd: T("09:00", 1) });
  });

  it("S14d: temizlendikten sonra yeni ders biterse sınıf yeniden DIRTY olur ve kapsama 'temiz' saymaz", async () => {
    await setClock("10:55");
    const k = assign("B-104", "s-ali", "light");
    await setClock("11:10");
    await act(k, "done");
    expect(cleanState(S(), room("B-104"), S().simNow)).toBe("CLEAN");
    const m1 = computeMetrics(S());
    await setClock("13:25");
    expect(needsCleaning(S(), room("B-104"), S().simNow)).toBe(true);
    const m2 = computeMetrics(S());
    expect(m2.cleanedToday).toBe(m1.cleanedToday);
    expect(m2.coveragePct).toBeLessThan(m1.coveragePct);
  });
});

// ================================================================= 15
describe("S15: Geri bildirim (👍/👎)", () => {
  async function cleanA101() {
    await setClock("09:10");
    const k = assign("A-101", "s-ali");
    await act(k, "start");
    await setClock("09:30");
    expect((await act(k, "done")).status).toBe(200);
    return k;
  }

  it("S15a: temizlendikten sonra 👎 → oda yeniden kirli, yöneticiye bildirim, metrik, ajan olayı, skor artar", async () => {
    const k = await cleanA101();
    expect(cleanState(S(), room("A-101"), S().simNow)).toBe("CLEAN");
    const cleaned0 = computeMetrics(S()).cleanedToday;
    mocks.emitted.length = 0;

    const r = await postFeedback({ userId: "u-kemal", positive: false, comment: "Çöp alınmamış" });
    expect(r.status).toBe(200);
    expect(r.json.feedback.taskId).toBe(k.id);
    expect(cleanState(S(), room("A-101"), S().simNow)).toBe("DIRTY");
    const adminN = S().notifications.filter((n) => n.userId === "u-admin" && n.kind === "feedback");
    expect(adminN).toHaveLength(1);
    expect(adminN[0].text).toContain("A-101");
    const m = computeMetrics(S());
    expect(m.feedbackNegative).toBe(1);
    expect(m.cleanedToday).toBe(cleaned0 - 1);
    expect(mocks.emitted.some((e) => e.type === "feedback")).toBe(true);

    const c = buildPerception(S()).candidates.find((x) => x.roomId === rid("A-101"))!;
    const twin = buildPerception(S()).candidates.find((x) => x.roomId === rid("A-203"))!; // aynı profil, geri bildirim yok
    expect(c.breakdown.some((b) => b.label.startsWith("Olumsuz geri bildirim"))).toBe(true);
    expect(c.score).toBeGreaterThan(twin.score);
    // yeniden atanabilir (NOT_NEEDED değil)
    expect(validateAssignment(S(), { roomId: rid("A-101"), staffId: "s-zeynep", taskType: "light", instructions: "x", reason: "y" }, S().simNow).ok).toBe(true);
  });

  it("S15b: 👍 → yalnızca kayıt (oda temiz kalır, yöneticiye bildirim yok, olay yok)", async () => {
    await cleanA101();
    const last = room("A-101").lastCleanedAt;
    mocks.emitted.length = 0;
    const r = await postFeedback({ userId: "u-kemal", positive: true });
    expect(r.status).toBe(200);
    expect(room("A-101").lastCleanedAt).toBe(last);
    expect(S().notifications.some((n) => n.userId === "u-admin")).toBe(false);
    expect(mocks.emitted).toHaveLength(0);
    expect(computeMetrics(S()).feedbackPositive).toBe(1);
  });

  it("S15c: bugün temizlenmemiş odaya 👎 → kabul (görevsiz), yönetici bilgilenir, oda zaten kirli kalır", async () => {
    await setClock("09:10");
    const last = room("A-207").lastCleanedAt;
    const r = await postFeedback({ userId: "u-cem", positive: false, comment: "Odam dün de temizlenmedi" });
    expect(r.status).toBe(200);
    expect(r.json.feedback.taskId).toBeNull();
    expect(room("A-207").lastCleanedAt).toBe(last);
    expect(S().notifications.filter((n) => n.userId === "u-admin" && n.kind === "feedback")).toHaveLength(1);
  });

  it("S15d: ofisi olmayan kullanıcı → 400 NO_ROOM; olmayan görev → 404", async () => {
    expect((await postFeedback({ userId: "s-ali", positive: false })).status).toBe(400);
    expect((await postFeedback({ userId: "u-kemal", positive: false, taskId: "t-yok" })).status).toBe(404);
  });

  it("S15e: [yetki] hoca başka bir hocanın odasına 👎 verip o odayı 'kirli' yapamamalı", async () => {
    await cleanA101();
    const r = await postFeedback({ userId: "u-ayse", roomId: "r-a101", positive: false });
    expect(r.status).toBe(400);
    expect(cleanState(S(), room("A-101"), S().simNow)).toBe("CLEAN");
  });
});

// ================================================================= 16
describe("S16: Gizlilik — personel görünümü gün boyu", () => {
  const academicNames = () => S().users.filter((u) => u.role === "academic").map((u) => u.name);
  const TITLES = new Set(["Prof.", "Dr.", "Doç.", "Öğr.", "Üyesi", "Arş.", "Gör."]);
  const nameTokens = () => [...new Set(academicNames().flatMap((n) => [n, ...n.split(/\s+/).filter((w) => !TITLES.has(w) && w.length >= 3)]))];

  async function busyDay(check: (label: string) => void) {
    // Hocalar durum ve not bırakır (biri hassas)
    await postStatus({
      userId: "u-ayse",
      source: "nl",
      items: [{ status: "CLEAN_OK", from: T("15:00"), until: T("16:50") }],
      note: { text: "Ben derste olacağım, kâğıtlara dokunmayın", taskType: "normal", urgent: false },
    });
    await postStatus({ userId: "u-mehmet", items: [], note: { text: "Toplantıdan sonra dönerim, masaya dokunmayın.", urgent: false } });
    await press("u-cem", "SKIP", "eod");
    await press("u-kemal", "DND", 30);
    for (const hhmm of ["09:00", "10:50", "13:00", "15:00"]) {
      await setClock(hhmm);
      await runAgent();
      for (const k of S().tasks.filter((x) => x.status === "assigned")) {
        if (k.roomId === rid("A-212")) await act(k, "occupied");
        else {
          await act(k, "start");
          await act(k, "done");
        }
      }
      await runAgent();
      check(hhmm);
    }
  }

  it("S16a: buildStaffSnapshot isim, 'Derste', ders kodu, override, kural, ders, not, hassas not metni içermez (09:00/10:50/13:00/15:00)", async () => {
    const courses = [...new Set(S().lectures.map((l) => l.course))];
    await busyDay((label) => {
      const snap = buildStaffSnapshot(S());
      const json = JSON.stringify(snap);
      for (const tok of nameTokens()) {
        const re = new RegExp(`(?<![\\p{L}])${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "u");
        expect(re.test(json), `[${label}] isim sızıntısı: ${tok}`).toBe(false);
      }
      expect(json, `[${label}] 'derste'`).not.toMatch(/derste/i);
      for (const c of courses) expect(json.includes(c), `[${label}] ders kodu ${c}`).toBe(false);
      expect(json).not.toContain("Ben derste olacağım");
      expect(json).not.toContain("Toplantıdan sonra");
      expect(snap.overrides).toEqual([]);
      expect(snap.notes).toEqual([]);
      expect(snap.rules).toEqual([]);
      expect(snap.lectures).toEqual([]);
      expect(snap.feedback).toEqual([]);
      for (const r of snap.rooms) {
        expect(r.availability.reason).toBe(r.availability.publicLabel);
        expect(r.availability.notes).toEqual([]);
      }
      for (const u of snap.users.filter((x) => x.role === "academic")) {
        expect(u.name).toBe("");
        expect(u.roomIds).toEqual([]);
      }
      expect(snap.users.some((u) => u.role === "admin")).toBe(false);
      // Ofis görevleri ve personel bildirimleri gizlilik denetiminden geçer
      const officeIds = new Set(S().rooms.filter((r) => r.type === "office").map((r) => r.id));
      for (const k of snap.tasks.filter((x) => officeIds.has(x.roomId)))
        expect(privacyLeakFor(S(), k.instructions, k.reason), `[${label}] ${k.id}`).toBeNull();
      for (const n of snap.notifications) expect(privacyLeakFor(S(), n.text), `[${label}] ${n.text}`).toBeNull();
      for (const l of snap.agentLogs) {
        expect(l.actions).toEqual([]);
        expect(l.summary).toBe("");
      }
    });
    expect(S().tasks.length).toBeGreaterThan(0); // gerçekten görev üretildi
  });

  it("S16b: [gizlilik] personel görünümündeki akademisyen kimlikleri isim içermemeli (u-kemal, u-ayse…)", async () => {
    const snap = buildStaffSnapshot(S());
    const firstNames = S()
      .users.filter((u) => u.role === "academic")
      .map((u) => u.name.split(/\s+/).filter((w) => !TITLES.has(w))[0]!.toLocaleLowerCase("tr"));
    const leaked = snap.users
      .filter((u) => u.role === "academic")
      .filter((u) => firstNames.some((fn) => u.id.toLocaleLowerCase("tr").includes(fn.normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i"))));
    expect(leaked.map((u) => u.id)).toEqual([]);
  });

  it("S16c: yönetici snapshot'ında gerekçe (reason) var — beklenen", async () => {
    await setClock("09:30");
    const snap = buildSnapshot(S());
    const a101 = snap.rooms.find((r) => r.code === "A-101")!;
    expect(a101.availability.reason).toContain("Derste (MAT101)");
    expect(a101.availability.publicLabel).toBe("10:50'ye kadar uygun");
    const staff = buildStaffSnapshot(S()).rooms.find((r) => r.code === "A-101")!;
    expect(staff.availability.reason).toBe("10:50'ye kadar uygun");
  });
});

// ================================================================= 17
describe("S17: Saat", () => {
  it("S17a: geriye/aynı saate gitme reddedilir (route 400, advanceTo hata); NaN reddedilir", async () => {
    await setClock("10:00");
    expect((await call(clockPOST, { action: "set", time: "09:00" })).status).toBe(400);
    expect((await call(clockPOST, { action: "set", time: "10:00" })).status).toBe(400);
    expect((await call(clockPOST, { action: "advance", minutes: 0 })).status).toBe(400);
    expect((await call(clockPOST, { action: "advance", minutes: -5 })).status).toBe(400);
    expect((await call(clockPOST, { action: "set", time: "24:00" })).status).toBe(400);
    expect(advanceTo(S(), T("09:00")).ok).toBe(false);
    expect(advanceTo(S(), Number.NaN).ok).toBe(false);
    expect(S().simNow).toBe(T("10:00"));
  });

  it("S17b: Çarşamba → Perşembe 09:00 atlaması çökmez; haftanın günü, dersler, kurallar ve seed override doğru", async () => {
    await setClock("09:10");
    await runAgent(); // açık görevler varken gün atla
    const r = jumpTo(T("09:00", 1));
    expect(r.ok).toBe(true);
    expect(weekdayOf(S().simNow)).toBe(4);
    await runAgent();
    await setClock("09:30");
    // Perşembe: u-hakan EEM402 09-10:50 (izinli), Çarşamba kuralı geçerli değil
    expect(av("A-214")).toMatchObject({ status: "AVAILABLE", windowEnd: T("10:50", 1) });
    // u-burak BIL101 (izinsiz) → UNKNOWN
    expect(av("A-103").reason).toContain("girme izni yok");
    // seed'deki A-220 DND yalnızca Çarşamba içindi
    expect(av("A-220").status).not.toBe("NOT_NOW");
    // B-104 Perşembe: EEM402 09:00-10:50
    expect(av("B-104").status).toBe("NOT_NOW");
    expect(buildSnapshot(S()).classroomWindows.find((x) => x.code === "B-104")!.windows).toEqual([
      { start: T("08:00", 1), end: T("09:00", 1) },
      { start: T("10:50", 1), end: T("18:00", 1) },
    ]);
    // Çarşamba görevleri ya tamamlandı ya iptal; Perşembe'ye açık görev taşımaz (geçerli pencereyle)
    for (const k of S().tasks.filter((x) => x.status === "assigned"))
      expect(roomAvailability(S(), k.roomId, S().simNow).status).not.toMatch(/NOT_NOW|SKIP/);
  });

  it("S17c: çok günlü atlamada ertesi günün sınır olayları (Perşembe sabah planı) kaybolmamalı", () => {
    const r = jumpTo(T("09:00", 1));
    if (!r.ok) throw new Error("advance");
    expect(r.events.some((e) => e.type === "morning_plan" && e.at === T("09:00", 1))).toBe(true);
    expect(r.events.some((e) => e.at === T("09:00", 1) && e.text.startsWith("B-104: ders başladı"))).toBe(true);
  });

  it("S17d: 1 haftalık atlama çökmez ve snapshot üretilir", () => {
    jumpTo(T("12:00", 7));
    expect(weekdayOf(S().simNow)).toBe(3);
    expect(() => buildSnapshot(S())).not.toThrow();
    expect(() => buildStaffSnapshot(S())).not.toThrow();
    expect(av("A-214").status).toBe("UNKNOWN"); // Çarşamba 12:00: kural bitti
  });
});
