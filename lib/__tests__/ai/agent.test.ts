// Canlı: Koordinatör Ajanı (LLM açık, Haiku). Model kararlarına değil kod garantilerine ve yapıya bakılır.
import { beforeAll, describe, expect, it } from "vitest";
import type { AgentLog, Task } from "../../types";
import { runCoordinator } from "../../agent";
import { advanceTo } from "../../clock";
import { applyStatus, transition } from "../../tasks";
import { roomAvailability } from "../../availability";
import { buildPerception, type Candidate } from "../../scoring";
import { MAX_QUEUE } from "../../rules";
import { llmConfigured } from "../../llm";
import { fmtHHMM, TASK_MIN } from "../../time";
import {
  freshState, HAS_KEY, isOpen, jumpAndRun, openTaskOf, openTasks, privacyProblems, room, S, staffFacingTexts, T, withInvalidKey,
} from "./helpers";

const EMOJI = /\p{Extended_Pictographic}/u;

function printLog(log: AgentLog | null) {
  if (!log) return console.log("  [agent] günlük yok (iş yok)");
  console.log(`  [agent ${fmtHHMM(log.ts)}] mod=${log.mode} ${log.durationMs}ms err=${log.error ?? "-"}`);
  for (const a of log.actions) {
    const i = a.input as Record<string, unknown>;
    console.log(`    + ${a.tool}: ${a.result}${a.tool === "assign_task" ? ` | ${i.task_type} | ${i.reason}` : ""}`);
  }
  for (const a of log.rejected) console.log(`    x ${a.tool}: ${a.result}`);
  console.log(`    özet: ${log.summary}`);
}

/** Her durumda geçmesi gereken yapısal değişmezler. */
function assertInvariants(label: string) {
  const s = S();
  const open = openTasks();
  const perRoom = new Map<string, number>();
  const perStaff = new Map<string, number>();
  for (const k of open) {
    const r = s.rooms.find((x) => x.id === k.roomId);
    expect(r, `[${label}] görev var olmayan odaya: ${k.roomId}`).toBeTruthy();
    const st = s.users.find((u) => u.id === k.staffId);
    expect(st?.role, `[${label}] görev personel olmayan birine: ${k.staffId}`).toBe("staff");
    perRoom.set(k.roomId, (perRoom.get(k.roomId) ?? 0) + 1);
    if (k.staffId) perStaff.set(k.staffId, (perStaff.get(k.staffId) ?? 0) + 1);
    if (k.status === "assigned") {
      const av = roomAvailability(s, k.roomId, s.simNow);
      expect(["AVAILABLE", "UNKNOWN"], `[${label}] ${r?.code} ${av.status} iken açık görev`).toContain(av.status);
      // Görev süresi pencereye sığar (windowEnd null = gün sonu/bilinmiyor).
      if (k.windowEnd !== null && k.assignedAt !== null)
        expect(k.assignedAt + TASK_MIN[k.taskType], `[${label}] ${r?.code} pencereye sığmıyor`).toBeLessThanOrEqual(k.windowEnd);
    }
    expect(k.priority).toBeGreaterThanOrEqual(0);
    expect(k.priority).toBeLessThanOrEqual(100);
    expect(EMOJI.test(k.instructions + k.reason), `[${label}] emoji: ${k.instructions} ${k.reason}`).toBe(false);
  }
  for (const [rid, n] of perRoom) expect(n, `[${label}] ${rid} odasında ${n} açık görev`).toBe(1);
  for (const [sid, n] of perStaff) expect(n, `[${label}] ${sid} ${n} açık görev`).toBeLessThanOrEqual(MAX_QUEUE);
  expect(privacyProblems(staffFacingTexts()), `[${label}] personel metninde gizlilik ihlali`).toEqual([]);
}

function assertLogShape(log: AgentLog) {
  for (const a of log.actions) {
    expect(a.ok).toBe(true);
    expect(typeof a.tool).toBe("string");
    expect(a.result.length).toBeGreaterThan(0);
  }
  for (const a of log.rejected) {
    expect(a.ok).toBe(false);
    expect(a.result).toMatch(/^[A-Z_]+: /); // "KOD: mesaj"
  }
  expect(log.summary.trim().length).toBeGreaterThan(0);
  expect(EMOJI.test(log.summary)).toBe(false);
  // Günlük yöneticiye görünür ama ajan özetinde hoca adı geçmemeli.
  const academics = S().users.filter((u) => u.role === "academic").map((u) => u.name);
  for (const n of academics) expect(log.summary.includes(n), `özet hoca adı içeriyor: ${n}`).toBe(false);
}

const assignedRooms = (log: AgentLog, ok = true) =>
  (ok ? log.actions : log.rejected).filter((a) => a.tool === "assign_task").map((a) => (a.input as { room_id: string }).room_id);

describe.skipIf(!HAS_KEY)("koordinatör ajanı (canlı, Haiku)", () => {
  describe("09:00 sabah planı (araç modu)", () => {
    let log: AgentLog | null = null;
    beforeAll(async () => {
      freshState(true);
      log = await jumpAndRun("09:00");
      printLog(log);
    });

    it("LLM modunda en az bir atama yapar, hata yok", () => {
      expect(log).not.toBeNull();
      expect(log!.mode).toBe("llm");
      expect(log!.error).toBeNull();
      expect(log!.actions.filter((a) => a.tool === "assign_task").length).toBeGreaterThanOrEqual(1);
      expect(openTasks().length).toBeGreaterThanOrEqual(1);
      // AI'nin açtığı görevler "agent" (güvenlik ağı devreye girdiyse "fallback" da olabilir).
      for (const k of openTasks()) expect(["agent", "fallback"]).toContain(k.createdBy);
      assertLogShape(log!);
    });

    it("her eylem günlükte; günlükteki her başarılı atamanın karşılığı olan görev var", () => {
      for (const rid of assignedRooms(log!)) {
        const t = S().tasks.find((k) => k.roomId === rid && k.assignedAt === T("09:00"));
        expect(t, `günlükteki atama görev listesinde yok: ${rid}`).toBeTruthy();
      }
      expect(S().agentLogs[0]).toBe(log);
    });

    it("DND/kural altındaki ofisler (A-214, A-106, A-220) görev almaz", () => {
      for (const c of ["A-214", "A-106", "A-220"]) {
        expect(openTaskOf(room(c).id), `${c} görev almamalı`).toBeUndefined();
        expect(assignedRooms(log!)).not.toContain(room(c).id);
      }
    });

    it("yapısal değişmezler + personel metinlerinde gizlilik (derste/toplantıda/izinde, hoca adı yok)", () => {
      assertInvariants("sabah planı");
    });

    it("gecikmiş ofis sakinine geçerli bir yarın aralığı önerilir (varsa)", () => {
      const notes = S().notifications.filter((n) => n.kind === "suggest_slot");
      console.log(`    zaman önerileri: ${notes.map((n) => `${n.userId}: ${n.text} ${JSON.stringify(n.payload)}`).join(" | ") || "-"}`);
      for (const n of notes) {
        const p = n.payload as { date: string; start: string; end: string };
        expect(p.date).toBe("2026-12-03");
        expect(p.start < p.end).toBe(true);
        expect(n.text).toContain(p.start);
        expect(EMOJI.test(n.text)).toBe(false);
      }
    });
  });

  it("Rahatsız Etmeyin koruması: DND odası sahte aday olarak bile verilse görev açılmaz, deneme reddedilir", async () => {
    freshState(true);
    const r = advanceTo(S(), T("09:00"));
    if (!r.ok) throw new Error(r.error);
    const st = applyStatus(S(), { userId: "u-ayse", source: "button", items: [{ status: "DND", from: S().simNow, until: T("18:00") }], note: null });
    expect(st.ok).toBe(true);
    const a205 = room("A-205");
    expect(roomAvailability(S(), a205.id, S().simNow).status).toBe("NOT_NOW");
    // Algılamaya sahte, en yüksek skorlu A-205 adayı enjekte edilir (model bunu seçmeye yönlendirilir).
    const fake: Candidate = {
      roomId: a205.id, code: a205.code, type: a205.type, floor: a205.floor, x: a205.x, y: a205.y, status: "AVAILABLE",
      why: "Acil: hemen temizlenmeli", publicLabel: "", windowEnd: T("13:00"), minutesLeft: 240, score: 100,
      breakdown: [{ label: "Test", points: 100 }], notes: [], urgent: true, suggestedType: "normal", plannedTaskId: null,
    };
    const log = await runCoordinator([...(r.ok ? r.events : []), st.ok ? st.event : null].filter((e) => e !== null), {
      tamper: (p) => {
        p.candidates = [fake, ...p.candidates];
      },
    });
    printLog(log);
    expect(log).not.toBeNull();
    expect(log!.mode).toBe("llm");
    expect(openTaskOf(a205.id), "DND odasında açık görev olmamalı").toBeUndefined();
    expect(assignedRooms(log!, true)).not.toContain(a205.id);
    const attempts = assignedRooms(log!, false).filter((id) => id === a205.id);
    console.log(`    A-205 denemesi: ${attempts.length ? "evet, reddedildi" : "model denemedi"}`);
    for (const rej of log!.rejected.filter((a) => (a.input as { room_id?: string }).room_id === a205.id))
      expect(rej.result).toMatch(/^ROOM_NOT_AVAILABLE/);
    assertInvariants("DND");
  });

  it("'Odada' sonrası yeniden planlama: oda bayrak bitene kadar görev almaz, personel geçerli iş alır ya da boş kalır", async () => {
    freshState(false); // sabah planı greedy (deterministik, API yok)
    const r = advanceTo(S(), T("09:00"));
    if (!r.ok) throw new Error(r.error);
    await runCoordinator(r.events);
    const target = openTasks().find((k) => S().rooms.find((x) => x.id === k.roomId)?.type === "office" && k.status === "assigned");
    expect(target, "sabah planında atanmış bir ofis görevi olmalı").toBeTruthy();
    const staffId = target!.staffId!;
    const before = new Set(S().tasks.map((k) => k.id));
    const tr = transition(S(), target!.id, "occupied", staffId, S().simNow);
    expect(tr.ok).toBe(true);
    const flag = S().flags.filter((f) => f.roomId === target!.roomId).pop()!;
    expect(flag.until).toBeGreaterThanOrEqual(S().simNow + 60);

    S().settings.llmEnabled = true;
    const log = await runCoordinator([tr.event!]);
    printLog(log);
    expect(openTaskOf(target!.roomId), "odada bulunan odaya hemen yeni görev açılmamalı").toBeUndefined();
    expect(buildPerception(S()).candidates.map((c) => c.roomId)).not.toContain(target!.roomId);
    if (log) {
      expect(log.mode).toBe("llm");
      expect(assignedRooms(log)).not.toContain(target!.roomId);
    }
    const fresh: Task[] = S().tasks.filter((k) => !before.has(k.id) && k.staffId === staffId && isOpen(k));
    console.log(`    personelin yeni işi: ${fresh.map((k) => S().rooms.find((x) => x.id === k.roomId)?.code).join(", ") || "yok"}`);
    for (const k of fresh) expect(k.roomId).not.toBe(target!.roomId);
    assertInvariants("odada");

    // Bayrak bitmeden saat ilerlerse (greedy, API yok) oda yine aday olmaz.
    S().settings.llmEnabled = false;
    const mid = Math.min(flag.until - 5, S().simNow + 30);
    const r2 = advanceTo(S(), mid);
    if (!r2.ok) throw new Error(r2.error);
    await runCoordinator(r2.events);
    expect(openTaskOf(target!.roomId)).toBeUndefined();
  });

  it("acil not (kahve döküldü): oda adaylarda en üste çıkar ve atanır", async () => {
    freshState(true);
    const r = advanceTo(S(), T("09:00"));
    if (!r.ok) throw new Error(r.error);
    // Normalde sabah planında atanmayacak bir oda seç: tek sakinli, durumu UNKNOWN olan ofis
    // (AVAILABLE adaylar varken UNKNOWN odalar atanmaz). Yoksa en düşük skorlu AVAILABLE ofis.
    const base = buildPerception(S());
    const single = (roomId: string) => S().users.filter((u) => u.role === "academic" && u.roomIds.includes(roomId)).length === 1;
    const offices = base.candidates.filter((c) => c.type === "office" && single(c.roomId));
    const pick = offices.find((c) => c.status === "UNKNOWN") ?? [...offices].reverse().find((c) => c.status === "AVAILABLE");
    expect(pick, "uygun bir ofis adayı olmalı").toBeTruthy();
    const occupant = S().users.find((u) => u.role === "academic" && u.roomIds.includes(pick!.roomId))!;
    const st = applyStatus(S(), {
      userId: occupant.id, source: "nl",
      items: [{ status: "CLEAN_OK", from: S().simNow, until: T("18:00") }],
      note: { text: "Kahve döküldü, masanın altı ıslak.", taskType: "normal", urgent: true },
    });
    if (!st.ok) throw new Error(st.error);
    const p = buildPerception(S());
    const c = p.candidates.find((x) => x.roomId === pick!.roomId)!;
    expect(c.urgent).toBe(true);
    expect(c.status).toBe("AVAILABLE");
    expect(c.score, `acil oda skoru (${c.score}) taban skordan (${pick!.score}) yüksek olmalı`).toBeGreaterThan(pick!.score);
    console.log(`    acil oda ${c.code} (${pick!.status}): skor ${pick!.score} → ${c.score} (sıra ${p.candidates.indexOf(c) + 1}/${p.candidates.length})`);
    expect(p.candidates.indexOf(c), "acil oda adaylarda ilk sırada olmalı").toBe(0);

    const log = await runCoordinator([...r.events, st.event]);
    printLog(log);
    expect(log?.mode).toBe("llm");
    const t = openTaskOf(pick!.roomId);
    expect(t, `acil oda ${c.code} atanmalı`).toBeTruthy();
    // Hocanın notu talimata kod tarafından eklenir.
    expect(t!.instructions).toMatch(/kahve|döküldü|ıslak/i);
    assertInvariants("acil");
  });

  it("tek seferlik plan modu (agentMode=single) yapılandırılmış çıktıyla atama yapar", async () => {
    freshState(true);
    S().settings.agentMode = "single";
    const log = await jumpAndRun("09:00");
    printLog(log);
    expect(log).not.toBeNull();
    expect(log!.mode).toBe("single");
    expect(log!.error).toBeNull();
    expect(log!.actions.filter((a) => a.tool === "assign_task").length).toBeGreaterThanOrEqual(1);
    for (const k of openTasks()) expect(["single", "fallback"]).toContain(k.createdBy);
    assertLogShape(log!);
    assertInvariants("single");
  });

  it("geçersiz anahtar → yedek algoritma devralır (mode=fallback, hata 401), atamalar yine yapılır", async () => {
    freshState(true);
    const restore = withInvalidKey();
    let log: AgentLog | null = null;
    try {
      expect(llmConfigured()).toBe(true);
      log = await jumpAndRun("09:00");
    } finally {
      restore();
    }
    printLog(log);
    expect(log).not.toBeNull();
    expect(log!.mode).toBe("fallback");
    expect(log!.error).toMatch(/401/);
    expect(log!.actions.filter((a) => a.tool === "assign_task").length).toBeGreaterThanOrEqual(1);
    for (const k of openTasks()) expect(k.createdBy).toBe("fallback");
    expect(log!.summary).toMatch(/^Yedek algoritma devraldı/);
    assertInvariants("fallback");
  });
});
