// Başsız senaryo (IMPLEMENTATION §6): arayüz olmadan lib fonksiyonlarıyla demo akışını koşturur ve değişmezleri denetler.
//   npx tsx scripts/scenario.ts                               → greedy (llmEnabled:false), deterministik
//   npx tsx --env-file=.env.local scripts/scenario.ts --llm   → gerçek ajan
import type { AgentEvent, AgentLog, ManualStatus } from "../lib/types";
import { at, fmtHHMM } from "../lib/time";
import { getState, resetState } from "../lib/store";
import { roomAvailability } from "../lib/availability";
import { MAX_QUEUE } from "../lib/rules";
import { applyStatus, createTask, transition } from "../lib/tasks";
import { advanceTo } from "../lib/clock";
import { computeMetrics } from "../lib/snapshot";
import { runCoordinator, strictSchemaIssues, toolJsonSchemas } from "../lib/agent";
import { emit, flushNow } from "../lib/events";
import { buildPerception, perceptionForLLM, type Candidate } from "../lib/scoring";
import { generateSummary, verifyNumbers } from "../lib/summary";
import { buildParseNote, parseStatusText, validateParse, type ParseResult } from "../lib/parse";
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
  for (const k of open.filter((k) => k.status === "in_progress" && k.startedAt !== null)) {
    // Bir DND/SKIP başladıktan SONRA temizliğe başlanmış olmamalı.
    const occ = s.users.filter((u) => u.role === "academic" && u.roomIds.includes(k.roomId));
    const bad = s.overrides.find((o) => occ.some((u) => u.id === o.userId) && o.status !== "CLEAN_OK" && o.from <= k.startedAt! && k.startedAt! < o.until && o.createdAt <= k.startedAt!);
    check(!bad, `[${label}] ${codeOf(k.roomId)} DND/SKIP sırasında başlatılmış (in_progress)`);
  }
  checkNames(label);
  const perRoom = new Map<string, number>();
  for (const k of open) perRoom.set(k.roomId, (perRoom.get(k.roomId) ?? 0) + 1);
  for (const [r, n] of perRoom) check(n <= 1, `[${label}] ${codeOf(r)} odasında ${n} açık görev`);
  const perStaff = new Map<string, number>();
  for (const k of open) if (k.staffId) perStaff.set(k.staffId, (perStaff.get(k.staffId) ?? 0) + 1);
  for (const [st, n] of perStaff) check(n <= MAX_QUEUE, `[${label}] ${nameOf(st)} ${n} açık göreve sahip`);
}

/** Akademisyen adı (tam ad ya da soyad) görev metinlerinde ve personel bildirimlerinde geçmemeli. */
function checkNames(label: string) {
  const s = S();
  const tokens = s.users
    .filter((u) => u.role === "academic")
    .flatMap((u) => [u.name, u.name.split(/\s+/).pop()!])
    .filter((x) => x.length >= 3);
  const staffIds = new Set(s.users.filter((u) => u.role === "staff").map((u) => u.id));
  const texts = [
    ...s.tasks.flatMap((k) => [k.reason, k.instructions]),
    ...s.notifications.filter((n) => staffIds.has(n.userId)).map((n) => n.text),
  ];
  for (const txt of texts) {
    const hit = tokens.find((n) => txt.toLocaleLowerCase("tr").includes(n.toLocaleLowerCase("tr")));
    check(!hit, `[${label}] personel metninde hoca adı (${hit}): ${txt}`);
    check(!/ders programına göre/i.test(txt), `[${label}] personel metninde ders programı atfı: ${txt}`);
  }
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

/** /api/status ile aynı yol: tasks.applyStatus. */
function setStatus(userId: string, items: { status: ManualStatus; from: number; until: number }[], note: { text: string; taskType: "light" | "normal" | "deep" | null; urgent: boolean } | null): AgentEvent {
  const r = applyStatus(S(), { userId, source: "nl", items, note });
  check(r.ok, `applyStatus: ${r.ok ? "" : r.error}`);
  if (!r.ok) throw new Error(r.error);
  return r.event;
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

// ---------------------------------------------------------------- ön denetimler (LLM'siz)

function preflight() {
  console.log("\n== Ön denetim: strict araç şemaları");
  for (const { name, schema } of toolJsonSchemas(resetState())) {
    const issues = strictSchemaIssues(schema);
    check(issues.length === 0, `${name} şeması strict değil: ${issues.join("; ")}`);
    console.log(`  ${name}: ${issues.length ? issues.join("; ") : "ok"}`);
  }

  console.log("\n== Ön denetim: validateParse");
  const now = at(0, "09:10");
  const mk = (intervals: ParseResult["intervals"], extra: Partial<ParseResult> = {}): ParseResult => ({
    intervals, staff_note: null, task_type: "normal", urgent: false, summary_tr: "", needs_clarification: null, ...extra,
  });
  const v = validateParse(
    mk([
      { date: "2026-12-02", start: "09:00", end: "24:59", status: "DND" },     // geçersiz saat
      { date: "2026-11-32", start: "10:00", end: "11:00", status: "DND" },     // geçersiz tarih
      { date: "2026-12-02", start: "24:00", end: "24:00", status: "DND" },     // 24:00 yalnızca bitiş
      { date: "2026-12-02", start: "08:00", end: "09:15", status: "CLEAN_OK" }, // kırpılınca 5 dk → atılır
      { date: "2026-12-03", start: "08:00", end: "18:00", status: "SKIP" },     // yarın: "O gün gerek yok"
      { date: "2026-12-02", start: "17:00", end: "24:00", status: "DND" },      // 24:00 bitiş geçerli
    ]),
    now,
  );
  console.log(`  ${v.items.map((i) => i.label).join(" | ")}\n  uyarılar: ${v.warnings.join(" | ")}`);
  check(v.items.length === 2, `validateParse 2 aralık bırakmalı (${v.items.length})`);
  check(v.items.some((i) => i.label.includes("O gün gerek yok")), "yarınki SKIP etiketi 'O gün gerek yok'");
  check(v.items.some((i) => i.label.includes("24:00")), "24:00 bitişi kabul");
  check(buildParseNote(mk([])) === null, "bilgisiz not null");
  const n1 = buildParseNote(mk([], { urgent: true }));
  check(n1 !== null && n1.text === "" && n1.urgent, "metinsiz acil not korunur");
  check(buildParseNote(mk([], { task_type: "light" }))?.taskType === "light", "metinsiz light notu korunur");

  console.log("\n== Ön denetim: özet sayı doğrulaması");
  check(verifyNumbers(["Kapsama %50."], { a: 50 }), "verifyNumbers: bilinen sayı");
  check(!verifyNumbers(["Kapsama %51."], { a: 50 }), "verifyNumbers: uydurma sayı");

  console.log("\n== Ön denetim: sıfırlama sırasında ajan (generation)");
  const old = resetState();
  old.settings.llmEnabled = false;
  return (async () => {
    const r = await runCoordinator([{ type: "manual", at: old.simNow, text: "test" }], { tamper: () => void resetState() });
    check(r === null, "sıfırlanan durumda ajan günlüğe yazmamalı");
    check(old.agentLogs.length === 0 && old.tasks.every((k) => k.status === "planned" && k.createdBy === "system") && !getState().tasks.some((k) => k.status === "assigned"), "bayat çalıştırma hiçbir atama uygulamamalı");
    // events: sıfırlamadan önce kuyruğa giren olay yeni durumu tetiklememeli
    emit({ type: "manual", at: getState().simNow, text: "eski olay" });
    const fresh = resetState();
    await flushNow();
    check(fresh.agentLogs.length === 0, "sıfırlamadan önceki olay yeni durumda çalışmamalı");
  })();
}

// ---------------------------------------------------------------- senaryo

async function main() {
  console.log(`KapıKolu senaryo — mod: ${USE_LLM ? "LLM" : "greedy"}${USE_LLM && !llmConfigured() ? " (ANTHROPIC_API_KEY yok → yedek)" : ""}`);
  await preflight();

  // 0. Sıfırla
  const s0 = resetState();
  s0.settings.llmEnabled = USE_LLM;
  console.log(`\n== 0. Sıfırla (${fmtHHMM(s0.simNow)})`);
  check(s0.simNow === at(0, "08:45"), "başlangıç 08:45");
  check(roomAvailability(s0, room("A-220").id, s0.simNow).status === "NOT_NOW", "A-220 (ortak oda, bir DND) NOT_NOW");
  check(s0.tasks.length === 0, "başta görev yok");

  // 1. 09:00 sabah planı
  await jump("09:00");
  for (const c of ["A-101", "A-104", "A-203"]) expect(openTask(c), `09:00'da ${c} atanmalı`);
  for (const c of ["A-214", "A-106", "A-220"]) check(!openTask(c), `${c} (DND/kural) görev almamalı`);
  const hakanNote = S().notifications.find((n) => n.userId === "u-hakan" && n.kind === "suggest_slot");
  expect(hakanNote, "Hakan'a yarın için zaman önerisi");
  if (hakanNote) {
    console.log(`  Hakan'a bildirim: "${hakanNote.text}" payload=${JSON.stringify(hakanNote.payload)}`);
    const pl = hakanNote.payload as { date: string; start: string; end: string };
    expect(pl.date === "2026-12-03" && pl.start === "09:00" && pl.end === "10:50", "öneri yarınki ders penceresi (09:00-10:50)");
  }
  const llmView = JSON.stringify(perceptionForLLM(buildPerception(S())));
  const names = S().users.filter((u) => u.role === "academic").map((u) => u.name);
  check(!names.some((n) => llmView.includes(n)), "LLM algılamasında akademisyen adı yok");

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
      note = pr.note;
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
  expect(sim.length >= 3, "sabah görevleri simülasyonla bitmiş olmalı");
  const b104 = roomAvailability(S(), room("B-104").id, S().simNow);
  check(b104.status === "AVAILABLE" && b104.windowEnd === at(0, "11:30"), "B-104 AVAILABLE, pencere 11:30'a kadar");
  expect(openTask("B-104")?.staffId === "s-ali", "B-104 → Ali");
  expect(openTask("A-212")?.staffId === "s-fatma", "A-212 → Fatma");
  expect(openTask("A-120") || room("A-120").lastCleanedAt! >= at(0, "00:00"), "A-120 10:50'ye kadar atanmış/temizlenmiş olmalı");
  console.log(`  B-104 gerekçe: ${openTask("B-104")?.reason ?? "-"}`);

  // 4. Fatma: A-212 → Odada
  console.log("\n== 4. Fatma: A-212 → Odada");
  const fatmaOpen = S().tasks.filter((k) => k.staffId === "s-fatma" && (k.status === "assigned" || k.status === "in_progress"));
  expect(fatmaOpen.length <= 1, `Odada öncesi Fatma'nın en fazla 1 açık görevi olmalı (${fatmaOpen.length})`);
  const fatmaBefore = fatmaOpen.map((k) => k.id);
  const a212Av = roomAvailability(S(), room("A-212").id, S().simNow);
  const ev4 = doTransition("A-212", "occupied");
  const a212After = roomAvailability(S(), room("A-212").id, S().simNow);
  check(a212After.status === "NOT_NOW", "A-212 NOT_NOW (odada)");
  const flag = S().flags.filter((f) => f.roomId === room("A-212").id).pop();
  const expUntil = Math.max(S().simNow + 60, a212Av.status === "AVAILABLE" && a212Av.windowEnd !== null ? a212Av.windowEnd : 0);
  check(flag?.until === expUntil, `A-212 bayrağı max(t+60, pencere sonu) = ${fmtHHMM(expUntil)} (${flag ? fmtHHMM(flag.until) : "-"})`);
  if (ev4) {
    check(ev4.text.includes("personel hocayı odada buldu"), "tetikleyici metni");
    await step("odada", [ev4]);
  }
  const fatmaNew = S().tasks.filter((k) => k.staffId === "s-fatma" && k.status === "assigned" && !fatmaBefore.includes(k.id));
  expect(fatmaNew.length > 0, "Fatma'ya yeni oda verilmeli");
  for (const k of fatmaNew) {
    const r = S().rooms.find((x) => x.id === k.roomId)!;
    expect(roomAvailability(S(), k.roomId, S().simNow).status === "AVAILABLE", `Fatma'nın yeni görevi (${r.code}) AVAILABLE olmalı`);
    expect(!k.instructions.includes("kapıyı çal"), `Fatma'nın yeni görevinde 'Önce kapıyı çalın' olmamalı (${r.code})`);
    expect(r.floor === 2, `Fatma'nın yeni görevi 2. katta olmalı (${r.code})`);
  }
  console.log(`  Fatma'nın yeni görevi: ${fatmaNew.map((k) => `${codeOf(k.roomId)} (${k.instructions} | ${k.reason})`).join(", ") || "-"}`);

  // 5. Ali: Başladım → +15 → Bitti
  console.log("\n== 5. Ali: B-104 Başladım → +15 dk → Bitti");
  const covBefore = computeMetrics(S()).coveragePct;
  const ev5a = doTransition("B-104", "start");
  if (ev5a) await step("başladı", [ev5a]);
  S().settings.autoCompleteOnJump = false; // Ali'nin görevi elle bitsin
  await jump("11:05");
  S().settings.autoCompleteOnJump = true;
  const nBefore = S().notifications.length;
  const ev5b = doTransition("B-104", "done");
  const cleanedNotes = S().notifications.slice(nBefore).filter((n) => n.kind === "room_cleaned");
  check(["s-fatma", "s-zeynep"].every((id) => cleanedNotes.some((n) => n.userId === id)), "room_cleaned bildirimi diğer personele gitmeli");
  check(!cleanedNotes.some((n) => n.userId === "s-ali"), "room_cleaned bitiren personele gitmemeli");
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
  const sumText = [sum.summary.baslik, sum.summary.ozet, ...sum.summary.oneriler].join(" ");
  check(!S().users.some((u) => u.role !== "admin" && sumText.includes(u.name)), "özette kişi adı yok");

  // 7. LLM kapalı → 13:00
  S().settings.llmEnabled = false;
  const log7 = await jump("13:00");
  check(!log7 || log7.mode === "fallback" || log7.mode === "none", "LLM kapalıyken mod fallback/none");

  // 8. LLM açık (senaryo moduna göre) → 15:00
  S().settings.llmEnabled = USE_LLM;
  const a205Planned = S().tasks.find((k) => k.roomId === room("A-205").id && k.status === "planned");
  await jump("14:40");
  check(!a205Planned || a205Planned.status === "planned" || (a205Planned.assignedAt ?? 0) >= at(0, "14:30"), "A-205 planlı görevi 15:00'ten çok önce atanmamalı");
  check(!S().tasks.some((k) => k.roomId === room("A-205").id && k.status === "done" && (k.doneAt ?? 0) < at(0, "15:00")), "A-205 15:00'ten önce bitmiş görünmemeli");
  await jump("15:00");
  const a205 = openTask("A-205");
  expect(a205, "15:00'te A-205 atanmalı");
  if (a205) {
    console.log(`  A-205 → ${nameOf(a205.staffId)}: ${a205.instructions}`);
    check(a205.instructions.includes("Kâğıtlara dokunmayın"), "A-205 talimatında 'Kâğıtlara dokunmayın'");
    check((a205.assignedAt ?? 0) >= at(0, "14:30"), `A-205 assignedAt (${fmtHHMM(a205.assignedAt ?? 0)}) planlı saate yakın olmalı`);
  }
  await jump("15:45");
  const a205done = S().tasks.find((k) => k.roomId === room("A-205").id && k.status === "done");
  if (a205done) {
    console.log(`  A-205 bitti: ${fmtHHMM(a205done.doneAt!)} (atama ${fmtHHMM(a205done.assignedAt ?? 0)})`);
    check(a205done.doneAt! >= at(0, "15:00") && a205done.doneAt! > (a205done.assignedAt ?? 0), "A-205 15:00'ten sonra ve atamadan sonra bitmeli");
  }

  // Genel: emoji
  for (const txt of S().tasks.flatMap((k) => [k.reason, k.instructions]))
    check(!/\p{Extended_Pictographic}/u.test(txt), `görev metninde emoji: ${txt}`);
  invariants("son");

  const m = computeMetrics(S());
  console.log(`\n== Metrikler: ${JSON.stringify(m)}`);
  console.log(`== Ajan günlüğü: ${S().agentLogs.length} kayıt (modlar: ${[...new Set(S().agentLogs.map((l) => l.mode))].join(", ")}); algılama adayları şimdi: ${buildPerception(S()).candidates.map((c) => `${c.code}:${c.score}`).join(" ") || "-"}`);

  // 9. Oynat: 10:50'den 11:40'a 5'er dakika; B-104 iptal edilmemeli
  console.log("\n== 9. Oynat (+5 dk adımlar, 10:50 → 11:40)");
  const s9 = resetState();
  s9.settings.llmEnabled = USE_LLM;
  await jump("09:00");
  await jump("10:50");
  const b104Task = openTask("B-104");
  expect(b104Task, "10:50'de B-104 görevi");
  for (let tt = at(0, "10:55"); tt <= at(0, "11:40"); tt += 5) {
    const r = advanceTo(S(), tt);
    if (!r.ok) throw new Error(r.error);
    if (r.events.length) {
      const log = await runCoordinator(r.events);
      if (log && (log.actions.length || log.rejected.length || log.systemActions.length)) {
        process.stdout.write(`  ${fmtHHMM(tt)} `);
        printLog(log);
      }
    }
    invariants(`oynat ${fmtHHMM(tt)}`);
    if (b104Task) check(b104Task.status !== "cancelled", `${fmtHHMM(tt)}: B-104 görevi iptal edilmemeli`);
  }
  if (b104Task) {
    console.log(`  B-104: ${b104Task.status}${b104Task.doneAt ? ` (${fmtHHMM(b104Task.doneAt)})` : ""}`);
    expect(b104Task.status === "done", "B-104 simülasyonla bitmeli");
  }

  console.log(`\n${failures === 0 ? "SENARYO GEÇTİ" : "SENARYO BAŞARISIZ"} (${checks - failures}/${checks} denetim)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
