// HTTP düzeyinde uçtan uca API testleri (arayüzün ve istemcilerin kullandığı haliyle) + sağlamlık ve "açık kapılar".
//   npx tsx scripts/api-e2e.ts http://localhost:3100
// Yalnızca Node 22 yerleşikleri (fetch). Her grup POST /api/reset ile başlar. Gerçek LLM çağrısı YAPMAZ:
// llmEnabled her sıfırlamadan sonra false yapılır; yalnızca F grubundaki "anahtar yok" denetimleri llmEnabled=true ile koşar
// (sunucu ANTHROPIC_API_KEY olmadan başlatılmalıdır; F1 bunu summary.mode === "template" ile doğrular).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const BASE = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
if (/:3000\b/.test(BASE)) {
  console.error("Port 3000 kullanıcının geliştirme sunucusu; bu betik ona istek göndermez.");
  process.exit(2);
}
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const seed = JSON.parse(readFileSync(path.join(ROOT, "data/seed.json"), "utf8")) as {
  users: { id: string; name: string; role: string; roomIds: string[] }[];
  lectures: { course: string; userId: string; roomId: string }[];
};
const ACADEMICS = seed.users.filter((u) => u.role === "academic");
const STAFF = seed.users.filter((u) => u.role === "staff");
const COURSES = [...new Set(seed.lectures.map((l) => l.course))];

// ---------------------------------------------------------------- küçük yardımcılar

type Res = { status: number; json: any; text: string; ms: number; headers: Headers };
const results: { group: string; name: string; ok: boolean; info: string; soft?: boolean }[] = [];
const openDoors: { name: string; evidence: string }[] = [];
const notes: string[] = [];
let group = "";
const server500s: string[] = [];

async function req(method: string, p: string, body?: unknown, opts: { raw?: string; contentType?: string | null } = {}): Promise<Res> {
  const headers: Record<string, string> = {};
  let payload: string | undefined;
  if (opts.raw !== undefined) payload = opts.raw;
  else if (body !== undefined) payload = JSON.stringify(body);
  const ct = opts.contentType === undefined ? (payload !== undefined ? "application/json" : null) : opts.contentType;
  if (ct) headers["content-type"] = ct;
  const t0 = performance.now();
  const r = await fetch(BASE + p, { method, headers, body: payload });
  const text = await r.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* JSON değil */
  }
  if (r.status >= 500 && !(p === "/api/parse" && r.status === 503)) server500s.push(`${method} ${p} → ${r.status}`);
  return { status: r.status, json, text, ms: Math.round(performance.now() - t0), headers: r.headers };
}
const get = (p: string) => req("GET", p);
const post = (p: string, body?: unknown, opts?: { raw?: string; contentType?: string | null }) => req("POST", p, body, opts);

function check(name: string, ok: unknown, info = "") {
  results.push({ group, name, ok: Boolean(ok), info });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${info ? `  [${info}]` : ""}`);
}
/** Belgelenen davranış (başarısızlık sayılmaz). */
function report(name: string, info: string) {
  results.push({ group, name, ok: true, info, soft: true });
  console.log(`  INFO  ${name}  [${info}]`);
}
function door(name: string, evidence: string) {
  openDoors.push({ name, evidence });
  console.log(`  DOOR  ${name}  [${evidence}]`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hhmm = (t: number) => {
  const m = ((t % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
const at = (day: number, s: string) => day * 1440 + Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

async function state(view?: "staff") {
  const r = await get(view ? "/api/state?view=staff" : "/api/state");
  if (r.status !== 200) throw new Error(`GET /api/state ${r.status}`);
  return r.json;
}

/** Debounce (1.2 sn) + tek uçuş: son mutasyondan sonra ajan bitene ve günlük sayısı durulana kadar bekler. */
async function waitAgent(minMs = 1500, maxMs = 15000) {
  await sleep(minMs);
  const t0 = Date.now();
  let prev = -1;
  let stable = 0;
  while (Date.now() - t0 < maxMs) {
    const s = await state();
    const n = s.agentLogs.length;
    if (!s.agentRunning && n === prev) {
      if (++stable >= 2) return s;
    } else stable = 0;
    prev = n;
    await sleep(250);
  }
  throw new Error("ajan zaman aşımı (agentRunning bitmedi)");
}

async function reset(llm = false) {
  const r = await post("/api/reset");
  if (r.status !== 200) throw new Error(`reset ${r.status}`);
  const st = await post("/api/settings", { llmEnabled: llm });
  if (st.status !== 200) throw new Error(`settings ${st.status}`);
  return r;
}
const clockSet = (time: string) => post("/api/clock", { action: "set", time });
const advance = (minutes: unknown) => post("/api/clock", { action: "advance", minutes });
const setStatus = (b: unknown) => post("/api/status", b);
const act = (id: string, action: string, staffId: string) => post(`/api/tasks/${encodeURIComponent(id)}`, { action, staffId });

const isOpen = (k: any) => k.status === "assigned" || k.status === "in_progress";
const roomByCode = (s: any, code: string) => s.rooms.find((r: any) => r.code === code);
const openTaskOf = (s: any, roomId: string) => s.tasks.find((k: any) => k.roomId === roomId && isOpen(k));

/** GET /api/state'ten görülebilen değişmezler. Hata listesi döner. */
function invariants(s: any): string[] {
  const errs: string[] = [];
  const open = s.tasks.filter(isOpen);
  const perRoom = new Map<string, number>();
  for (const k of open) perRoom.set(k.roomId, (perRoom.get(k.roomId) ?? 0) + 1);
  for (const [r, n] of perRoom) if (n > 1) errs.push(`${r}: ${n} açık görev`);
  const perStaff = new Map<string, number>();
  for (const k of open) if (k.staffId) perStaff.set(k.staffId, (perStaff.get(k.staffId) ?? 0) + 1);
  for (const [st, n] of perStaff) if (n > 2) errs.push(`${st}: ${n} açık görev (MAX_QUEUE 2)`);
  for (const k of open.filter((k: any) => k.status === "assigned")) {
    const room = s.rooms.find((r: any) => r.id === k.roomId);
    if (room && (room.availability.status === "NOT_NOW" || room.availability.status === "SKIP"))
      errs.push(`${room.code}: ${room.availability.status} iken assigned görev ${k.id}`);
  }
  const day = Math.floor(s.simNow / 1440);
  const planned = new Map<string, number>();
  for (const k of s.tasks.filter((k: any) => k.status === "planned" && k.scheduledFor !== null && Math.floor(k.scheduledFor / 1440) === day))
    planned.set(k.roomId, (planned.get(k.roomId) ?? 0) + 1);
  for (const [r, n] of planned) if (n > 1) errs.push(`${r}: bugün için ${n} planlı görev`);
  const ids = new Set<string>();
  for (const k of s.tasks) {
    if (ids.has(k.id)) errs.push(`yinelenen görev kimliği ${k.id}`);
    ids.add(k.id);
  }
  for (const r of s.rooms) {
    const a = r.activeTask;
    if (r.cleanState === "CLEANING" && a?.status !== "in_progress") errs.push(`${r.code}: CLEANING ama aktif görev ${a?.status}`);
  }
  for (const t of s.team) {
    const mine = open.filter((k: any) => k.staffId === t.staffId);
    if ((t.status === "idle") !== (mine.length === 0)) errs.push(`team ${t.staffId}: ${t.status} ama ${mine.length} açık görev`);
  }
  const m = s.metrics;
  if (!(m.coveragePct >= 0 && m.coveragePct <= 100)) errs.push(`coveragePct ${m.coveragePct}`);
  if (m.agentRuns !== m.llmRuns + m.fallbackRuns + s.agentLogs.filter((l: any) => l.mode === "none").length && s.agentLogs.length < 30)
    errs.push(`agentRuns ${m.agentRuns} ≠ llm+fallback+none`);
  return errs;
}

// ---------------------------------------------------------------- A. Sözleşme / şekil

async function groupA() {
  group = "A";
  console.log("\n== A. Sözleşme ve şekil");
  await reset();
  const r = await get("/api/state");
  check("A1 GET /api/state 200", r.status === 200, `HTTP ${r.status}, ${r.ms} ms`);
  const s = r.json;
  const keys = ["simNow", "rooms", "users", "tasks", "lectures", "notes", "overrides", "rules", "feedback", "classroomWindows", "agentLogs", "notifications", "settings", "agentRunning", "metrics", "team"];
  const missing = keys.filter((k) => !(k in s));
  check("A2 Snapshot alanları tam", missing.length === 0, missing.length ? `eksik: ${missing.join(",")}` : `${keys.length} alan`);
  check("A3 simNow = 08:45 (525) sıfırlamadan sonra", s.simNow === 525, `simNow=${s.simNow}`);
  const roomShape = s.rooms.every(
    (x: any) => x.availability && typeof x.availability.status === "string" && "publicLabel" in x.availability && "windowEnd" in x.availability && typeof x.cleanState === "string" && "activeTask" in x && "daysSinceClean" in x,
  );
  check("A4 rooms[].availability/cleanState/activeTask şekli", roomShape, `${s.rooms.length} oda`);
  const avOk = s.rooms.every((x: any) => ["AVAILABLE", "NOT_NOW", "SKIP", "UNKNOWN"].includes(x.availability.status));
  const csOk = s.rooms.every((x: any) => ["CLEAN", "DIRTY", "ASSIGNED", "CLEANING", "SKIPPED"].includes(x.cleanState));
  check("A5 availability.status ve cleanState enum içinde", avOk && csOk);
  const mKeys = ["coveragePct", "cleanedToday", "needToday", "occupiedToday", "overdueOffices", "agentRuns", "llmRuns", "fallbackRuns", "rejectedTotal", "feedbackPositive", "feedbackNegative"];
  check("A6 metrics alanları sayı", mKeys.every((k) => typeof s.metrics[k] === "number"), mKeys.filter((k) => typeof s.metrics[k] !== "number").join(","));
  check("A7 team = personel şeridi", Array.isArray(s.team) && s.team.length === STAFF.length && s.team.every((t: any) => ["idle", "assigned", "in_progress"].includes(t.status)), `${s.team.length} kişi`);
  check("A8 classroomWindows yalnız sınıflar, pencere ≥15 dk, 08:00-18:00",
    s.classroomWindows.length === s.rooms.filter((x: any) => x.type === "classroom").length &&
      s.classroomWindows.every((c: any) => c.windows.every((w: any) => w.end - w.start >= 15 && w.start >= at(0, "08:00") && w.end <= at(0, "18:00"))),
    `${s.classroomWindows.length} sınıf`);
  check("A9 rules/feedback dizi", Array.isArray(s.rules) && Array.isArray(s.feedback), `rules=${s.rules?.length}`);
  check("A10 cache-control: no-store", (r.headers.get("cache-control") ?? "").includes("no-store"), r.headers.get("cache-control") ?? "-");

  // Günlükler yeniden eskiye: üç çalıştırma üret
  await clockSet("09:00");
  await waitAgent();
  await post("/api/agent/run");
  await waitAgent();
  await advance(30);
  const s2 = await waitAgent();
  const logs = s2.agentLogs;
  const seqOf = (id: string) => Number(id.split("-").pop());
  const newestFirst = logs.length >= 2 && logs.every((l: any, i: number) => i === 0 || (logs[i - 1].ts >= l.ts && seqOf(logs[i - 1].id) > seqOf(l.id)));
  check("A11 agentLogs yeniden eskiye", newestFirst, `${logs.length} log: ${logs.map((l: any) => `${l.id}@${hhmm(l.ts)}`).join(", ")}`);

  // Personel görünümü
  const sv = await get("/api/state?view=staff");
  check("A12 GET /api/state?view=staff 200", sv.status === 200, `HTTP ${sv.status}`);
  const v = sv.json;
  const empty = ["lectures", "overrides", "notes", "rules", "feedback"].filter((k) => !(Array.isArray(v[k]) && v[k].length === 0));
  check("A13 staff: lectures/overrides/notes/rules/feedback boş", empty.length === 0, empty.length ? `dolu: ${empty.join(",")}` : "");
  // İsim/ders sızıntısı (ayrıca bir not ve durum yazıp görünümü yeniden al)
  await setStatus({ userId: "u-ayse", source: "nl", items: [{ status: "DND", from: s2.simNow, until: at(0, "13:00") }, { status: "CLEAN_OK", from: at(0, "15:00"), until: at(0, "16:50") }], note: { text: "Kâğıtlara dokunmayın.", taskType: "normal", urgent: false } });
  await setStatus({ userId: "u-hakan", source: "button", items: [{ status: "SKIP", from: s2.simNow, until: at(0, "18:00") }] });
  await waitAgent();
  const v2 = (await get("/api/state?view=staff")).json;
  const blob = JSON.stringify(v2);
  const lower = blob.toLocaleLowerCase("tr");
  const nameHits = ACADEMICS.flatMap((u) => [u.name, u.name.split(/\s+/).pop()!]).filter((n) => n.length >= 3 && lower.includes(n.toLocaleLowerCase("tr")));
  check("A14 staff: akademisyen adı yok", nameHits.length === 0, nameHits.slice(0, 5).join(", "));
  const dersHits = (blob.match(/.{0,40}derste.{0,40}/gi) ?? []);
  check("A15 staff: 'Derste' yok", dersHits.length === 0, dersHits.slice(0, 2).join(" | "));
  const courseHits = COURSES.filter((c) => blob.includes(c));
  check("A16 staff: ders kodu yok", courseHits.length === 0, courseHits.join(","));
  const diff = v2.rooms.filter((x: any) => x.availability.reason !== x.availability.publicLabel || x.availability.notes.length > 0);
  check("A17 staff: availability.reason === publicLabel, notes boş", diff.length === 0, diff.map((x: any) => x.code).join(","));
  const academicsNamed = v2.users.filter((u: any) => u.role === "academic" && u.name !== "");
  const adminLeak = v2.users.filter((u: any) => u.role === "admin");
  check("A18 staff: users içinde hoca adları boş, admin yok", academicsNamed.length === 0 && adminLeak.length === 0, `${academicsNamed.length} adlı hoca, ${adminLeak.length} admin`);
  const staffIds = new Set(STAFF.map((u) => u.id));
  check("A19 staff: bildirimler yalnız personele", v2.notifications.every((n: any) => staffIds.has(n.userId)), `${v2.notifications.length} bildirim`);
  check("A20 staff: agentLogs gerekçe/özet/hata taşımıyor", v2.agentLogs.every((l: any) => l.summary === "" && l.error === null && l.actions.length === 0 && l.rejected.length === 0));
  const full = await state();
  const fullHasReason = full.rooms.some((x: any) => /Derste/.test(x.availability.reason));
  report("A21 tam görünüm (admin) gerekçeyi içeriyor", fullHasReason ? "evet: Derste (...) gerekçesi var (beklenen; ama kimlik doğrulama yok → bkz. H)" : "Derste gerekçesi şu an yok");

  // Önbellek yok: bir mutasyon etrafında iki GET
  const before = await state();
  const a101b = roomByCode(before, "A-101").availability.status;
  const mut = await setStatus({ userId: "u-kemal", source: "button", items: [{ status: "DND", from: before.simNow, until: before.simNow + 60 }] });
  const after = await state();
  const a101a = roomByCode(after, "A-101").availability.status;
  const ov = after.overrides.find((o: any) => o.userId === "u-kemal" && o.status === "DND");
  check("A22 önbellek yok: mutasyon sonraki GET'te görünür", mut.status === 200 && !!ov && a101a === "NOT_NOW" && before.overrides.length + 1 === after.overrides.length, `A-101 ${a101b}→${a101a}, overrides ${before.overrides.length}→${after.overrides.length}`);
  const sv3 = await get("/api/state?view=staff");
  check("A23 staff görünümü de önbelleksiz", roomByCode(sv3.json, "A-101").availability.status === "NOT_NOW");
  const inv = invariants(await waitAgent());
  check("A24 değişmezler", inv.length === 0, inv.join("; "));
}

// ---------------------------------------------------------------- B. Ana akış

async function groupB() {
  group = "B";
  console.log("\n== B. Ana akış (HTTP)");
  await reset();
  const c1 = await clockSet("09:00");
  check("B1 clock set 09:00", c1.status === 200 && c1.json.simNow === 540, `HTTP ${c1.status} simNow=${c1.json?.simNow}`);
  const t0 = Date.now();
  let s = await waitAgent();
  const assigned = s.tasks.filter((k: any) => k.status === "assigned" && k.staffId);
  check("B2 09:00 sabah planı → görevler atandı", assigned.length >= 2, `${assigned.length} görev: ${assigned.map((k: any) => `${roomById(s, k.roomId)}→${k.staffId}`).join(", ")} (${Date.now() - t0} ms)`);
  check("B3 ajan günlüğü (fallback, anahtar yok)", s.agentLogs.length >= 1 && s.agentLogs[0].mode === "fallback", `mode=${s.agentLogs[0]?.mode}`);
  for (const code of ["A-214", "A-106", "A-220"]) if (openTaskOf(s, roomByCode(s, code).id)) check(`B4 ${code} (DND/kural) görev almamalı`, false);
  check("B4 DND/kural odaları görevsiz (A-214, A-106, A-220)", ["A-214", "A-106", "A-220"].every((c) => !openTaskOf(s, roomByCode(s, c).id)));
  let inv = invariants(s);
  check("B5 değişmezler (09:00)", inv.length === 0, inv.join("; "));

  const c2 = await clockSet("10:50");
  check("B6 clock set 10:50", c2.status === 200 && c2.json.simNow === at(0, "10:50"), `HTTP ${c2.status}`);
  s = await waitAgent();
  const b104 = roomByCode(s, "B-104");
  check("B7 B-104 AVAILABLE, pencere 11:30", b104.availability.status === "AVAILABLE" && b104.availability.windowEnd === at(0, "11:30"), `${b104.availability.status} ${b104.availability.windowEnd !== null ? hhmm(b104.availability.windowEnd) : "-"}`);
  const b104Task = openTaskOf(s, b104.id);
  check("B8 10:50 → B-104 atandı", !!b104Task, b104Task ? `${b104Task.id} → ${b104Task.staffId}` : "görev yok");
  const sim = s.tasks.filter((k: any) => k.simulated);
  report("B8b saat atlamasında simülasyonla bitenler", `${sim.length}: ${sim.map((k: any) => roomById(s, k.roomId)).join(", ")}`);

  // occupied → aynı personele yeni görev
  const victim = s.tasks.find((k: any) => k.status === "assigned" && k.staffId && k.id !== b104Task?.id && roomType(s, k.roomId) === "office") ??
    s.tasks.find((k: any) => k.status === "assigned" && k.staffId && k.id !== b104Task?.id);
  if (!victim) check("B9 occupied için atanmış görev bulundu", false, "yok");
  else {
    const before = s.tasks.filter((k: any) => k.staffId === victim.staffId).map((k: any) => k.id);
    const r = await act(victim.id, "occupied", victim.staffId);
    check("B9 tasks/{id} occupied → 200", r.status === 200 && r.json.task.status === "occupied", `HTTP ${r.status} ${roomById(s, victim.roomId)} (${r.json?.message ?? r.json?.error})`);
    s = await state();
    const vr = s.rooms.find((x: any) => x.id === victim.roomId);
    check("B10 occupied oda NOT_NOW (bayrak)", vr.availability.status === "NOT_NOW", `${vr.code} ${vr.availability.status}`);
    s = await waitAgent();
    const fresh = s.tasks.filter((k: any) => k.staffId === victim.staffId && isOpen(k) && !before.includes(k.id));
    check("B11 occupied → aynı personele yeni görev", fresh.length > 0, fresh.map((k: any) => roomById(s, k.roomId)).join(", ") || "yeni görev yok");
    check("B12 yeni görev occupied odaya değil", fresh.every((k: any) => k.roomId !== victim.roomId));
  }

  // start → +15 → done
  await post("/api/settings", { autoCompleteOnJump: false });
  if (!b104Task) check("B13 B-104 start/done", false, "görev yok");
  else {
    const st = await act(b104Task.id, "start", b104Task.staffId);
    check("B13 start → 200 in_progress", st.status === 200 && st.json.task.status === "in_progress", `HTTP ${st.status}`);
    s = await state();
    check("B14 B-104 cleanState CLEANING", roomByCode(s, "B-104").cleanState === "CLEANING", roomByCode(s, "B-104").cleanState);
    const adv = await advance(15);
    check("B15 advance 15", adv.status === 200 && adv.json.simNow === at(0, "11:05"), `HTTP ${adv.status} ${hhmm(adv.json?.simNow ?? 0)}`);
    await waitAgent(1400);
    const nBefore = (await state()).notifications.length;
    const dn = await act(b104Task.id, "done", b104Task.staffId);
    check("B16 done → 200", dn.status === 200 && dn.json.task.status === "done" && dn.json.task.doneAt === at(0, "11:05"), `HTTP ${dn.status}`);
    s = await state();
    const newN = s.notifications.slice(nBefore);
    const others = STAFF.map((u) => u.id).filter((id) => id !== b104Task.staffId);
    const gotAll = others.every((id) => newN.some((n: any) => n.userId === id && n.kind === "room_cleaned" && n.text.includes("B-104")));
    const toSelf = newN.some((n: any) => n.userId === b104Task.staffId && n.kind === "room_cleaned");
    const toAdmin = newN.some((n: any) => n.userId === "u-admin" && n.kind === "room_cleaned");
    check("B17 room_cleaned → diğer personel (kendisine değil) + yönetici (sınıf)", gotAll && !toSelf && toAdmin, `diğerleri=${gotAll} kendine=${toSelf} admin=${toAdmin}`);
    const sv = (await get("/api/state?view=staff")).json;
    check("B18 room_cleaned personel görünümünde görünüyor", others.every((id) => sv.notifications.some((n: any) => n.userId === id && n.kind === "room_cleaned")));
    check("B19 B-104 cleanState CLEAN, lastCleanedBy", roomByCode(s, "B-104").cleanState === "CLEAN" && roomByCode(s, "B-104").lastCleanedBy === b104Task.staffId, roomByCode(s, "B-104").cleanState);
    await waitAgent();
  }

  // Ofis temizliği + olumsuz geri bildirim
  s = await state();
  let office = s.tasks.find((k: any) => isOpen(k) && roomType(s, k.roomId) === "office");
  if (!office) {
    await post("/api/agent/run");
    s = await waitAgent();
    office = s.tasks.find((k: any) => isOpen(k) && roomType(s, k.roomId) === "office");
  }
  if (!office) check("B20 ofis görevi done + olumsuz geri bildirim", false, "açık ofis görevi yok");
  else {
    const dn = await act(office.id, "done", office.staffId);
    const occ = ACADEMICS.find((u) => u.roomIds.includes(office.roomId))!;
    const code = roomById(s, office.roomId);
    check("B20 ofis görevi done", dn.status === 200, `${code} HTTP ${dn.status}`);
    s = await state();
    check("B21 ofis temiz sayılıyor", roomByCode(s, code).cleanState === "CLEAN" && s.metrics.cleanedToday >= 1, `${roomByCode(s, code).cleanState}`);
    const nBefore = s.notifications.length;
    const fb = await post("/api/feedback", { userId: occ.id, positive: false, comment: "Çöp alınmamış" });
    check("B22 feedback negatif → 200", fb.status === 200 && fb.json.feedback?.taskId === office.id, `HTTP ${fb.status} taskId=${fb.json?.feedback?.taskId}`);
    s = await state();
    const adminN = s.notifications.slice(nBefore).filter((n: any) => n.userId === "u-admin" && n.kind === "feedback");
    check("B23 yöneticiye feedback bildirimi", adminN.length === 1 && adminN[0].text.includes(code), adminN[0]?.text ?? "yok");
    const rm = roomByCode(s, code);
    check("B24 oda yeniden kirli (DIRTY), metrik feedbackNegative=1", rm.cleanState === "DIRTY" && s.metrics.feedbackNegative === 1, `${rm.cleanState}, neg=${s.metrics.feedbackNegative}`);
    s = await waitAgent();
    const reassigned = openTaskOf(s, rm.id);
    report("B25 olumsuz geri bildirimden sonra ajan", reassigned ? `${code} yeniden atandı → ${reassigned.staffId}` : `${code} yeniden atanmadı (${rm.availability.status})`);
    const pos = await post("/api/feedback", { userId: occ.id, positive: true });
    check("B26 feedback pozitif → 200, bildirim yok", pos.status === 200 && !pos.json.event, `HTTP ${pos.status}`);
  }
  inv = invariants(await waitAgent());
  check("B27 değişmezler (akış sonu)", inv.length === 0, inv.join("; "));
}
const roomById = (s: any, id: string) => s.rooms.find((r: any) => r.id === id)?.code ?? id;
const roomType = (s: any, id: string) => s.rooms.find((r: any) => r.id === id)?.type;

// ---------------------------------------------------------------- C. Status API

async function groupC() {
  group = "C";
  console.log("\n== C. Status API");
  await reset();
  let s = await state();
  const now = s.simNow;
  let r = await setStatus({ userId: "u-kemal", source: "button", items: [{ status: "DND", from: now, until: now + 60 }] });
  s = await state();
  check("C1 buton DND 1 saat → 200, A-101 NOT_NOW", r.status === 200 && roomByCode(s, "A-101").availability.status === "NOT_NOW" && roomByCode(s, "A-101").availability.windowEnd === null, `HTTP ${r.status} ${roomByCode(s, "A-101").availability.status} / ${roomByCode(s, "A-101").availability.publicLabel}`);

  r = await setStatus({
    userId: "u-ayse", source: "nl",
    items: [{ status: "DND", from: now, until: at(0, "13:00") }, { status: "CLEAN_OK", from: at(0, "15:00"), until: at(0, "16:50") }],
    note: { text: "Kâğıtlara dokunmayın.", taskType: "normal", urgent: false },
  });
  s = await state();
  const a205 = roomByCode(s, "A-205");
  const planned = s.tasks.find((k: any) => k.roomId === a205.id && k.status === "planned");
  check("C2 NL çok kalemli + not → 200, planlı görev 15:00, not talimatta", r.status === 200 && a205.availability.status === "NOT_NOW" && planned?.scheduledFor === at(0, "15:00") && planned?.instructions.includes("Kâğıtlara dokunmayın") && s.notes.some((n: any) => n.userId === "u-ayse"),
    `HTTP ${r.status} planned=${planned ? hhmm(planned.scheduledFor) : "-"} overrides=${s.overrides.filter((o: any) => o.userId === "u-ayse").length}`);

  r = await setStatus({ userId: "u-ayse", clear: true });
  s = await state();
  check("C3 clear → 200, override/not/planlı görev silindi", r.status === 200 && !s.overrides.some((o: any) => o.userId === "u-ayse" && o.until > s.simNow) && !s.notes.some((n: any) => n.userId === "u-ayse") && !s.tasks.some((k: any) => k.roomId === a205.id && k.status === "planned"),
    `HTTP ${r.status}`);

  r = await setStatus({ userId: "u-selin", source: "button", items: [{ status: "DND", from: now, until: now + 30 * 1440 }] });
  s = await state();
  const ov = s.overrides.find((o: any) => o.userId === "u-selin");
  check("C4 30 günlük DND → en fazla 7 gün", r.status === 200 && ov && ov.until - ov.from <= 7 * 1440, `HTTP ${r.status} süre=${ov ? ((ov.until - ov.from) / 1440).toFixed(2) : "-"} gün`);

  r = await setStatus({ userId: "u-selin", clear: true, items: [{ status: "DND", from: now, until: now + 60 }] });
  check("C5 clear + items → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: "u-selin", clear: true, note: { text: "x" } });
  check("C5b clear + note → 400", r.status === 400, `HTTP ${r.status}`);

  r = await setStatus({ userId: "u-kemal", source: "nl", items: [], note: { text: "", taskType: "normal", urgent: false } });
  check("C6 boş not (normal) → 400", r.status === 400, `HTTP ${r.status} ${r.json?.error ?? ""}`);
  r = await setStatus({ userId: "u-kemal", source: "nl", items: [], note: { text: "   ", taskType: null } });
  check("C6b yalnız boşluk notu → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: "u-kemal", source: "nl", items: [], note: { text: "", taskType: "normal", urgent: true } });
  s = await state();
  check("C7 boş not (acil) → 200, A-101 urgent", r.status === 200 && s.notes.some((n: any) => n.userId === "u-kemal" && n.urgent), `HTTP ${r.status}`);

  r = await setStatus({ userId: "u-yok", source: "button", items: [{ status: "DND", from: now, until: now + 60 }] });
  check("C8 bilinmeyen userId → 4xx", r.status >= 400 && r.status < 500, `HTTP ${r.status}`);
  report("C8b bilinmeyen kullanıcı kodu", `HTTP ${r.status} (404 daha doğru olurdu)`);
  r = await setStatus({ userId: "s-fatma", source: "button", items: [], note: { text: "Merhaba", urgent: false } });
  check("C9 personel + not → 400", r.status === 400, `HTTP ${r.status} ${r.json?.error ?? ""}`);
  r = await setStatus({ userId: "u-admin", source: "button", items: [], note: { text: "Test" } });
  check("C9b yönetici + not → 400", r.status === 400, `HTTP ${r.status}`);

  r = await post("/api/status", undefined, { raw: "{bozuk json" });
  check("C10 bozuk JSON → 400 (500 değil)", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/status", undefined, { raw: "" });
  check("C10b boş gövde → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/status", undefined, { raw: "null" });
  check("C10c gövde 'null' → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/status", undefined, { raw: "[1,2]" });
  check("C10d gövde dizi → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: "u-kemal", source: "button", items: [{ status: "DND", from: "540", until: 600 }] });
  check("C11 from string → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: "u-kemal", source: "button", items: [{ status: "DND", from: 540.5, until: 600 }] });
  check("C11b from ondalıklı → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: "u-kemal", source: "button", items: [{ status: "DND", from: 600, until: 600 }] });
  check("C11c until = from → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: "u-kemal", source: "button", items: [{ status: "SLEEP", from: 600, until: 660 }] });
  check("C11d bilinmeyen status → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: "u-kemal", source: "evil", items: [{ status: "DND", from: 600, until: 660 }] });
  check("C11e bilinmeyen source → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: 42, items: [{ status: "DND", from: 600, until: 660 }] });
  check("C11f userId sayı → 400", r.status === 400, `HTTP ${r.status}`);
  r = await setStatus({ userId: "u-kemal", source: "button", items: Array.from({ length: 21 }, (_, i) => ({ status: "DND", from: 600 + i * 2, until: 601 + i * 2 })) });
  check("C11g 21 kalem → 400 (en fazla 20)", r.status === 400, `HTTP ${r.status}`);

  r = await setStatus({ userId: "u-murat", source: "button", items: [], note: { text: "x".repeat(10000) } });
  s = await state();
  const huge = s.notes.find((n: any) => n.userId === "u-murat");
  check("C12 10k karakter not → 400 ya da kırpılmış", r.status === 400 || (huge && huge.text.length <= 500), r.status === 400 ? "HTTP 400 (reddedildi)" : `HTTP ${r.status}, uzunluk ${huge?.text.length}`);
  report("C12b 10k not davranışı", r.status === 400 ? "400 ile reddediliyor (max 500)" : "kırpılıyor");

  // Uç değerler
  r = await setStatus({ userId: "u-murat", source: "button", items: [{ status: "DND", from: 9e15, until: 9e15 + 60 }] });
  const st1 = await get("/api/state");
  report("C13 uzak gelecek (from=9e15) DND", `HTTP ${r.status}; ardından GET /api/state ${st1.status}`);
  check("C13b uç değerden sonra /api/state sağlam", st1.status === 200);
  r = await setStatus({ userId: "u-murat", source: "button", items: [{ status: "DND", from: -100000, until: -99000 }] });
  report("C14 geçmişte kalan DND (from<simNow-gün)", `HTTP ${r.status} (geçmiş aralık ${r.status === 200 ? "kabul ediliyor, etkisiz kayıt" : "reddediliyor"})`);
  r = await setStatus({ userId: "s-fatma", source: "button", items: [{ status: "DND", from: now, until: now + 60 }] });
  report("C15 personel kendine DND (ofisi yok)", `HTTP ${r.status} (${r.status === 200 ? "rol denetimi yok; etkisiz override yazılıyor" : "reddedildi"})`);
  r = await setStatus({ userId: "u-kemal", source: "button", items: [{ status: "DND", from: now, until: now + 60 }], extra: "x", __proto__: { admin: true } });
  report("C16 bilinmeyen alanlar (extra/__proto__)", `HTTP ${r.status} (strict değil; fazla alanlar yok sayılıyor)`);
  r = await post("/api/status", { userId: "u-kemal", items: [{ status: "DND", from: now, until: now + 60 }] }, { contentType: "text/plain" });
  report("C17 content-type text/plain ile JSON", `HTTP ${r.status}`);
  const inv = invariants(await waitAgent());
  check("C18 değişmezler", inv.length === 0, inv.join("; "));
}

// ---------------------------------------------------------------- D. Tasks API

async function groupD() {
  group = "D";
  console.log("\n== D. Tasks API");
  await reset();
  await clockSet("09:00");
  let s = await waitAgent();
  const tasks = s.tasks.filter((k: any) => k.status === "assigned" && k.staffId);
  let r = await act("t-yok-999", "start", "s-ali");
  check("D1 bilinmeyen id → 404", r.status === 404, `HTTP ${r.status}`);
  const k = tasks[0];
  r = await act(k.id, "teleport", k.staffId);
  check("D2 geçersiz action → 400", r.status === 400, `HTTP ${r.status}`);
  const other = STAFF.find((u) => u.id !== k.staffId)!.id;
  r = await act(k.id, "start", other);
  check("D3 başka personel → 409", r.status === 409 && r.json?.code === "NOT_YOUR_TASK", `HTTP ${r.status} ${r.json?.code}`);
  r = await act(k.id, "start", "s-yok");
  check("D3b bilinmeyen staffId → 409/404", r.status === 409 || r.status === 404, `HTTP ${r.status}`);
  r = await act(k.id, "done", k.staffId);
  const r2 = await act(k.id, "done", k.staffId);
  check("D4 çift done → 200 sonra 409", r.status === 200 && r2.status === 409 && r2.json?.code === "INVALID_TRANSITION", `HTTP ${r.status}/${r2.status}`);
  r = await act(k.id, "start", k.staffId);
  check("D4b done sonrası start → 409", r.status === 409, `HTTP ${r.status}`);
  r = await act(k.id, "occupied", k.staffId);
  check("D4c done sonrası occupied → 409 (bayrak eklenmez)", r.status === 409, `HTTP ${r.status}`);

  const k2 = tasks[1];
  if (k2) {
    await act(k2.id, "start", k2.staffId);
    r = await act(k2.id, "start", k2.staffId);
    check("D5 in_progress'e tekrar start → 409", r.status === 409, `HTTP ${r.status}`);
  }
  r = await post("/api/tasks/%", { action: "start", staffId: "s-ali" });
  check("D6 kimlik '%' → 400 (500 değil)", r.status === 400, `HTTP ${r.status} ${r.json?.code ?? r.text.slice(0, 60)}`);
  r = await post("/api/tasks/%E0%A4%A", { action: "start", staffId: "s-ali" });
  check("D6b kimlik '%E0%A4%A' → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/tasks/%25", { action: "start", staffId: "s-ali" });
  check("D6c kimlik '%25' (çözülünce '%') → 4xx", r.status >= 400 && r.status < 500, `HTTP ${r.status} ${r.json?.code ?? ""}`);
  // Çift çözme: Next params'ı zaten çözüyor; route bir kez daha decodeURIComponent uyguluyor.
  const k3 = tasks[2] ?? tasks[1];
  if (k3) {
    const dbl = k3.id.replace("-", "%252D"); // bir kez çözülünce "t%2D8", iki kez çözülünce "t-8"
    r = await post(`/api/tasks/${dbl}`, { action: "start", staffId: k3.staffId });
    check(`D6f çift kodlanmış kimlik '${dbl}' gerçek göreve (${k3.id}) ulaşmamalı → 404`, r.status === 404, `HTTP ${r.status}${r.json?.task ? ` → ${r.json.task.id} ${r.json.task.status}` : ""}`);
  }
  r = await post(`/api/tasks/${"a".repeat(5000)}`, { action: "start", staffId: "s-ali" });
  check("D6d 5000 karakter kimlik → 4xx", r.status >= 400 && r.status < 500, `HTTP ${r.status}`);
  r = await post("/api/tasks/__proto__", { action: "start", staffId: "s-ali" });
  check("D6e kimlik '__proto__' → 404", r.status === 404, `HTTP ${r.status}`);
  r = await post(`/api/tasks/${k.id}`);
  check("D7 gövde yok → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post(`/api/tasks/${k.id}`, undefined, { raw: "{not json" });
  check("D7b bozuk JSON → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post(`/api/tasks/${k.id}`, { action: "done" });
  check("D7c staffId yok → 400", r.status === 400, `HTTP ${r.status}`);
  r = await get(`/api/tasks/${k.id}`);
  report("D8 GET /api/tasks/{id}", `HTTP ${r.status}`);
  const inv = invariants(await waitAgent());
  check("D9 değişmezler", inv.length === 0, inv.join("; "));
}

// ---------------------------------------------------------------- E. Clock API

async function groupE() {
  group = "E";
  console.log("\n== E. Clock API");
  await reset();
  let r = await clockSet("08:00");
  check("E1 geri saat (08:45→08:00) → 4xx", r.status >= 400 && r.status < 500, `HTTP ${r.status} ${r.json?.error ?? ""}`);
  r = await clockSet("08:45");
  check("E1b aynı saat → 4xx", r.status >= 400 && r.status < 500, `HTTP ${r.status}`);
  r = await clockSet("25:99");
  check("E2 '25:99' → 400", r.status === 400, `HTTP ${r.status}`);
  for (const bad of ["24:00", "9:00", "09:00:00", "", " 09:00"]) {
    r = await clockSet(bad);
    check(`E2b geçersiz saat ${JSON.stringify(bad)} → 400`, r.status === 400, `HTTP ${r.status}`);
  }
  r = await post("/api/clock", { action: "set", time: 900 });
  check("E2c time sayı → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/clock", { action: "rewind", minutes: 5 });
  check("E2d bilinmeyen action → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/clock", undefined, { raw: "{" });
  check("E2e bozuk JSON → 400", r.status === 400, `HTTP ${r.status}`);
  const sim0 = (await state()).simNow;
  for (const [m, label] of [[-5, "negatif"], [0, "0"], [100000, "100000"], [1.5, "1.5"], ["15", "'15' string"], [1441, "1441"]] as const) {
    r = await advance(m);
    check(`E3 advance ${label} → 400`, r.status === 400, `HTTP ${r.status}`);
  }
  check("E3b reddedilen advance saati değiştirmedi", (await state()).simNow === sim0);

  r = await advance(1440);
  check("E4 advance 1440 (Perşembe 08:45)", r.status === 200 && r.json.simNow === 1440 + 525, `HTTP ${r.status} simNow=${r.json?.simNow}`);
  r = await clockSet("09:00");
  check("E5 Perşembe set 09:00 → gün korunur", r.status === 200 && r.json.simNow === 1440 + 540, `HTTP ${r.status} simNow=${r.json?.simNow}`);
  const s = await waitAgent();
  const ok = s.rooms.every((x: any) => typeof x.daysSinceClean === "number" || x.daysSinceClean === null);
  check("E6 Perşembe snapshot sağlam (daysSinceClean, windows)", ok && s.classroomWindows.every((c: any) => c.windows.every((w: any) => Math.floor(w.start / 1440) === 1)), `günlük=${s.agentLogs.length}, görev=${s.tasks.filter(isOpen).length}`);
  const yday = s.tasks.filter((k: any) => isOpen(k) && (k.assignedAt ?? k.createdAt) < 1440);
  report("E7 dünden kalan açık görev (Perşembe 09:00)", `${yday.length}: ${yday.map((k: any) => `${roomById(s, k.roomId)}:${k.status}`).join(", ") || "-"}`);
  check("E8 Perşembe sabah planı çalıştı", s.agentLogs.some((l: any) => l.ts === 1440 + 540 && /Sabah/i.test(l.trigger)), s.agentLogs[0]?.trigger.slice(0, 60));
  const inv = invariants(s);
  check("E9 değişmezler (Perşembe)", inv.length === 0, inv.join("; "));
  r = await clockSet("08:00");
  report("E10 Perşembe 'set 08:00' (gün içinde geri)", `HTTP ${r.status}: set yalnız mevcut günde; ertesi güne yalnız advance ile geçilir`);
  await advance(1440 * 1);
  r = await advance(1440);
  report("E11 çok gün ileri (Cmt)", `HTTP ${r.status}, GET /api/state ${(await get("/api/state")).status}`);
  await waitAgent();
}

// ---------------------------------------------------------------- F. Settings / agent / summary / parse

async function groupF() {
  group = "F";
  console.log("\n== F. Settings / agent / summary / parse");
  await reset();
  let r = await post("/api/settings", { llmEnabled: "yes" });
  check("F1 llmEnabled 'yes' → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/settings", { agentMode: "chaos" });
  check("F2 agentMode geçersiz → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/settings", { evil: true });
  check("F3 bilinmeyen alan → 400 (strict)", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/settings", undefined, { raw: "{" });
  check("F3b bozuk JSON → 400", r.status === 400, `HTTP ${r.status}`);
  const before = (await get("/api/settings")).json.settings;
  r = await post("/api/settings", { autoCompleteOnJump: false });
  check("F4 kısmi güncelleme yalnız verilen alanı değiştirir", r.status === 200 && r.json.settings.autoCompleteOnJump === false && r.json.settings.llmEnabled === before.llmEnabled && r.json.settings.agentMode === before.agentMode, JSON.stringify(r.json?.settings));
  r = await post("/api/settings", {});
  check("F4b boş gövde {} → 200 değişiklik yok", r.status === 200, `HTTP ${r.status}`);
  check("F4c ayar snapshot'a yansıdı", (await state()).settings.autoCompleteOnJump === false);

  // anahtarsız gerçek yol: llmEnabled=true (sunucu ANTHROPIC_API_KEY'siz çalışıyor olmalı)
  await post("/api/settings", { llmEnabled: true });
  const sm = await post("/api/summary");
  const st = await state();
  check("F5 summary → 200, mode template, verified true (anahtar yok)", sm.status === 200 && sm.json.ok && sm.json.mode === "template" && sm.json.verified === true, `HTTP ${sm.status} mode=${sm.json?.mode}`);
  if (sm.json?.mode !== "template") {
    console.error("!! Sunucuda LLM anahtarı var gibi görünüyor; gerçek LLM çağrısını önlemek için durduruluyor.");
    await post("/api/settings", { llmEnabled: false });
    process.exit(3);
  }
  check("F6 summary.metrics = state.metrics", JSON.stringify(sm.json.metrics) === JSON.stringify(st.metrics), "");
  const oz: string = sm.json.summary?.ozet ?? "";
  const m = st.metrics;
  check("F7 özet metnindeki sayılar metriklerle aynı", oz.includes(`${m.needToday} alanın ${m.cleanedToday}`) && oz.includes(`%${m.coveragePct}`) && Array.isArray(sm.json.summary.oneriler) && sm.json.summary.oneriler.length > 0, oz.slice(0, 110));

  const n0 = st.agentLogs.length;
  r = await post("/api/agent/run");
  check("F8 /api/agent/run → 200", r.status === 200 && r.json.ok, `HTTP ${r.status}`);
  let s = await waitAgent();
  const lg = s.agentLogs[0];
  check("F9 yeni günlük kaydı, mode fallback|none", s.agentLogs.length === n0 + 1 && ["fallback", "none"].includes(lg?.mode), `${n0}→${s.agentLogs.length}, mode=${lg?.mode}, trigger=${lg?.trigger}`);
  report("F9b günlük hata alanı", lg?.error ?? "null");
  await clockSet("09:00");
  s = await waitAgent();
  check("F9c llmEnabled=true ama anahtar yok → fallback ile atama", s.agentLogs[0].mode === "fallback" && s.tasks.some((k: any) => k.status === "assigned"), `mode=${s.agentLogs[0].mode}, err=${s.agentLogs[0].error}`);

  r = await post("/api/parse", { userId: "u-ayse", text: "Bugün 13'e kadar rahatsız etmeyin." });
  check("F10 parse anahtarsız → 503 + Türkçe hata", r.status === 503 && r.json?.ok === false && /[çğıöşüİ]/.test(r.json?.error ?? ""), `HTTP ${r.status} "${r.json?.error}"`);
  r = await post("/api/parse", { userId: "u-ayse", text: "a".repeat(5000) });
  check("F11 parse 5000 karakter → 400 (sınır 1000)", r.status === 400, `HTTP ${r.status} ${r.json?.error?.slice(0, 80) ?? ""}`);
  r = await post("/api/parse", { userId: "u-ayse", text: "a".repeat(1000) });
  report("F11b parse 1000 karakter (sınırda)", `HTTP ${r.status} (anahtar yok → 503 beklenir)`);
  r = await post("/api/parse", { userId: "u-yok", text: "merhaba" });
  check("F12 parse bilinmeyen kullanıcı → 4xx", r.status >= 400 && r.status < 500, `HTTP ${r.status}`);
  r = await post("/api/parse", { userId: "u-ayse", text: "   " });
  check("F13 parse boş metin → 400", r.status === 400, `HTTP ${r.status}`);
  r = await post("/api/parse", undefined, { raw: "{" });
  check("F14 parse bozuk JSON → 400", r.status === 400, `HTTP ${r.status}`);
  await post("/api/settings", { llmEnabled: false });
  r = await post("/api/parse", { userId: "u-ayse", text: "merhaba" });
  check("F15 parse llmEnabled=false → 503", r.status === 503, `HTTP ${r.status}`);
  r = await get("/api/summary");
  report("F16 GET /api/summary", `HTTP ${r.status}`);
  r = await post("/api/summary", undefined, { raw: "garbage" });
  report("F17 POST /api/summary çöp gövde", `HTTP ${r.status} (gövde yok sayılıyor)`);
}

// ---------------------------------------------------------------- G. Eşzamanlılık / kötüye kullanım

async function groupG() {
  group = "G";
  console.log("\n== G. Eşzamanlılık ve kötüye kullanım");
  await reset();
  await clockSet("09:00");
  let s = await waitAgent();
  const now = s.simNow;
  const open = s.tasks.filter((k: any) => k.status === "assigned");
  const statusReqs = ACADEMICS.slice(0, 20).map((u, i) =>
    setStatus({ userId: u.id, source: i % 3 === 0 ? "nl" : "button", items: [{ status: i % 2 ? "DND" : "CLEAN_OK", from: now + (i % 4) * 5, until: now + 60 + i * 5 }], note: i % 5 === 0 ? { text: `Not ${i}`, urgent: i % 10 === 0 } : null }),
  );
  const actions = ["start", "done", "occupied", "blocked", "start"];
  const taskReqs = Array.from({ length: 10 }, (_, i) => {
    const k = open[i % Math.max(open.length, 1)];
    return k ? act(k.id, actions[i % actions.length], k.staffId) : Promise.resolve({ status: 0 } as Res);
  });
  const t0 = performance.now();
  const rs = await Promise.all([...statusReqs, ...taskReqs]);
  const codes = rs.map((x) => x.status);
  const hist = codes.reduce<Record<number, number>>((h, c) => ((h[c] = (h[c] ?? 0) + 1), h), {});
  check("G1 20 status + 10 görev geçişi paralel: 5xx yok", codes.every((c) => c > 0 && c < 500), `${JSON.stringify(hist)} ${Math.round(performance.now() - t0)} ms`);
  check("G2 20 status isteğinin hepsi 200", rs.slice(0, 20).every((x) => x.status === 200), rs.slice(0, 20).map((x) => x.status).join(","));
  s = await waitAgent();
  check("G3 20 farklı kullanıcının override'ı yazıldı", new Set(s.overrides.filter((o: any) => o.createdAt === now).map((o: any) => o.userId)).size === 20, `${s.overrides.length} override`);
  let inv = invariants(s);
  check("G4 değişmezler (paralel sonrası)", inv.length === 0, inv.join("; "));

  // Aynı görev 5 kez paralel done
  let k = s.tasks.find((x: any) => isOpen(x) && x.staffId);
  if (!k) {
    await post("/api/agent/run");
    s = await waitAgent();
    k = s.tasks.find((x: any) => isOpen(x) && x.staffId);
  }
  if (!k) check("G5 5x paralel done", false, "açık görev yok");
  else {
    const n0 = s.notifications.length;
    const five = await Promise.all(Array.from({ length: 5 }, () => act(k.id, "done", k.staffId)));
    const ok = five.filter((x) => x.status === 200).length;
    const conflict = five.filter((x) => x.status === 409).length;
    s = await state();
    const cleanedN = s.notifications.slice(n0).filter((n: any) => n.kind === "room_cleaned" && n.payload?.taskId === k.id).length;
    check("G5 aynı görev 5x paralel done → tam 1 başarı, 4×409", ok === 1 && conflict === 4, `200×${ok}, 409×${conflict}`);
    const expectedN = STAFF.length - 1 + (roomType(s, k.roomId) === "classroom" ? 1 : 0);
    check("G6 room_cleaned bildirimi bir kez gönderildi", cleanedN === expectedN, `${cleanedN} bildirim (beklenen ${expectedN})`);
  }

  // Oynat: 30 hızlı advance (+ paralel okumalar)
  await post("/api/settings", { autoCompleteOnJump: true });
  s = await waitAgent();
  const simBefore = s.simNow;
  const lat: number[] = [];
  const codes30: number[] = [];
  const tStart = performance.now();
  for (let i = 0; i < 30; i++) {
    const [a, g] = await Promise.all([advance(5), get("/api/state")]);
    codes30.push(a.status, g.status);
    lat.push(g.ms);
    await sleep(40);
  }
  const elapsed = Math.round(performance.now() - tStart);
  s = await state();
  check("G7 30× advance 5 → hepsi 200, saat +150", codes30.every((c) => c === 200) && s.simNow === simBefore + 150, `simNow ${hhmm(simBefore)}→${hhmm(s.simNow)}, ${elapsed} ms`);
  lat.sort((a, b) => a - b);
  check("G8 sunucu duyarlı (GET /api/state p95 < 1000 ms)", lat[Math.floor(lat.length * 0.95)] < 1000, `p50=${lat[Math.floor(lat.length / 2)]} ms, p95=${lat[Math.floor(lat.length * 0.95)]} ms, max=${lat[lat.length - 1]} ms`);
  s = await waitAgent(1500, 20000);
  check("G9 agentRunning sonunda false", s.agentRunning === false, `${s.agentLogs.length} günlük`);
  inv = invariants(s);
  check("G10 değişmezler (Oynat sonrası)", inv.length === 0, inv.join("; "));

  // 10 paralel advance 1 → toplam +10
  const sim1 = s.simNow;
  const par = await Promise.all(Array.from({ length: 10 }, () => advance(1)));
  s = await state();
  check("G11 10 paralel advance 1 → hepsi 200, saat tam +10", par.every((x) => x.status === 200) && s.simNow === sim1 + 10, `${par.map((x) => x.status).join(",")} Δ=${s.simNow - sim1}`);
  await waitAgent();

  // Ajan çalışırken sıfırlama
  const resetCodes: number[] = [];
  for (const delay of [1150, 1200, 1250, 1300, 1400]) {
    await reset();
    await clockSet("09:00");
    await sleep(delay);
    const [rr, gg] = await Promise.all([post("/api/reset"), get("/api/state")]);
    resetCodes.push(rr.status, gg.status);
  }
  await post("/api/settings", { llmEnabled: false });
  await sleep(2500);
  s = await state();
  check("G12 ajan sırasında sıfırlama → 5xx yok", resetCodes.every((c) => c === 200), resetCodes.join(","));
  const clean = s.simNow === 525 && s.agentLogs.length === 0 && s.tasks.every((k: any) => k.status === "planned" && k.createdBy === "system") && !s.agentRunning;
  check("G13 sıfırlamadan sonra durum temiz (bayat çalıştırma sızmadı)", clean, `simNow=${hhmm(s.simNow)} logs=${s.agentLogs.length} tasks=${s.tasks.map((k: any) => k.status).join(",")} running=${s.agentRunning}`);

  // Paralel sıfırlamalar + mutasyonlar
  const mix = await Promise.all([
    ...Array.from({ length: 5 }, () => post("/api/reset")),
    ...ACADEMICS.slice(0, 5).map((u) => setStatus({ userId: u.id, source: "button", items: [{ status: "DND", from: 525, until: 600 }] })),
    ...Array.from({ length: 5 }, () => advance(5)),
  ]);
  check("G14 paralel reset+status+clock karışık → 5xx yok", mix.every((x) => x.status < 500), mix.map((x) => x.status).join(","));
  inv = invariants(await waitAgent());
  check("G15 değişmezler (karışık)", inv.length === 0, inv.join("; "));

  // Bildirim/kayıt seli: 100 olumsuz geri bildirim
  await reset();
  const flood = await Promise.all(Array.from({ length: 100 }, (_, i) => post("/api/feedback", { userId: "u-kemal", roomId: "r-a102", positive: false, comment: `spam ${i} ` + "x".repeat(400) })));
  s = await state();
  const adminN = s.notifications.filter((n: any) => n.userId === "u-admin" && n.kind === "feedback").length;
  report("G16 100 paralel olumsuz geri bildirim (hız sınırı yok)", `200×${flood.filter((x) => x.status === 200).length}; yöneticiye ${adminN} bildirim, feedback=${s.feedback.length}`);
  if (adminN >= 100) door("Hız sınırı yok: bildirim/geri bildirim seli", `100 paralel POST /api/feedback → yöneticiye ${adminN} bildirim, s.feedback ${s.feedback.length} kayıt (bellek sınırsız büyür)`);
  await waitAgent();
}

// ---------------------------------------------------------------- H. Açık kapılar

async function groupH() {
  group = "H";
  console.log("\n== H. Açık kapılar (kimlik doğrulama yok)");
  await reset();
  await clockSet("09:00");
  let s = await waitAgent();
  const k = s.tasks.find((x: any) => x.status === "assigned" && x.staffId);
  if (k) {
    const r = await act(k.id, "done", k.staffId);
    door("Kimlik yok: herhangi bir istemci, herhangi bir personel adına görevi 'Bitti' yapabilir", `curl -XPOST ${BASE}/api/tasks/${k.id} -H 'content-type: application/json' -d '{"action":"done","staffId":"${k.staffId}"}' → HTTP ${r.status} (staffId yalnızca gövdede beyan ediliyor)`);
    report("H1 başka personel adına done", `HTTP ${r.status}`);
  }
  let r = await setStatus({ userId: "u-selin", source: "button", items: [{ status: "SKIP", from: s.simNow, until: at(0, "18:00") }] });
  s = await state();
  door("Kimlik yok: bir hoca (ya da herkes) başka hocanın durumunu değiştirebilir", `POST /api/status {"userId":"u-selin","items":[{"status":"SKIP",...}]} → HTTP ${r.status}; A-102 artık ${roomByCode(s, "A-102").availability.status}`);
  r = await setStatus({ userId: "u-selin", clear: true });
  door("Kimlik yok: başkasının durum/notlarını silme", `POST /api/status {"userId":"u-selin","clear":true} → HTTP ${r.status}`);
  r = await post("/api/feedback", { userId: "s-fatma", roomId: "r-a203", positive: false, comment: "sabotaj" });
  s = await state();
  door("Geri bildirim: herhangi bir kullanıcı (personel dahil) herhangi bir odayı kirli işaretleyip yöneticiye bildirim düşürebilir", `POST /api/feedback {"userId":"s-fatma","roomId":"r-a203","positive":false} → HTTP ${r.status}; oda sakini olmayan kullanıcıdan kabul edildi (feedback.length=${s.feedback.length})`);
  const full = await get("/api/state");
  const hasNames = ACADEMICS.some((u) => full.text.includes(u.name));
  const hasCourse = COURSES.some((c) => full.text.includes(c));
  door("Gizlilik yalnızca istemci tercihi: tam snapshot (isimler, dersler, gerekçeler, notlar) kimlik sormadan herkese açık", `GET /api/state → HTTP ${full.status}, hoca adları=${hasNames}, ders kodları=${hasCourse}, lectures=${full.json.lectures.length}, overrides=${full.json.overrides.length}; ?view=staff yalnızca isteğe bağlı bir sorgu parametresi`);
  r = await post("/api/reset");
  door("/api/reset herkese açık (demo durumu tek istekle silinir)", `curl -XPOST ${BASE}/api/reset → HTTP ${r.status}`);
  r = await post("/api/settings", { llmEnabled: false, autoCompleteOnJump: false });
  door("/api/settings herkese açık (AI kapatılabilir, otomatik tamamlama değiştirilebilir)", `POST /api/settings {"llmEnabled":false} → HTTP ${r.status}`);
  r = await advance(1440);
  door("/api/clock herkese açık (simülasyon saati ileri sarılıp görevler 'simulated done' yapılabilir)", `POST /api/clock {"action":"advance","minutes":1440} → HTTP ${r.status}`);
  await reset();
  r = await post("/api/status", undefined, { raw: JSON.stringify({ userId: "u-kemal", items: [{ status: "DND", from: 525, until: 600 }] }), contentType: "text/plain" });
  const r2 = await post("/api/reset", undefined, { contentType: "application/x-www-form-urlencoded", raw: "" });
  door("CSRF: content-type denetlenmiyor; text/plain 'basit istek' (CORS ön-uçuşu yok) ile durum değiştirilebiliyor", `POST /api/status (content-type: text/plain, JSON gövde) → HTTP ${r.status}; POST /api/reset (form) → HTTP ${r2.status}. Herhangi bir web sayfası, kullanıcının tarayıcısından LAN'daki sunucuya istek atabilir`);
  const acao = (await get("/api/state")).headers.get("access-control-allow-origin");
  report("H2 CORS başlığı", acao ? `access-control-allow-origin: ${acao}` : "yok (çapraz kaynaklı okuma engelli; yazma yine de mümkün)");
  r = await setStatus({ userId: "s-ali", source: "button", items: [{ status: "SKIP", from: 525, until: 1080 }] });
  report("H3 personel rolüyle durum yazma", `HTTP ${r.status} (rol denetimi yok; personelin ofisi olmadığından etkisiz ama kaydediliyor)`);
  await reset();
}

// ---------------------------------------------------------------- çalıştır

async function main() {
  const t0 = Date.now();
  const ping = await get("/api/state").catch((e) => ({ status: 0, text: String(e) }) as Res);
  if (ping.status !== 200) {
    console.error(`Sunucuya ulaşılamadı: ${BASE} (${ping.status}) ${ping.text?.slice(0, 200)}`);
    process.exit(2);
  }
  console.log(`KapıKolu API e2e → ${BASE}`);
  for (const g of [groupA, groupB, groupC, groupD, groupE, groupF, groupG, groupH]) {
    try {
      await g();
    } catch (e) {
      check(`${g.name} istisna`, false, e instanceof Error ? e.message : String(e));
    }
  }
  await post("/api/reset");
  group = "Z";
  check("Z1 hiçbir istek beklenmeyen 5xx döndürmedi", server500s.length === 0, server500s.slice(0, 5).join("; "));

  const fails = results.filter((r) => !r.ok);
  console.log("\n================ ÖZET ================");
  const groups = [...new Set(results.map((r) => r.group))];
  for (const g of groups) {
    const rs = results.filter((r) => r.group === g && !r.soft);
    console.log(`  ${g}: ${rs.filter((r) => r.ok).length}/${rs.length} PASS`);
  }
  if (fails.length) {
    console.log("\nBAŞARISIZ:");
    for (const f of fails) console.log(`  [${f.group}] ${f.name}  ${f.info}`);
  }
  console.log(`\nAçık kapılar (${openDoors.length}):`);
  for (const d of openDoors) console.log(`  - ${d.name}\n      ${d.evidence}`);
  if (notes.length) console.log(notes.join("\n"));
  const hard = results.filter((r) => !r.soft);
  console.log(`\nToplam: ${hard.filter((r) => r.ok).length}/${hard.length} PASS, ${fails.length} FAIL, ${results.filter((r) => r.soft).length} INFO · ${((Date.now() - t0) / 1000).toFixed(1)} sn`);
  process.exit(fails.length ? 1 : 0);
}

void main();
