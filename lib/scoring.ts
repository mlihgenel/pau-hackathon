// Algılama: binanın anlık durumundan aday odalar, skor kırılımları, personel ve gecikmiş odalar.
// Gizlilik: algılamada akademisyen adı TUTULMAZ (sakinler yalnızca kimlikle, gerekçelerde "Sakin N").
import type { AgentEvent, AppState, Availability, Room, SimTime, Task, TaskType } from "./types";
import { at, DAY_END, DAY_START, dayIndex, dayToDate, endOfDay, fmtHHMM, fmtTR, hhmmToMin, minuteOfDay, startOfDay, TASK_MIN, weekdayOf } from "./time";
import { neutralizeNote, occupantsOf, needsCleaning, roomAvailability } from "./availability";
import { isOverdueOffice, MAX_QUEUE, OVERDUE_DAYS } from "./rules";

export { OVERDUE_DAYS };

export interface ScorePart { label: string; points: number }
export interface Pos { floor: 1 | 2; x: number; y: number }
export interface Slot { date: string; start: string; end: string }

export interface StaffInfo {
  id: string; name: string; floor: 1 | 2;  // floor: personelin kendi katı
  pos: Pos; posCode: string | null;
  openTasks: number; active: boolean;     // active: başlamış (in_progress) görevi var
  openTaskRooms: string[];
}

export interface Candidate {
  roomId: string; code: string; type: Room["type"]; floor: 1 | 2; x: number; y: number;
  status: Availability; why: string; publicLabel: string;
  windowEnd: SimTime | null; minutesLeft: number;
  score: number; breakdown: ScorePart[];
  notes: string[];
  /** Acil: hocanın acil notu YA DA bugün olumsuz geri bildirim (rework). Sıranın önüne geçer, meşgul personele de verilebilir. */
  urgent: boolean;
  rework?: boolean;                       // bugün 👎 aldı (yeniden temizlik)
  suggestedType: TaskType;
  plannedTaskId: string | null;
}

export interface OpenTaskInfo {
  id: string; roomId: string; code: string; staffId: string | null; staffName: string | null;
  status: Task["status"]; taskType: TaskType; windowEnd: SimTime | null; scheduledFor: SimTime | null;
  startedAt: SimTime | null; createdBy: Task["createdBy"];
}

export interface OverdueInfo {
  roomId: string; code: string; days: number | null;
  occupants: string[];                    // yalnızca kullanıcı kimlikleri (isim yok)
  notifiedToday: boolean;                 // sakinlerden birine bugün zaman önerisi gitti mi
  tomorrowWindows: Slot[];                // yarın 08:00-18:00 arasında odanın temizlenebilir (AVAILABLE) olduğu aralıklar
  tomorrowBusy: Slot[];                   // yarın odanın kesin uygun olmadığı (NOT_NOW) aralıklar
}

export interface Perception {
  now: SimTime; events: AgentEvent[];
  staff: StaffInfo[]; candidates: Candidate[]; openTasks: OpenTaskInfo[]; overdue: OverdueInfo[];
  hasWork: boolean;
}

const OPEN: Task["status"][] = ["assigned", "in_progress"];
export const isOpen = (t: Task) => OPEN.includes(t.status);

/**
 * Kuyruk ve kat kuralı (greedy ile hasWork aynı kuralı kullanır):
 * penceresi QUEUE_WINDOW_MIN dakikadan uzun ve acil olmayan bir oda, açık görevi olan personele kuyruklanmaz
 * ve o katta personel varken başka kattan personele verilmez; personel boşalınca (olayla) atanır.
 * Durumu bilinmeyen (UNKNOWN) oda yalnızca boştaki personele verilir; acilse 1 görevli personele de (MAX_QUEUE yine geçerli).
 */
export const QUEUE_WINDOW_MIN = 60;

export function daysSinceClean(room: Room, t: SimTime): number | null {
  return room.lastCleanedAt == null ? null : dayIndex(t) - dayIndex(room.lastCleanedAt);
}

/** Personel ile oda arasındaki mesafe: 10 × kat farkı + |dx| + |dy|. */
export function distance(a: Pos, b: Pos): number {
  return 10 * Math.abs(a.floor - b.floor) + Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Bu personel bu adayı şimdi alabilir mi? (bkz. QUEUE_WINDOW_MIN) */
export function canTake(
  st: Pick<StaffInfo, "openTasks" | "floor">,
  c: Pick<Candidate, "status" | "urgent" | "minutesLeft" | "floor">,
  staff: Pick<StaffInfo, "floor">[],
): boolean {
  if (st.openTasks >= MAX_QUEUE) return false;
  if (c.status === "UNKNOWN" && st.openTasks > 0 && !c.urgent) return false; // bilinmeyen oda yalnızca boştaki personele (acil hariç)
  const pressing = c.urgent || c.minutesLeft <= QUEUE_WINDOW_MIN;
  if (st.openTasks > 0 && !pressing) return false;
  if (st.floor !== c.floor && !pressing && staff.some((x) => x.floor === c.floor)) return false;
  return true;
}

// ---------------------------------------------------------------- İsim ayıklama

/** Metindeki akademisyen adlarını oda koduna çevirir ("Dr. X Y durumunu güncelledi" → "A-205 sakini durumunu güncelledi"). */
export function scrubNames(s: AppState, text: string): string {
  if (!text) return text;
  let out = text;
  const academics = s.users.filter((u) => u.role === "academic").sort((a, b) => b.name.length - a.name.length);
  for (const u of academics) {
    if (!u.name || !out.includes(u.name)) continue;
    const codes = u.roomIds.map((id) => s.rooms.find((r) => r.id === id)?.code ?? id).join("/");
    out = out.split(u.name).join(codes ? `${codes} sakini` : "Bir akademisyen");
  }
  return out;
}

/** İç gerekçedeki sakin adlarını "Sakin 1", "Sakin 2" ile değiştirir (ajan durumu görür, kimi değil). */
function anonymizeReason(s: AppState, roomId: string, reason: string): string {
  let out = reason;
  occupantsOf(s, roomId).forEach((u, i) => {
    if (u.name) out = out.split(u.name).join(`Sakin ${i + 1}`);
  });
  return scrubNames(s, out);
}

// ---------------------------------------------------------------- Personel

function staffInfo(s: AppState): StaffInfo[] {
  return s.users
    .filter((u) => u.role === "staff")
    .map((u) => {
      const mine = s.tasks.filter((t) => t.staffId === u.id);
      const open = mine.filter(isOpen);
      const floor = (u.floor ?? 1) as 1 | 2;
      // Konum: aktif görevin odası → son biten görevin odası → kat varsayılanı
      const active = open.find((t) => t.status === "in_progress") ?? open[open.length - 1];
      const last = active ?? [...mine]
        .filter((t) => t.status === "done" || t.status === "occupied" || t.status === "blocked")
        .sort((a, b) => (a.doneAt ?? a.startedAt ?? a.createdAt) - (b.doneAt ?? b.startedAt ?? b.createdAt))
        .pop();
      const room = last ? s.rooms.find((r) => r.id === last.roomId) : undefined;
      return {
        id: u.id, name: u.name, floor,
        pos: room ? { floor: room.floor, x: room.x, y: room.y } : { floor, x: 0, y: 0 },
        posCode: room?.code ?? null,
        openTasks: open.length,
        active: open.some((t) => t.status === "in_progress"),
        openTaskRooms: open.map((t) => s.rooms.find((r) => r.id === t.roomId)?.code ?? t.roomId),
      };
    });
}

// ---------------------------------------------------------------- Skor

/** Oda bugün olumsuz geri bildirim aldı mı? (recordFeedback odayı yeniden kirli sayar) */
function reworkToday(s: AppState, roomId: string, t: SimTime): boolean {
  return s.feedback.some((f) => f.roomId === roomId && !f.positive && f.ts >= startOfDay(t));
}

function scoreRoom(s: AppState, room: Room, t: SimTime, status: Availability, minutesLeft: number, urgent: boolean) {
  const parts: ScorePart[] = [];
  // Olumsuz geri bildirim (bugün): oda yeniden kirli sayılır (recordFeedback); öne alınır.
  if (reworkToday(s, room.id, t))
    parts.push({ label: "Olumsuz geri bildirim: yeniden temizlik", points: 20 });
  if (room.type === "office") {
    const d = daysSinceClean(room, t);
    parts.push(d == null
      ? { label: "Hiç temizlenmemiş", points: 45 }
      : { label: `${d} gündür temizlenmedi`, points: Math.min(45, 15 * Math.max(1, d)) });
  } else {
    parts.push({ label: "Ders sonrası kirli", points: 30 });
    const mod = minuteOfDay(t);
    const nextStart = s.lectures
      .filter((l) => l.roomId === room.id && l.weekday === weekdayOf(t) && hhmmToMin(l.start) >= mod)
      .map((l) => hhmmToMin(l.start))
      .sort((a, b) => a - b)[0];
    if (nextStart != null && nextStart - mod <= 60) parts.push({ label: "Sıradaki ders 60 dk içinde", points: 20 });
  }
  if (minutesLeft <= 30) parts.push({ label: `Pencere ${minutesLeft} dk (≤30)`, points: 25 });
  else if (minutesLeft <= 60) parts.push({ label: `Pencere ${minutesLeft} dk (≤60)`, points: 15 });
  else parts.push({ label: `Pencere ${minutesLeft} dk`, points: 5 });
  if (urgent) parts.push({ label: "Acil not", points: 40 });
  // UNKNOWN cezası, dün temizlenmiş bir ofisi sıfıra indirmeyecek kadar küçük (aç kalmasın); AVAILABLE yine önde.
  if (status === "UNKNOWN") parts.push({ label: "Durum bilinmiyor (önce kapı çalınır)", points: -10 });
  const raw = parts.reduce((a, p) => a + p.points, 0);
  return { score: Math.max(5, Math.min(100, raw)), breakdown: parts };
}

function suggestType(minutesLeft: number, hint: TaskType | null): TaskType {
  let type: TaskType = minutesLeft < 25 ? "light" : hint ?? "normal";
  if (TASK_MIN[type] > minutesLeft) type = TASK_MIN.normal <= minutesLeft ? "normal" : "light";
  return type;
}

// ---------------------------------------------------------------- Gecikmiş ofisler

/** computeMetrics ile aynı tanım: rules.isOverdueOffice (bugün temizlenmemiş, ≥OVERDUE_DAYS gün ya da hiç) ve SKIP değil. */
export function overdueOffices(s: AppState, t: SimTime = s.simNow): Room[] {
  return s.rooms.filter((room) => isOverdueOffice(s, room.id, t) && roomAvailability(s, room.id, t).status !== "SKIP");
}

const SLOT_STEP = 10;

/** Yarın 08:00-18:00 arasında odanın AVAILABLE (≥20 dk) ve NOT_NOW olduğu aralıklar. */
export function tomorrowSlots(s: AppState, roomId: string, t: SimTime): { windows: Slot[]; busy: Slot[] } {
  const day = dayIndex(t) + 1;
  const date = dayToDate(day);
  const dayStart = at(day, DAY_START);
  const dayEnd = at(day, DAY_END);
  const windows: Slot[] = [];
  const busy: Slot[] = [];
  const slot = (a: SimTime, b: SimTime): Slot => ({ date, start: fmtHHMM(a), end: b >= at(day + 1, "00:00") ? "24:00" : fmtHHMM(b) });
  let busyStart: SimTime | null = null;
  let x = dayStart;
  while (x < dayEnd) {
    const av = roomAvailability(s, roomId, x);
    if (av.status === "NOT_NOW") {
      busyStart ??= x;
      x += SLOT_STEP;
      continue;
    }
    if (busyStart !== null) {
      busy.push(slot(busyStart, x));
      busyStart = null;
    }
    if (av.status === "AVAILABLE") {
      const end = Math.min(av.windowEnd ?? dayEnd, dayEnd);
      if (end - x >= TASK_MIN.normal) windows.push(slot(x, end));
      x = Math.max(end, x + SLOT_STEP);
      continue;
    }
    x += SLOT_STEP;
  }
  if (busyStart !== null) busy.push(slot(busyStart, dayEnd));
  return { windows, busy };
}

// ---------------------------------------------------------------- Algılama

export function buildPerception(s: AppState, t: SimTime = s.simNow, events: AgentEvent[] = []): Perception {
  const staff = staffInfo(s);
  const openTasks: OpenTaskInfo[] = s.tasks
    .filter((x) => isOpen(x) || x.status === "planned")
    .map((x) => ({
      id: x.id, roomId: x.roomId, code: s.rooms.find((r) => r.id === x.roomId)?.code ?? x.roomId,
      staffId: x.staffId, staffName: s.users.find((u) => u.id === x.staffId)?.name ?? null,
      status: x.status, taskType: x.taskType, windowEnd: x.windowEnd, scheduledFor: x.scheduledFor,
      startedAt: x.startedAt, createdBy: x.createdBy,
    }));

  const candidates: Candidate[] = [];
  for (const room of s.rooms) {
    const roomTasks = s.tasks.filter((x) => x.roomId === room.id);
    if (roomTasks.some(isOpen)) continue;
    const today = dayIndex(t);
    // Yalnızca BUGÜNE ait planlı görevler: bugün daha ileri bir saate planlıysa oda o saate ayrılmıştır, şimdi aday değildir.
    // Yarına (ya da sonraya) planlı görev bugünkü temizliği engellemez.
    const plannedToday = roomTasks.filter(
      (x) => x.status === "planned" && (x.scheduledFor === null || dayIndex(x.scheduledFor) === today),
    );
    if (plannedToday.some((x) => x.scheduledFor != null && x.scheduledFor > t)) continue;
    const planned = plannedToday.find((x) => x.scheduledFor === null || x.scheduledFor <= t);
    if (!needsCleaning(s, room, t)) continue;
    const av = roomAvailability(s, room.id, t);
    if (av.status !== "AVAILABLE" && av.status !== "UNKNOWN") continue;
    const end = av.windowEnd ?? endOfDay(t);
    const minutesLeft = Math.max(0, end - t);
    if (minutesLeft < TASK_MIN.light) continue;
    const { score, breakdown } = scoreRoom(s, room, t, av.status, minutesLeft, av.urgent);
    const rework = reworkToday(s, room.id, t);
    candidates.push({
      roomId: room.id, code: room.code, type: room.type, floor: room.floor, x: room.x, y: room.y,
      status: av.status, why: anonymizeReason(s, room.id, av.reason), publicLabel: av.publicLabel,
      windowEnd: av.windowEnd, minutesLeft, score, breakdown,
      notes: av.notes, urgent: av.urgent || rework, rework, suggestedType: suggestType(minutesLeft, av.taskTypeHint),
      plannedTaskId: planned?.id ?? null,
    });
  }
  // Acil adaylar (durumu ne olursa olsun) en önde; sonra AVAILABLE, en son UNKNOWN; sonra skor, kalan süre, kod.
  const rank = (c: Candidate) => (c.urgent ? 0 : c.status === "UNKNOWN" ? 2 : 1);
  candidates.sort((a, b) => rank(a) - rank(b) || b.score - a.score || a.minutesLeft - b.minutesLeft || a.code.localeCompare(b.code));

  const today = dayIndex(t);
  const overdue: OverdueInfo[] = [];
  for (const room of overdueOffices(s, t)) {
    const occ = occupantsOf(s, room.id);
    if (!occ.length) continue;
    const notifiedToday = s.notifications.some(
      (n) => n.kind === "suggest_slot" && occ.some((u) => u.id === n.userId) && dayIndex(n.ts) === today,
    );
    const { windows, busy } = tomorrowSlots(s, room.id, t);
    overdue.push({
      roomId: room.id, code: room.code, days: daysSinceClean(room, t),
      occupants: occ.map((u) => u.id), notifiedToday, tomorrowWindows: windows, tomorrowBusy: busy,
    });
  }

  const hasWork =
    candidates.some((c) => staff.some((st) => canTake(st, c, staff))) ||
    overdue.some((o) => !o.notifiedToday);

  const scrubbed = events.map((e) => ({ ...e, text: scrubNames(s, e.text) }));
  return { now: t, events: scrubbed, staff, candidates, openTasks, overdue, hasWork };
}

/**
 * Gecikmiş ofis sakinleri için takma kimlikler (occ-1, occ-2…): kullanıcı kimlikleri ad içerdiği için (u-hakan) LLM'e
 * gerçek kimlik gitmez. Aynı algılamadan her zaman aynı eşleme çıkar; ajan notify'da takma kimliği geri çevirir.
 */
export function occupantAliases(p: Pick<Perception, "overdue">): Map<string, string> {
  const byUser = new Map<string, string>();
  for (const o of p.overdue) for (const id of o.occupants) if (!byUser.has(id)) byUser.set(id, `occ-${byUser.size + 1}`);
  return byUser;
}

/** LLM'e verilen kompakt görünüm (İngilizce anahtar, Türkçe değer). Akademisyen adı ve kimliği içermez. */
export function perceptionForLLM(p: Perception) {
  const hhmm = (x: SimTime | null) => (x == null ? null : fmtHHMM(x));
  const alias = occupantAliases(p);
  return {
    now: fmtTR(p.now),
    tomorrow: dayToDate(dayIndex(p.now) + 1),
    events: p.events.map((e) => ({ type: e.type, text: e.text })),
    limits: {
      max_open_tasks_per_staff: MAX_QUEUE,
      task_minutes: TASK_MIN,
      queue_only_if_window_minutes_at_most: QUEUE_WINDOW_MIN,
    },
    staff: p.staff.map((x) => ({
      id: x.id, name: x.name, home_floor: x.floor, position: x.posCode ?? `kat ${x.floor}`,
      open_tasks: x.openTasks, open_task_rooms: x.openTaskRooms, busy_cleaning: x.active,
    })),
    candidates: p.candidates.map((c) => ({
      room_id: c.roomId, code: c.code, type: c.type, floor: c.floor, status: c.status, why: c.why,
      // UNKNOWN odada bilinen bir pencere yok: sahte "18:00'e kadar uygun" gerekçesine yol açmasın diye null.
      window_end: c.status === "UNKNOWN" ? null : hhmm(c.windowEnd) ?? "18:00", minutes_left: c.minutesLeft,
      score: c.score, score_breakdown: c.breakdown.map((b) => `${b.label}: ${b.points > 0 ? "+" : ""}${b.points}`),
      notes: c.notes.map(neutralizeNote), urgent: c.urgent, rework_requested: c.rework === true,
      suggested_type: c.suggestedType,
      planned_task_id: c.plannedTaskId,
      distance_by_staff: Object.fromEntries(p.staff.map((x) => [x.id, distance(x.pos, c)])),
    })),
    open_tasks: p.openTasks.map((o) => ({
      task_id: o.id, room_id: o.roomId, code: o.code, staff_id: o.staffId, status: o.status,
      task_type: o.taskType, window_end: hhmm(o.windowEnd), scheduled_for: hhmm(o.scheduledFor),
      created_by: o.createdBy,
    })),
    overdue: p.overdue.map((o) => ({
      room_id: o.roomId, code: o.code, days_since_clean: o.days,
      occupant_ids: o.occupants.map((id) => alias.get(id) ?? id),
      already_notified_today: o.notifiedToday,
      tomorrow_windows: o.tomorrowWindows,
      tomorrow_busy: o.tomorrowBusy,
    })),
  };
}
