// Kesin kurallar: "garantiyi kod verir". Mesajlar Türkçe ve ajanın kararını düzeltmesine yardım eder.
import type { AppState, SimTime, Task, TaskType, User } from "./types";
import { needsCleaning, roomAvailability } from "./availability";
import { dayIndex, endOfDay, fmtHHMM, startOfDay, TASK_MIN } from "./time";

export type RuleResult = { ok: true } | { ok: false; code: string; message: string };

export const MAX_QUEUE = 2;
export const MAX_NOTIFY_LEN = 280;
/** Bu kadar gün (ya da daha fazla) temizlenmemiş ofis "gecikmiş" sayılır. */
export const OVERDUE_DAYS = 3;

// ---------------------------------------------------------------- Gizlilik

/** Türkçe/ASCII farkını kaldırır: tr küçük harf → aksan sil → ı→i. "TOPLANTIDA", "toplantida", "Toplantıda" aynı olur. */
function fold(text: string, locale: boolean): string {
  const low = locale ? text.toLocaleLowerCase("tr") : text.toLowerCase();
  return low.normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i").replace(/[’‘`´]/g, "'");
}

/**
 * Personelin göreceği metinde hocanın yerini/etkinliğini ele veren ifadeler (katlanmış ASCII metin üzerinde).
 * Kökten sonra Türkçe ekler serbest (derste, dersin, ders veriyor, derse girdi, toplantıda, toplantısı var…).
 */
export const PRIVACY_RE = new RegExp(
  "(?<![a-z0-9])(" +
    [
      "ders(?!lik|ane|hane)[a-z]*",
      "toplanti[a-z]*",
      "izin(?:de|li)[a-z]*",
      "izne [a-z]+",
      "sinav(?:da|a|dan|i var|im var)[a-z]*",
      "sinav gozetm[a-z]*",
      "lab(?:da|ta|a|dan|tan)[a-z]*",
      "laboratuvar[a-z]*",
      "seminer[a-z]*",
      "konferans[a-z]*",
      "kongre[a-z]*",
      "rapor(?:lu|da)[a-z]*",
      "tatil[a-z]*",
      "hastane[a-z]*",
      "doktor(?:da|a)[a-z]*",
      "yurt ?disi[a-z]*",
      "sehir ?disi[a-z]*",
      "ev(?:de|inde|den|e|ine)",
      "yemek(?:te|e)[a-z]*",
    ].join("|") +
    ")(?![a-z])",
);

/** Ders kodu: "MAT101", "BIL 211", "EEM205-LAB". Oda kodları (A-205) tek harfli olduğu için eşleşmez. */
const COURSE_RE = /(?<![\p{L}\d])[A-ZÇĞİÖŞÜ]{2,4}[\s-]?\d{3}(?!\d)/u;

/** Gizlilik ihlali varsa eşleşen ifadeyi döner (kalıplar + ders kodları; isim denetimi yok). */
export function privacyLeak(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    if (!t) continue;
    const course = t.match(COURSE_RE);
    if (course) return course[0];
    for (const loc of [true, false]) {
      const m = fold(t, loc).replace(/'/g, "").match(PRIVACY_RE);
      if (m) return m[1];
    }
  }
  return null;
}

const TITLE_WORDS = new Set(["prof", "dr", "doc", "ogr", "uyesi", "ars", "gor", "yrd", "hoca", "hocam", "idari", "isler"]);
/** Aynı zamanda yaygın Türkçe kelime olan adlar (yanlış alarm olmasın diye tek başına aranmaz; soyadı yine aranır). */
const COMMON_WORDS = new Set(["can", "gul", "onur", "deniz", "bir", "iki", "uc", "nur", "umut", "baris", "bahar", "yaz", "su", "isik", "ay", "ece", "sevgi", "hayat", "sema", "ufuk"]);
const nameCache = new WeakMap<AppState["users"], { sig: number; re: RegExp | null }>();

function nameRegex(s: AppState): RegExp | null {
  const hit = nameCache.get(s.users);
  if (hit && hit.sig === s.users.length) return hit.re;
  const toks = new Set<string>();
  for (const u of s.users) {
    if (u.role !== "academic") continue;
    for (const loc of [true, false])
      for (const w of fold(u.name, loc).split(/[\s,()]+/)) {
        const tok = w.replace(/[^a-z]/g, "");
        if (w.includes(".") || tok.length < 3 || TITLE_WORDS.has(tok) || COMMON_WORDS.has(tok)) continue;
        toks.add(tok);
      }
  }
  const re = toks.size ? new RegExp(`(?<![a-z])(${[...toks].join("|")})(?:'[a-z]*)?(?![a-z])`) : null;
  nameCache.set(s.users, { sig: s.users.length, re });
  return re;
}

/** privacyLeak + akademisyen ad/soyadı (≥3 harf). Personele giden her metin bundan geçer. */
export function privacyLeakFor(s: AppState, ...texts: (string | null | undefined)[]): string | null {
  const base = privacyLeak(...texts);
  if (base) return base;
  const re = nameRegex(s);
  if (!re) return null;
  for (const t of texts) {
    if (!t) continue;
    for (const loc of [true, false]) {
      const m = fold(t, loc).match(re);
      if (m) return m[1];
    }
  }
  return null;
}

const OPEN: Task["status"][] = ["assigned", "in_progress"];
export const isOpenTask = (k: Task) => OPEN.includes(k.status);

const fail = (code: string, message: string): RuleResult => ({ ok: false, code, message });

function bestFittingType(minutes: number): TaskType | null {
  if (minutes >= TASK_MIN.deep) return "deep";
  if (minutes >= TASK_MIN.normal) return "normal";
  if (minutes >= TASK_MIN.light) return "light";
  return null;
}

export function validateAssignment(
  s: AppState,
  a: { roomId: string; staffId: string; taskType: TaskType; instructions: string; reason: string },
  t: SimTime,
): RuleResult {
  const room = s.rooms.find((r) => r.id === a.roomId);
  if (!room) return fail("UNKNOWN_ROOM", `Oda bulunamadı: "${a.roomId}". candidates listesindeki room_id değerlerinden birini kullan.`);
  const staff = s.users.find((u) => u.id === a.staffId);
  if (!staff || staff.role !== "staff")
    return fail("UNKNOWN_STAFF", `Personel bulunamadı ya da rolü personel değil: "${a.staffId}". staff listesindeki id'lerden birini kullan.`);
  if (typeof a.taskType !== "string" || !Object.hasOwn(TASK_MIN, a.taskType)) return fail("INVALID_TYPE", `Geçersiz görev tipi "${a.taskType}"; light, normal ya da deep kullan.`);

  const dup = s.tasks.find((k) => k.roomId === room.id && isOpenTask(k));
  if (dup) {
    const who = s.users.find((u) => u.id === dup.staffId)?.name ?? "başka bir personel";
    return fail("DUPLICATE_TASK", `${room.code} için zaten açık bir görev var (${dup.id}, ${who}). Aynı odaya ikinci görev açılamaz; başka bir oda seç.`);
  }

  const av = roomAvailability(s, room.id, t);
  if (av.status === "NOT_NOW")
    return fail("ROOM_NOT_AVAILABLE", `${room.code} şu an uygun değil (NOT_NOW: ${av.reason}). Bu odaya görev atanamaz; başka bir aday seç.`);
  if (av.status === "SKIP")
    return fail("ROOM_NOT_AVAILABLE", `${room.code} için bugün temizlik istenmiyor (SKIP). Bu odaya görev atanamaz.`);

  if (!needsCleaning(s, room, t)) return fail("NOT_NEEDED", `${room.code} zaten temiz; şu an temizlenmesi gerekmiyor.`);

  if (av.windowEnd !== null) {
    const left = av.windowEnd - t;
    const need = TASK_MIN[a.taskType];
    if (left < need) {
      const fit = bestFittingType(left);
      return fail(
        "WINDOW_TOO_SHORT",
        fit
          ? `Pencere ${left} dk ('${a.taskType}' ${need} dk sürer); '${fit}' dene.`
          : `Pencere ${left} dk; hiçbir görev tipi sığmıyor (en kısa 'light' ${TASK_MIN.light} dk). Bu odayı atla.`,
      );
    }
  }

  const open = s.tasks.filter((k) => k.staffId === staff.id && isOpenTask(k)).length;
  if (open >= MAX_QUEUE)
    return fail("STAFF_OVERLOADED", `${staff.name} zaten ${open} açık göreve sahip (en fazla ${MAX_QUEUE}). Başka bir personel seç.`);

  if (room.type === "office") {
    const leak = privacyLeakFor(s, a.instructions, a.reason);
    if (leak)
      return fail(
        "PRIVACY_LEAK",
        `Talimat/gerekçe hocanın nerede olduğunu ele veriyor ("${leak}"). Hocanın yerini yazma; sadece odanın ne zamana kadar uygun olduğunu söyle.`,
      );
  }
  return { ok: true };
}

/** Gecikmiş ofis (≥ OVERDUE_DAYS gün, bugün temizlenmemiş) mi? */
export function isOverdueOffice(s: AppState, roomId: string, t: SimTime): boolean {
  const room = s.rooms.find((r) => r.id === roomId);
  if (!room || room.type !== "office") return false;
  if (room.lastCleanedAt === null) return true;
  if (room.lastCleanedAt >= startOfDay(t)) return false;
  return dayIndex(t) - dayIndex(room.lastCleanedAt) >= OVERDUE_DAYS;
}

/** Kullanıcı gecikmiş bir ofisin sakini mi? (ajan yalnızca bunlara zaman önerisi gönderebilir) */
export function isOverdueOccupant(s: AppState, userId: string, t: SimTime): boolean {
  const u = s.users.find((x) => x.id === userId);
  if (!u || u.role !== "academic") return false;
  return u.roomIds.some((rid) => isOverdueOffice(s, rid, t));
}

export function validateNotify(
  s: AppState,
  n: { userId: string; message: string; kind?: "suggest_slot" },
  t: SimTime,
): RuleResult {
  const user: User | undefined = s.users.find((u) => u.id === n.userId);
  if (!user) return fail("UNKNOWN_USER", `Kullanıcı bulunamadı: "${n.userId}".`);
  const msg = (n.message ?? "").trim();
  if (!msg) return fail("EMPTY_MESSAGE", "Mesaj boş olamaz.");
  if (msg.length > MAX_NOTIFY_LEN)
    return fail("MESSAGE_TOO_LONG", `Mesaj ${msg.length} karakter; en fazla ${MAX_NOTIFY_LEN} karakter olmalı. Kısalt.`);
  if ((n.kind === "suggest_slot" || user.role === "academic") && !isOverdueOccupant(s, user.id, t))
    return fail(
      "NOTIFY_NOT_ALLOWED",
      `${user.id} kullanıcısına bildirim gönderilemez: akademisyenlere yalnızca gecikmiş (≥${OVERDUE_DAYS} gün) ofislerin sakinlerine zaman önerisi gidebilir.`,
    );
  if (n.kind === "suggest_slot") {
    const day = dayIndex(t);
    const already = s.notifications.some((x) => x.userId === user.id && x.kind === "suggest_slot" && dayIndex(x.ts) === day);
    if (already) return fail("DUPLICATE_SUGGESTION", `${user.id} kullanıcısına bugün zaten bir zaman önerisi gönderildi; tekrar gönderme.`);
  }
  if (user.role === "staff") {
    const leak = privacyLeakFor(s, msg);
    if (leak)
      return fail("PRIVACY_LEAK", `Personele giden mesaj hocanın kimliğini ya da nerede olduğunu ele veriyor ("${leak}"). Sadece odanın ne zamana kadar uygun olduğunu yaz.`);
  }
  return { ok: true };
}

export function validateDefer(s: AppState, d: { roomId: string; until: SimTime }, t: SimTime): RuleResult {
  const room = s.rooms.find((r) => r.id === d.roomId);
  if (!room) return fail("UNKNOWN_ROOM", `Oda bulunamadı: "${d.roomId}".`);
  if (s.tasks.some((k) => k.roomId === room.id && k.status === "in_progress"))
    return fail("TASK_IN_PROGRESS", `${room.code} şu an temizleniyor; ertelenemez.`);
  if (!Number.isFinite(d.until) || d.until <= t)
    return fail("INVALID_TIME", `Erteleme saati şu andan (${fmtHHMM(t)}) sonra olmalı.`);
  const eod = endOfDay(t);
  if (d.until > eod) return fail("INVALID_TIME", `En geç ${fmtHHMM(eod)}'e kadar ertelenebilir.`);
  return { ok: true };
}

const CANCELLABLE_BY_AGENT: Task["createdBy"][] = ["agent", "fallback", "single"];

/**
 * Görev iptali kuralı. Ajan (by = "agent" vb.) yalnızca kendi açtığı, başlamamış (assigned) görevleri iptal edebilir.
 * by = "admin" ise başlamamış her görev (assigned/planned) iptal edilebilir.
 */
export function validateCancel(s: AppState, taskId: string, by: string): RuleResult {
  const task = s.tasks.find((k) => k.id === taskId);
  if (!task) return fail("NOT_FOUND", `Görev bulunamadı: "${taskId}".`);
  const code = s.rooms.find((r) => r.id === task.roomId)?.code ?? task.roomId;
  if (by === "admin") {
    if (task.status !== "assigned" && task.status !== "planned")
      return fail("INVALID_STATE", `${code} görevi '${task.status}' durumunda; yalnızca başlamamış görevler iptal edilebilir.`);
    return { ok: true };
  }
  if (task.status !== "assigned")
    return fail("INVALID_STATE", `${code} görevi '${task.status}' durumunda; yalnızca başlamamış (assigned) görevler iptal edilebilir.`);
  if (!CANCELLABLE_BY_AGENT.includes(task.createdBy))
    return fail("NOT_ALLOWED", `${code} görevi ajan tarafından açılmadı (${task.createdBy}); iptal edilemez.`);
  return { ok: true };
}
