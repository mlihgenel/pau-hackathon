// Başsız senaryo (IMPLEMENTATION §6): arayüz olmadan lib fonksiyonlarıyla demo akışını koşturur ve değişmezleri denetler.
//   npx tsx scripts/scenario.ts                               → greedy (llmEnabled:false), deterministik
//   npx tsx --env-file=.env.local scripts/scenario.ts --llm   → gerçek ajan
import type { AgentEvent, AgentLog, ManualStatus, StatusOverride } from "../lib/types";
import { at, endOfDay, fmtHHMM } from "../lib/time";
import { getState, nextId, resetState } from "../lib/store";
import { roomAvailability } from "../lib/availability";
import { MAX_QUEUE } from "../lib/rules";
import { createTask, revalidateOpenTasks, syncPlannedTasks, transition } from "../lib/tasks";
import { advanceTo } from "../lib/clock";
import { computeMetrics } from "../lib/snapshot";
import { runCoordinator } from "../lib/agent";
import { buildPerception, type Candidate } from "../lib/scoring";
import { generateSummary } from "../lib/summary";
import { parseStatusText } from "../lib/parse";
import { llmConfigured } from "../lib/llm";

const USE_LLM = process.argv.includes("--llm");
const GREEDY = !USE_LLM;
let failures = 0;
let checks = 0;

// ---------------------------------------------------------------- yardımcılar

function check(cond: unknown, msg: string) {
  checks++;
  if (cond) return;
  failures++;
  console.log(`  !! BAŞARISIZ: ${msg}`);
}
/** Greedy modda kesin beklenti; LLM modunda yalnızca bilgi. */
function expect(cond: unknown, msg: string) {
  if (GREEDY) check(cond, msg);
  else if (!cond) console.log(`  (bilgi) beklenmedi: ${msg}`);
}

const S = () => getState();
const room = (code: string) => {
  const r = S().rooms.find((x) => x.code === code);
  if (!r) throw new Error(`oda yok: ${code}`);
  return r;
};
const nameOf = (id: string | null) => S().users.find((u) => u.id === id)?.name ?? id ?? "-";
const codeOf = (id: string) => S().rooms.find((r) => r.id === id)?.code ?? id;
const openTask = (code: string) =>
  S().tasks.find((k) => k.roomId === room(code).id && (k.status === "assigned" || k.status === "in_progress"));

function invariants(label: string) {
  const s = S();
  const open = s.tasks.filter((k) => k.status === "assigned" || k.status === "in_progress");
  for (const k of open.filter((k) => k.status === "assigned")) {
    const av = roomAvailability(s, k.roomId, s.simNow);
    check(av.status !== "NOT_NOW" && av.status !== "SKIP", `[${label}] ${codeOf(k.roomId)} ${av.status} iken açık görev var`);
  }
  const perRoom = new Map<string, number>();
  for (const k of open) perRoom.set(k.roomId, (perRoom.get(k.roomId) ?? 0) + 1);
  for (const [r, n] of perRoom) check(n <= 1, `[${label}] ${codeOf(r)} odasında ${n} açık görev`);
  const perStaff = new Map<string, number>();
  for (const k of open) if (k.staffId) perStaff.set(k.staffId, (perStaff.get(k.staffId) ?? 0) + 1);
  for (const [st, n] of perStaff) check(n <= MAX_QUEUE, `[${label}] ${nameOf(st)} ${n} açık göreve sahip`);
}

function printLog(log: AgentLog | null) {
  if (!log) {
    console.log("  ajan: iş yok, günlüğe yazılmadı");
    return;
  }
  console.log(`  ajan [${fmtHHMM(log.ts)}] mod=${log.mode} ${log.durationMs}ms  tetik: ${log.trigger.slice(0, 140)}`);
  for (const a of log.systemActions) console.log(`    sys ${a}`);
  for (const a of log.actions) {
    const i = a.input as Record<string, unknown>;
    const extra = a.tool === "assign_task" ? `  | ${i.task_type} | ${i.reason}` : "";
    console.log(`    +   ${a.tool}: ${a.result}${extra}`);
  }
  for (const a of log.rejected) console.log(`    x   ${a.tool}: ${a.result}`);
  if (log.error) console.log(`    err ${log.error}`);
  console.log(`    ozet: ${log.summary}`);
}

async function step(title: string, events: AgentEvent[]) {
  const log = await runCoordinator(events);
  printLog(log);
  invariants(title);
  return log;
}

async function jump(hhmm: string) {
  const r = advanceTo(S(), at(0, hhmm));
  if (!r.ok) throw new Error(r.error);
  console.log(`\n== Saat ${hhmm} (${r.events.length} olay${r.systemActions.length ? `, ${r.systemActions.length} sistem eylemi` : ""})`);
  return step(`saat ${hhmm}`, r.events);
}

/** /api/status'un yaptığını taklit eder: override + not yazar, planlı görevleri senkronlar. */
function setStatus(userId: string, items: { status: ManualStatus; from: number; until: number }[], note: { text: string; taskType: "light" | "normal" | "deep" | null; urgent: boolean } | null): AgentEvent {
  const s = S();
  const t = s.simNow;
  const user = s.users.find((u) => u.id === userId)!;
  s.overrides = s.overrides.filter((o) => !(o.userId === user.id && items.some((i) => i.from <= o.from && o.until <= i.until)));
  for (const i of items) {
    const o: StatusOverride = { id: nextId(s, "o"), userId, status: i.status, from: i.from, until: i.until, source: "nl", createdAt: t };
    s.overrides.push(o);
  }
  if (note) {
    const until = items.length ? Math.max(...items.map((i) => i.until)) : endOfDay(t);
    s.notes.push({ id: nextId(s, "note"), userId, roomId: user.roomIds[0], text: note.text, from: t, until, taskType: note.taskType, urgent: note.urgent });
  }
  const sys = [...syncPlannedTasks(s, t), ...revalidateOpenTasks(s, t)];
  const text = `${user.name} durumunu güncelledi${sys.length ? ` (${sys.join("; ")})` : ""}`;
  return { type: "status_changed", at: t, text };
}

function doTransition(code: string, action: "start" | "done" | "occupied" | "blocked"): AgentEvent | null {
  const k = openTask(code);
  check(k, `${code} için açık görev bekleniyordu (${action})`);
  if (!k) return null;
  const r = transition(S(), k.id, action, k.staffId!, S().simNow);
  check(r.ok, `${code} ${action} geçişi: ${r.ok ? "" : r.message}`);
  console.log(`  ${nameOf(k.staffId)}: ${code} → ${action} (${r.message})`);
  return r.ok && r.event ? r.event : null;
}

// ---------------------------------------------------------------- senaryo

async function main() {
  console.log(`KapıKolu senaryo — mod: ${USE_LLM ? "LLM" : "greedy"}${USE_LLM && !llmConfigured() ? " (ANTHROPIC_API_KEY yok → yedek)" : ""}`);

  // 0. Sıfırla
  const s0 = resetState();
  s0.settings.llmEnabled = USE_LLM;
  console.log(`\n== 0. Sıfırla (${fmtHHMM(s0.simNow)})`);
  check(s0.simNow === at(0, "08:45"), "başlangıç 08:45");
  check(roomAvailability(s0, room("A-220").id, s0.simNow).status === "NOT_NOW", "A-220 (ortak oda, bir DND) NOT_NOW");
  check(s0.tasks.length === 0, "başta görev yok");

  // 1. 09:00 sabah planı
  await jump("09:00");
  for (const c of ["A-101", "A-104", "A-203", "A-120"]) expect(openTask(c), `09:00'da ${c} atanmalı`);
  for (const c of ["A-214", "A-106", "A-220"]) check(!openTask(c), `${c} (DND/kural) görev almamalı`);
  const hakanNote = S().notifications.find((n) => n.userId === "u-hakan" && n.kind === "suggest_slot");
  expect(hakanNote, "Hakan'a 'Yarın 12:00-13:00 uygun mu?' önerisi");
  if (hakanNote) console.log(`  Hakan'a bildirim: "${hakanNote.text}" payload=${JSON.stringify(hakanNote.payload)}`);

  // 2. +15 dk, Ayşe metni
  await jump("09:15");
  console.log("\n== 2. Ayşe: 'Bugün 13'e kadar sınav okuyorum, rahatsız etmeyin. 15'te dersim var, o zaman temizlensin. Kâğıtlara dokunmasınlar.'");
  let items: { status: ManualStatus; from: number; until: number }[] = [
    { status: "DND", from: S().simNow, until: at(0, "13:00") },
    { status: "CLEAN_OK", from: at(0, "15:00"), until: at(0, "16:50") },
  ];
  let note: { text: string; taskType: "light" | "normal" | "deep" | null; urgent: boolean } | null = { text: "Kâğıtlara dokunmayın.", taskType: "normal", urgent: false };
  if (USE_LLM && llmConfigured()) {
    const pr = await parseStatusText(S(), "u-ayse", "Bugün 13'e kadar sınav okuyorum, rahatsız etmeyin. 15'te dersim var, o zaman temizlensin. Kâğıtlara dokunmasınlar.");
    if (pr.ok) {
      console.log(`  parse: ${pr.result.summary_tr}`);
      for (const i of pr.items) console.log(`    ${i.label}`);
      if (pr.warnings.length) console.log(`    uyarılar: ${pr.warnings.join(" | ")}`);
      items = pr.items.map(({ status, from, until }) => ({ status, from, until }));
      note = pr.result.staff_note ? { text: pr.result.staff_note, taskType: pr.result.task_type, urgent: pr.result.urgent } : null;
    } else console.log(`  parse hatası: ${pr.error} → elle girilen aralıklar kullanılıyor`);
  }
  const ev2 = setStatus("u-ayse", items, note);
  console.log(`  ${ev2.text}`);
  check(roomAvailability(S(), room("A-205").id, S().simNow).status === "NOT_NOW", "A-205 NOT_NOW (DND)");
  const planned = S().tasks.find((k) => k.roomId === room("A-205").id && k.status === "planned");
  check(planned && planned.scheduledFor === at(0, "15:00"), "A-205 için 15:00 planlı görev");
  check(planned?.instructions.includes("Kâğıtlara dokunmayın"), "planlı görev talimatında not var");
  await step("Ayşe durumu", [ev2]);

  // Kural denetimi (elle): DND'deki A-205'e doğrudan atama
  const manual = createTask(S(), { roomId: room("A-205").id, staffId: "s-fatma", taskType: "normal", priority: 99, instructions: "Test", reason: "Test" }, "manual");
  check(!manual.ok && manual.code === "ROOM_NOT_AVAILABLE", "DND odasına elle atama ROOM_NOT_AVAILABLE ile reddedilmeli");
  console.log(`  kural testi (elle): ${manual.ok ? "KABUL (hata!)" : `${manual.code}: ${manual.message}`}`);

  // Kural denetimi (ajan yolu): algılamaya sahte A-205 adayı eklenir
  const fake: Candidate = (() => {
    const r = room("A-205");
    return {
      roomId: r.id, code: r.code, type: r.type, floor: r.floor, x: r.x, y: r.y, status: "AVAILABLE", why: "SAHTE ADAY (test)",
      publicLabel: "", windowEnd: at(0, "13:00"), minutesLeft: 225, score: 100, breakdown: [{ label: "Test", points: 100 }],
      notes: [], urgent: false, suggestedType: "normal", plannedTaskId: null,
    };
  })();
  const tamperLog = await runCoordinator([{ type: "manual", at: S().simNow, text: "Kural testi: sahte A-205 adayı" }], {
    tamper: (p) => {
      p.candidates = GREEDY ? [fake] : [fake, ...p.candidates];
      if (GREEDY) p.overdue = [];
      // Greedy'de sahte adayı alabilecek boş bir kapasite olsun diye Fatma'nın görev sayısını algılamada sıfırla.
      if (GREEDY) for (const st of p.staff) if (st.id === "s-fatma") st.openTasks = 0;
    },
  });
  printLog(tamperLog);
  check(tamperLog?.rejected.some((r) => r.result.startsWith("ROOM_NOT_AVAILABLE")) || (!GREEDY && !tamperLog?.actions.some((a) => (a.input as { room_id?: string }).room_id === room("A-205").id)), "ajan yolu: A-205 ataması reddedilmeli");
  check(!openTask("A-205"), "A-205'te açık görev yok");
  invariants("kural testi");

  // 3. 10:50
  await jump("10:50");
  const sim = S().tasks.filter((k) => k.simulated);
  console.log(`  simülasyonla biten: ${sim.map((k) => codeOf(k.roomId)).join(", ") || "-"}`);
  expect(sim.length >= 4, "sabah görevleri simülasyonla bitmiş olmalı");
  const b104 = roomAvailability(S(), room("B-104").id, S().simNow);
  check(b104.status === "AVAILABLE" && b104.windowEnd === at(0, "11:30"), "B-104 AVAILABLE, pencere 11:30'a kadar");
  expect(openTask("B-104")?.staffId === "s-ali", "B-104 → Ali");
  expect(openTask("A-212")?.staffId === "s-fatma", "A-212 → Fatma");
  console.log(`  B-104 gerekçe: ${openTask("B-104")?.reason ?? "-"}`);

  // 4. Fatma: A-212 → Odada
  console.log("\n== 4. Fatma: A-212 → Odada");
  const fatmaBefore = S().tasks.filter((k) => k.staffId === "s-fatma" && k.status === "assigned").map((k) => k.id);
  const ev4 = doTransition("A-212", "occupied");
  check(roomAvailability(S(), room("A-212").id, S().simNow).status === "NOT_NOW", "A-212 NOT_NOW (60 dk)");
  if (ev4) {
    check(ev4.text.includes("personel hocayı odada buldu"), "tetikleyici metni");
    await step("odada", [ev4]);
  }
  const fatmaNew = S().tasks.filter((k) => k.staffId === "s-fatma" && k.status === "assigned" && !fatmaBefore.includes(k.id));
  expect(fatmaNew.length > 0, "Fatma'ya yeni oda verilmeli");
  console.log(`  Fatma'nın yeni görevi: ${fatmaNew.map((k) => `${codeOf(k.roomId)} (${k.instructions})`).join(", ") || "-"}`);

  // 5. Ali: Başladım → +15 → Bitti
  console.log("\n== 5. Ali: B-104 Başladım → +15 dk → Bitti");
  const covBefore = computeMetrics(S()).coveragePct;
  const ev5a = doTransition("B-104", "start");
  if (ev5a) await step("başladı", [ev5a]);
  S().settings.autoCompleteOnJump = false; // Ali'nin görevi elle bitsin
  await jump("11:05");
  S().settings.autoCompleteOnJump = true;
  const ev5b = doTransition("B-104", "done");
  if (ev5b) await step("bitti", [ev5b]);
  const b = room("B-104");
  check(b.lastCleanedAt === at(0, "11:05") && b.lastCleanedBy === "s-ali", "B-104 temizlendi 11:05, Ali");
  const covAfter = computeMetrics(S()).coveragePct;
  console.log(`  kapsama: %${covBefore} → %${covAfter}`);
  check(covAfter > covBefore, "kapsama yüzdesi artmalı");

  // 6. Yönetici özeti
  console.log("\n== 6. AI günlük özeti");
  const sum = await generateSummary(S());
  console.log(`  mod=${sum.mode} verified=${sum.verified}${sum.error ? ` (${sum.error})` : ""}`);
  console.log(`  ${sum.summary.baslik}\n  ${sum.summary.ozet}\n  Öneri: ${sum.summary.oneriler.join(" / ")}`);
  check(sum.verified, "özet sayıları doğrulanmalı");
  check(!/\p{Extended_Pictographic}/u.test(sum.summary.ozet + sum.summary.oneriler.join("")), "özette emoji yok");

  // 7. LLM kapalı → 13:00
  S().settings.llmEnabled = false;
  const log7 = await jump("13:00");
  check(!log7 || log7.mode === "fallback", "LLM kapalıyken mod fallback");

  // 8. LLM açık (senaryo moduna göre) → 15:00
  S().settings.llmEnabled = USE_LLM;
  await jump("15:00");
  const a205 = openTask("A-205");
  expect(a205, "15:00'te A-205 atanmalı");
  if (a205) {
    console.log(`  A-205 → ${nameOf(a205.staffId)}: ${a205.instructions}`);
    check(a205.instructions.includes("Kâğıtlara dokunmayın"), "A-205 talimatında 'Kâğıtlara dokunmayın'");
  }

  // Genel: gizlilik + emoji
  const staffTexts = S().tasks.flatMap((k) => [k.reason, k.instructions]);
  const userNames = S().users.filter((u) => u.role === "academic").map((u) => u.name.split(" ").pop()!);
  for (const txt of staffTexts) {
    check(!/\p{Extended_Pictographic}/u.test(txt), `görev metninde emoji: ${txt}`);
    check(!userNames.some((n) => txt.includes(n)), `görev metninde hoca adı: ${txt}`);
  }

  const m = computeMetrics(S());
  console.log(`\n== Metrikler: ${JSON.stringify(m)}`);
  console.log(`== Ajan günlüğü: ${S().agentLogs.length} kayıt; algılama adayları şimdi: ${buildPerception(S()).candidates.map((c) => `${c.code}:${c.score}`).join(" ") || "-"}`);
  console.log(`\n${failures === 0 ? "SENARYO GEÇTİ" : "SENARYO BAŞARISIZ"} (${checks - failures}/${checks} denetim)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

