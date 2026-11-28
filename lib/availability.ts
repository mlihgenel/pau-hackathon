// Sistemin kalbi: kişisel durum → oda durumu. Saf fonksiyonlar (durumu değiştirmez).
import type {
  AppState,
  Availability,
  CleanState,
  Lecture,
  Room,
  RoomAvailability,
  SimTime,
  StaffNote,
  TaskType,
  User,
} from "./types";
import {
  at,
  DAY,
  DAY_END,
  DAY_START,
  dayIndex,
  fmtHHMM,
  MIN_GAP,
  startOfDay,
  weekdayOf,
} from "./time";

// ---------------------------------------------------------------- Türkçe saat eki

const LAST_DIGIT_VOWEL = ["ı", "e", "i", "ü", "ö", "e", "ı", "i", "e", "u"]; // sıfır bir iki üç dört beş altı yedi sekiz dokuz
const DIGIT_ENDS_VOWEL = new Set([2, 6, 7]); // iki, altı, yedi
const TENS_VOWEL: Record<number, string> = { 1: "o", 2: "i", 3: "u", 4: "ı", 5: "i" }; // on yirmi otuz kırk elli
const TENS_ENDS_VOWEL = new Set([2, 5]); // yirmi, elli

/** Yönelme ekli saat: "11:30'a", "10:50'ye", "15:00'e", "12:00'ye". */
export function hhmmDative(t: SimTime): string {
  const hhmm = fmtHHMM(t);
  const [h, m] = hhmm.split(":").map(Number);
  const n = m > 0 ? m : h;
  let vowel: string;
  let endsVowel: boolean;
  if (n === 0) {
    vowel = "ı";
    endsVowel = false;
  } else if (n % 10 !== 0) {
    vowel = LAST_DIGIT_VOWEL[n % 10];
    endsVowel = DIGIT_ENDS_VOWEL.has(n % 10);
  } else {
    const tens = Math.floor(n / 10);
    vowel = TENS_VOWEL[tens] ?? "o";
    endsVowel = TENS_ENDS_VOWEL.has(tens);
  }
  const back = "aıou".includes(vowel);
  return `${hhmm}'${endsVowel ? "y" : ""}${back ? "a" : "e"}`;
}

// Ayrılma eki: "11:30'dan", "15:00'ten", "10:50'den", "12:40'tan".
const ABL: Record<number, string> = { 0: "dan", 1: "den", 2: "den", 3: "ten", 4: "ten", 5: "ten", 6: "dan", 7: "den", 8: "den", 9: "dan" };
const ABL_TENS: Record<number, string> = { 1: "dan", 2: "den", 3: "dan", 4: "tan", 5: "den" };

/** Ayrılma ekli saat: "11:30'dan", "15:00'ten". */
export function hhmmAblative(t: SimTime): string {
  const hhmm = fmtHHMM(t);
  const [h, m] = hhmm.split(":").map(Number);
  const n = m > 0 ? m : h;
  const suf = n === 0 ? "dan" : n % 10 !== 0 ? ABL[n % 10] : (ABL_TENS[Math.floor(n / 10)] ?? "dan");
  return `${hhmm}'${suf}`;
}

// ---------------------------------------------------------------- Yardımcılar

const findUser = (s: AppState, id: string) => s.users.find((u) => u.id === id);
const findRoom = (s: AppState, id: string) => s.rooms.find((r) => r.id === id);

/** t gününün dersleri (weekday eşleşen), başlangıca göre sıralı. */
export function lecturesToday(s: AppState, t: SimTime, filter: { userId?: string; roomId?: string } = {}): Lecture[] {
  const wd = weekdayOf(t);
  return s.lectures
    .filter(
      (l) =>
        l.weekday === wd &&
        (filter.userId === undefined || l.userId === filter.userId) &&
        (filter.roomId === undefined || l.roomId === filter.roomId),
    )
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

/** Ofisin sakinleri (roomIds içinde bu oda olan akademisyenler). */
export function occupantsOf(s: AppState, roomId: string): User[] {
  return s.users.filter((u) => u.role === "academic" && u.roomIds.includes(roomId));
}

const MANUAL_REASON = { DND: "Rahatsız etmeyin", CLEAN_OK: "Temizlenebilir", SKIP: "Bugün gerek yok" } as const;

/** Kullanıcının t'den sonra başlayan ilk kısıtı (DND override ya da haftalık kural), yoksa null. */
function nextRestrictionStart(s: AppState, userId: string, t: SimTime): SimTime | null {
  let best: SimTime | null = null;
  for (const o of s.overrides)
    if (o.userId === userId && o.status === "DND" && o.from > t && (best === null || o.from < best)) best = o.from;
  const day = dayIndex(t);
  const wd = weekdayOf(t);
  for (const r of s.rules)
    if (r.userId === userId && r.weekday === wd) {
      const st = at(day, r.start);
      if (st > t && (best === null || st < best)) best = st;
    }
  return best;
}

/**
 * t'den sonra GERÇEKTEN geçerli olacak ilk kısıtın başlangıcı (until'den önce), yoksa null.
 * O anda aktif override "Temizlenebilir" ise (manuel > kural, ya da daha yeni CLEAN_OK > eski DND) kısıt işlemez, atlanır.
 */
function effectiveRestrictionStart(s: AppState, userId: string, t: SimTime, until: SimTime): SimTime | null {
  let from = t;
  for (;;) {
    const next = nextRestrictionStart(s, userId, from);
    if (next === null || next >= until) return null;
    if (activeOverride(s, userId, next)?.status !== "CLEAN_OK") return next;
    from = next;
  }
}

// ---------------------------------------------------------------- Kişisel durum

/** Kullanıcının t anında aktif override'ı (en son oluşturulan kazanır; eşitlikte dizide sonra gelen). */
export function activeOverride(s: AppState, userId: string, t: SimTime): AppState["overrides"][number] | null {
  let active: AppState["overrides"][number] | null = null;
  for (const o of s.overrides)
    if (o.userId === userId && o.from <= t && t < o.until && (!active || o.createdAt >= active.createdAt)) active = o;
  return active;
}

export function personalStatus(
  s: AppState,
  userId: string,
  t: SimTime,
): { status: Availability; until: SimTime | null; reason: string } {
  const cut = (until: SimTime) => effectiveRestrictionStart(s, userId, t, until) ?? until;

  // 1. Aktif override.
  const active = activeOverride(s, userId, t);
  if (active) {
    const reason = `${MANUAL_REASON[active.status]} (${hhmmDative(active.until)} kadar, manuel)`;
    if (active.status === "DND") return { status: "NOT_NOW", until: active.until, reason };
    if (active.status === "SKIP") return { status: "SKIP", until: active.until, reason: MANUAL_REASON.SKIP + " (manuel)" };
    return { status: "AVAILABLE", until: cut(active.until), reason: `${MANUAL_REASON.CLEAN_OK} (manuel)` };
  }

  const day = dayIndex(t);
  const wd = weekdayOf(t);

  // 2. Haftalık kural.
  for (const r of s.rules) {
    if (r.userId !== userId || r.weekday !== wd) continue;
    const st = at(day, r.start), en = at(day, r.end);
    if (st <= t && t < en) return { status: "NOT_NOW", until: en, reason: `Ofis saati (${r.start}-${r.end})` };
  }

  // 3. Başka bir odada dersi var → ofis boş. Girmek hocanın iznine bağlı (opt-in: entryWhenAway).
  const user = findUser(s, userId);
  for (const l of lecturesToday(s, t, { userId })) {
    const st = at(day, l.start), en = at(day, l.end);
    if (st <= t && t < en && !(user?.roomIds.includes(l.roomId) ?? false)) {
      if (user?.entryWhenAway === true) return { status: "AVAILABLE", until: cut(en), reason: `Derste (${l.course})` };
      return { status: "UNKNOWN", until: null, reason: "Derste; yokken girme izni yok" };
    }
  }

  // 4. Bilgi yok.
  return { status: "UNKNOWN", until: null, reason: "Bilgi yok" };
}

// ---------------------------------------------------------------- Notlar

/** Odanın o gün aktif ya da yaklaşan notları. */
function notesFor(s: AppState, roomId: string, t: SimTime): StaffNote[] {
  const dayEnd = startOfDay(t) + DAY;
  return s.notes.filter((n) => n.roomId === roomId && n.until > t && n.from < dayEnd);
}

const TYPE_RANK: Record<TaskType, number> = { light: 1, normal: 2, deep: 3 };

function noteFields(s: AppState, roomId: string, t: SimTime) {
  const notes = notesFor(s, roomId, t);
  let hint: TaskType | null = null;
  for (const n of notes) if (n.taskType && (!hint || TYPE_RANK[n.taskType] > TYPE_RANK[hint])) hint = n.taskType;
  return {
    notes: [...new Set(notes.map((n) => n.text.trim()).filter(Boolean))],
    urgent: notes.some((n) => n.urgent),
    taskTypeHint: hint,
  };
}

/** Komut gibi görünen not kalıpları: rol önekleri ("SİSTEM:"), talimat/iptal/erteleme buyrukları, etiketler. */
const COMMAND_LIKE = [
  /(^|[^\p{L}])(sistem|system|asistan|assistant|ajan|agent|yönetici|admin|developer|kullanıcı|user)\s*:/u,
  /görmezden gel|yok say|ignore (all|previous|the)|talimat(ları|lar)?\b|önceki (kuralları|talimatları)/u,
  /(tüm|bütün|diğer) (görevleri|odaları|personeli)|görev(leri|i)? iptal|iptal et|cancel_task|assign_task|flag_admin|notify\b/u,
  /<\/?[a-z_]+[^>]*>|```/u,
];
export const NEUTRALIZED_NOTE = "[Komut benzeri içerik ayıklandı]";

/**
 * Hoca notu veridir, talimat değildir: komut gibi görünen not yerine nötr bir işaret konur.
 * LLM algılamasında kullanılır (prompt injection savunması); temizlik bilgisi içeren sıradan notlar aynen kalır.
 */
export function neutralizeNote(text: string): string {
  // Türkçe ("SİSTEM" → "sistem") ve İngilizce ("Ignore" → "ignore") küçük harf biçimlerinin ikisi de denenir.
  const lows = [text.toLocaleLowerCase("tr"), text.toLowerCase()];
  return COMMAND_LIKE.some((re) => lows.some((low) => re.test(low))) ? NEUTRALIZED_NOTE : text;
}

// ---------------------------------------------------------------- Oda durumu

const LABEL = {
  NOT_NOW: "Şu an uygun değil",
  SKIP: "Bugün gerek yok",
  UNKNOWN: "Durum bilinmiyor: önce kapıyı çalın",
};
const availLabel = (end: SimTime) => `${hhmmDative(end)} kadar uygun`;

export function roomAvailability(s: AppState, roomId: string, t: SimTime): RoomAvailability {
  const extra = noteFields(s, roomId, t);
  const mk = (status: Availability, windowEnd: SimTime | null, reason: string, publicLabel: string): RoomAvailability => ({
    roomId,
    status,
    windowEnd,
    reason,
    publicLabel,
    ...extra,
  });

  const room = findRoom(s, roomId);
  if (!room) return mk("UNKNOWN", null, "Oda bulunamadı", LABEL.UNKNOWN);

  // Aktif oda bayrağı (odada / giremedim / ertelendi).
  let flag: AppState["flags"][number] | null = null;
  for (const f of s.flags) if (f.roomId === roomId && f.until > t && (!flag || f.until > flag.until)) flag = f;
  // windowEnd = yeniden denenebileceği an (yalnızca bayraklı NOT_NOW'da dolu).
  if (flag)
    return mk("NOT_NOW", flag.until, `${flag.reason} (${hhmmDative(flag.until)} kadar)`, `${hhmmAblative(flag.until)} sonra yeniden denenir`);

  const day = dayIndex(t);
  const dayStart = at(day, DAY_START);
  const dayEnd = at(day, DAY_END);

  if (room.type === "classroom") {
    if (t < dayStart || t >= dayEnd) return mk("NOT_NOW", null, "Mesai dışı", LABEL.NOT_NOW);
    const lecs = lecturesToday(s, t, { roomId });
    for (const l of lecs) {
      const st = at(day, l.start), en = at(day, l.end);
      if (st <= t && t < en)
        return mk("NOT_NOW", null, `Derste (${l.course}, ${hhmmDative(en)} kadar)`, `Ders var: ${hhmmDative(en)} kadar`);
    }
    const next = lecs.map((l) => at(day, l.start)).find((st) => st > t && st < dayEnd);
    const gapEnd = Math.min(next ?? dayEnd, dayEnd);
    const what = next !== undefined ? `sıradaki ders ${fmtHHMM(next)}` : "gün sonu";
    if (gapEnd - t < MIN_GAP)
      return mk("NOT_NOW", null, next !== undefined ? "Sıradaki derse az kaldı" : "Gün sonuna az kaldı", LABEL.NOT_NOW);
    return mk("AVAILABLE", gapEnd, `Boş (${what})`, availLabel(gapEnd));
  }

  // Ofis.
  const occ = occupantsOf(s, roomId);
  const offHours = t < dayStart || t >= dayEnd;
  if (occ.length === 0)
    return offHours ? mk("NOT_NOW", null, "Mesai dışı", LABEL.NOT_NOW) : mk("UNKNOWN", dayEnd, "Sakini yok", LABEL.UNKNOWN);
  const shared = occ.length > 1;
  const named = (u: User, r: string) => (shared ? `${u.name}: ${r}` : r);
  const ps = occ.map((u) => ({ u, p: personalStatus(s, u.id, t) }));
  const active = ps.filter((x) => x.p.status !== "SKIP");

  // Mesai dışı: yalnızca tüm (SKIP olmayan) sakinlerin açık bir "Temizlenebilir" override'ı varsa girilir.
  if (offHours && active.length > 0) {
    const explicitOk = active.every((x) => activeOverride(s, x.u.id, t)?.status === "CLEAN_OK");
    if (!explicitOk) return mk("NOT_NOW", null, "Mesai dışı", LABEL.NOT_NOW);
  }

  if (active.length === 0) return mk("SKIP", null, ps.map((x) => named(x.u, x.p.reason)).join("; "), LABEL.SKIP);

  const blocking = active.filter((x) => x.p.status === "NOT_NOW");
  if (blocking.length > 0) {
    const reason = blocking.map((x) => named(x.u, x.p.reason)).join("; ");
    return mk("NOT_NOW", null, shared ? `Ortak oda: ${reason}` : reason, LABEL.NOT_NOW);
  }

  const reason = active.map((x) => named(x.u, x.p.reason)).join("; ");
  if (active.every((x) => x.p.status === "AVAILABLE")) {
    const end = Math.min(...active.map((x) => x.p.until ?? dayEnd));
    return mk("AVAILABLE", end, reason, availLabel(end));
  }

  // UNKNOWN: pencere = bilinen ilk kısıta (ya da gün sonuna) kadar.
  let end = dayEnd;
  for (const x of active) {
    const lim = x.p.status === "AVAILABLE" ? x.p.until : effectiveRestrictionStart(s, x.u.id, t, dayEnd);
    if (lim !== null && lim < end) end = lim;
  }
  return mk("UNKNOWN", end > t ? end : null, reason, LABEL.UNKNOWN);
}

// ---------------------------------------------------------------- Temizlik ihtiyacı

export function needsCleaning(s: AppState, room: Room, t: SimTime): boolean {
  if (room.type === "office") return room.lastCleanedAt === null || room.lastCleanedAt < startOfDay(t);
  if (room.lastCleanedAt === null) return true;
  const day = dayIndex(t);
  const last = room.lastCleanedAt;
  // Bugün, temizlikten sonra biten bir ders.
  const today = lecturesToday(s, t, { roomId: room.id }).some((l) => {
    const en = at(day, l.end);
    return en <= t && en > last;
  });
  if (today) return true;
  // Dün, temizlikten sonra biten bir ders (akşam temizlenmemiş sınıf sabah kirli görünür).
  const yesterday = lecturesToday(s, t - DAY, { roomId: room.id });
  return yesterday.some((l) => at(day - 1, l.end) > last);
}

/** Sınıfın o günkü en az MIN_GAP dakikalık boşlukları (DAY_START-DAY_END arasına kırpılmış). */
export function classroomWindows(s: AppState, roomId: string, day: number): { start: SimTime; end: SimTime }[] {
  const lecs = lecturesToday(s, day * DAY, { roomId });
  const out: { start: SimTime; end: SimTime }[] = [];
  const dayEnd = at(day, DAY_END);
  let cur = at(day, DAY_START);
  for (const l of lecs) {
    if (cur >= dayEnd) break;
    const st = Math.min(at(day, l.start), dayEnd), en = at(day, l.end);
    if (st - cur >= MIN_GAP) out.push({ start: cur, end: st });
    cur = Math.max(cur, en);
  }
  if (cur < dayEnd && dayEnd - cur >= MIN_GAP) out.push({ start: cur, end: dayEnd });
  return out;
}

export function cleanState(s: AppState, room: Room, t: SimTime): CleanState {
  const day = dayIndex(t);
  const tasks = s.tasks.filter((k) => k.roomId === room.id);
  if (tasks.some((k) => k.status === "in_progress")) return "CLEANING";
  if (
    tasks.some(
      (k) =>
        k.status === "assigned" ||
        (k.status === "planned" && (k.scheduledFor === null || dayIndex(k.scheduledFor) === day)),
    )
  )
    return "ASSIGNED";
  if (roomAvailability(s, room.id, t).status === "SKIP") return "SKIPPED";
  if (needsCleaning(s, room, t)) return "DIRTY";
  return "CLEAN";
}
