// Kesin kurallar: "garantiyi kod verir". Mesajlar Türkçe ve ajanın kararını düzeltmesine yardım eder.
import type { AppState, SimTime, Task, TaskType } from "./types";
import { needsCleaning, roomAvailability } from "./availability";
import { dayIndex, endOfDay, fmtHHMM, TASK_MIN } from "./time";

export type RuleResult = { ok: true } | { ok: false; code: string; message: string };

export const MAX_QUEUE = 2;
export const MAX_NOTIFY_LEN = 280;

/** Personelin göreceği metinde hocanın yerini/etkinliğini ele veren ifadeler. Metin tr küçük harfe çevrilip test edilir. */
export const PRIVACY_RE =
  /(?<!\p{L})(derste|dersteyken|dersinde|dersi var|derse girdi|toplantıda|toplantısı var|izinde|izinli|raporlu|tatilde|evde|hastanede|seminerde|konferansta|sınavda|labda|laboratuvarda|yurt ?dışında|şehir dışında)(?!\p{L})/iu;

/** Gizlilik ihlali varsa eşleşen ifadeyi döner. */
export function privacyLeak(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    if (!t) continue;
    const m = t.toLocaleLowerCase("tr").match(PRIVACY_RE);
    if (m) return m[1];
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
  if (!(a.taskType in TASK_MIN)) return fail("INVALID_TYPE", `Geçersiz görev tipi "${a.taskType}"; light, normal ya da deep kullan.`);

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
    const leak = privacyLeak(a.instructions, a.reason);
    if (leak)
      return fail(
        "PRIVACY_LEAK",
        `Talimat/gerekçe hocanın nerede olduğunu ele veriyor ("${leak}"). Hocanın yerini yazma; sadece odanın ne zamana kadar uygun olduğunu söyle.`,
      );
  }
  return { ok: true };
}

export function validateNotify(
  s: AppState,
  n: { userId: string; message: string; kind?: "suggest_slot" },
  t: SimTime,
): RuleResult {
  const user = s.users.find((u) => u.id === n.userId);
  if (!user) return fail("UNKNOWN_USER", `Kullanıcı bulunamadı: "${n.userId}".`);
  const msg = (n.message ?? "").trim();
  if (!msg) return fail("EMPTY_MESSAGE", "Mesaj boş olamaz.");
  if (msg.length > MAX_NOTIFY_LEN)
    return fail("MESSAGE_TOO_LONG", `Mesaj ${msg.length} karakter; en fazla ${MAX_NOTIFY_LEN} karakter olmalı. Kısalt.`);
  if (n.kind === "suggest_slot") {
    const day = dayIndex(t);
    const already = s.notifications.some((x) => x.userId === user.id && x.kind === "suggest_slot" && dayIndex(x.ts) === day);
    if (already) return fail("DUPLICATE_SUGGESTION", `${user.name} kişisine bugün zaten bir zaman önerisi gönderildi; tekrar gönderme.`);
  }
  if (user.role === "staff") {
    const leak = privacyLeak(msg);
    if (leak)
      return fail("PRIVACY_LEAK", `Personele giden mesaj hocanın nerede olduğunu ele veriyor ("${leak}"). Sadece odanın ne zamana kadar uygun olduğunu yaz.`);
  }
  return { ok: true };
}

export function validateDefer(s: AppState, d: { roomId: string; until: SimTime }, t: SimTime): RuleResult {
  const room = s.rooms.find((r) => r.id === d.roomId);
  if (!room) return fail("UNKNOWN_ROOM", `Oda bulunamadı: "${d.roomId}".`);
  if (!Number.isFinite(d.until) || d.until <= t)
    return fail("INVALID_TIME", `Erteleme saati şu andan (${fmtHHMM(t)}) sonra olmalı.`);
  const eod = endOfDay(t);
  if (d.until > eod) return fail("INVALID_TIME", `En geç ${fmtHHMM(eod)}'e kadar ertelenebilir.`);
  return { ok: true };
}
