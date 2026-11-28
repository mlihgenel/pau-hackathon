// Algılama: binanın anlık durumundan aday odalar, skor kırılımları, personel ve gecikmiş odalar.
import type { AgentEvent, AppState, Availability, Room, SimTime, Task, TaskType } from "./types";
import { dayIndex, dayToDate, endOfDay, fmtHHMM, fmtTR, hhmmToMin, minuteOfDay, TASK_MIN, weekdayOf } from "./time";
import { needsCleaning, occupantsOf, roomAvailability } from "./availability";
import { MAX_QUEUE } from "./rules";

export interface ScorePart { label: string; points: number }
export interface Pos { floor: 1 | 2; x: number; y: number }

export interface StaffInfo {
  id: string; name: string; floor: 1 | 2;
  pos: Pos; posCode: string | null;
  openTasks: number; active: boolean;     // active: başlamış (in_progress) görevi var
  openTaskRooms: string[];
}

export interface Candidate {
  roomId: string; code: string; type: Room["type"]; floor: 1 | 2; x: number; y: number;
  status: Availability; why: string; publicLabel: string;
  windowEnd: SimTime | null; minutesLeft: number;
  score: number; breakdown: ScorePart[];
  notes: string[]; urgent: boolean; suggestedType: TaskType;
  plannedTaskId: string | null;
}

export interface OpenTaskInfo {
  id: string; roomId: string; code: string; staffId: string | null; staffName: string | null;
  status: Task["status"]; taskType: TaskType; windowEnd: SimTime | null; scheduledFor: SimTime | null;
  startedAt: SimTime | null;
}

export interface OverdueInfo {
  roomId: string; code: string; days: number | null;
  occupants: { id: string; name: string }[];
  notifiedToday: boolean;                 // sakinlerden birine bugün zaman önerisi gitti mi
}

export interface Perception {
  now: SimTime; events: AgentEvent[];
  staff: StaffInfo[]; candidates: Candidate[]; openTasks: OpenTaskInfo[]; overdue: OverdueInfo[];
  hasWork: boolean;
}

export const OVERDUE_DAYS = 3;
const OPEN: Task["status"][] = ["assigned", "in_progress"];

export const isOpen = (t: Task) => OPEN.includes(t.status);

export function daysSinceClean(room: Room, t: SimTime): number | null {
  return room.lastCleanedAt == null ? null : dayIndex(t) - dayIndex(room.lastCleanedAt);
}

/** Personel ile oda arasındaki mesafe: 10 × kat farkı + |dx| + |dy|. */
export function distance(a: Pos, b: Pos): number {
  return 10 * Math.abs(a.floor - b.floor) + Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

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

function scoreRoom(s: AppState, room: Room, t: SimTime, status: Availability, minutesLeft: number, urgent: boolean) {
  const parts: ScorePart[] = [];
  if (room.type === "office") {
    const d = daysSinceClean(room, t);
    parts.push(d == null
      ? { label: "Hiç temizlenmemiş", points: 45 }
      : { label: `${d} gündür temizlenmedi`, points: Math.min(45, 15 * d) });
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
  if (status === "UNKNOWN") parts.push({ label: "Durum bilinmiyor", points: -20 });
  const raw = parts.reduce((a, p) => a + p.points, 0);
  return { score: Math.max(0, Math.min(100, raw)), breakdown: parts };
}

function suggestType(minutesLeft: number, hint: TaskType | null): TaskType {
  let type: TaskType = minutesLeft < 25 ? "light" : hint ?? "normal";
  if (TASK_MIN[type] > minutesLeft) type = TASK_MIN.normal <= minutesLeft ? "normal" : "light";
  return type;
}

export function buildPerception(s: AppState, t: SimTime = s.simNow, events: AgentEvent[] = []): Perception {
  const staff = staffInfo(s);
  const openTasks: OpenTaskInfo[] = s.tasks
    .filter((x) => isOpen(x) || x.status === "planned")
    .map((x) => ({
      id: x.id, roomId: x.roomId, code: s.rooms.find((r) => r.id === x.roomId)?.code ?? x.roomId,
      staffId: x.staffId, staffName: s.users.find((u) => u.id === x.staffId)?.name ?? null,
      status: x.status, taskType: x.taskType, windowEnd: x.windowEnd, scheduledFor: x.scheduledFor,
      startedAt: x.startedAt,
    }));

  const candidates: Candidate[] = [];
  for (const room of s.rooms) {
    const roomTasks = s.tasks.filter((x) => x.roomId === room.id);
    if (roomTasks.some(isOpen)) continue;
    const planned = roomTasks.find((x) => x.status === "planned");
    // İleri tarihli planlı görev varsa oda o saate ayrılmıştır; şimdi aday değildir.
    if (planned && planned.scheduledFor != null && planned.scheduledFor > t) continue;
    if (!needsCleaning(s, room, t)) continue;
    const av = roomAvailability(s, room.id, t);
    if (av.status !== "AVAILABLE" && av.status !== "UNKNOWN") continue;
    const end = av.windowEnd ?? endOfDay(t);
    const minutesLeft = Math.max(0, end - t);
    if (minutesLeft < TASK_MIN.light) continue;
    const { score, breakdown } = scoreRoom(s, room, t, av.status, minutesLeft, av.urgent);
    candidates.push({
      roomId: room.id, code: room.code, type: room.type, floor: room.floor, x: room.x, y: room.y,
      status: av.status, why: av.reason, publicLabel: av.publicLabel,
      windowEnd: av.windowEnd, minutesLeft, score, breakdown,
      notes: av.notes, urgent: av.urgent, suggestedType: suggestType(minutesLeft, av.taskTypeHint),
      plannedTaskId: planned?.id ?? null,
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.minutesLeft - b.minutesLeft || a.code.localeCompare(b.code));

  const today = dayIndex(t);
  const overdue: OverdueInfo[] = [];
  for (const room of s.rooms) {
    if (room.type !== "office") continue;
    const d = daysSinceClean(room, t);
    if (d != null && d < OVERDUE_DAYS) continue;
    if (!needsCleaning(s, room, t)) continue;
    const occ = occupantsOf(s, room.id);
    if (!occ.length) continue;
    const notifiedToday = s.notifications.some(
      (n) => n.kind === "suggest_slot" && occ.some((u) => u.id === n.userId) && dayIndex(n.ts) === today,
    );
    overdue.push({ roomId: room.id, code: room.code, days: d, occupants: occ.map((u) => ({ id: u.id, name: u.name })), notifiedToday });
  }

  const free = staff.filter((x) => x.openTasks < MAX_QUEUE);
  const idle = staff.filter((x) => x.openTasks === 0);
  const hasWork =
    (candidates.some((c) => c.status === "AVAILABLE" || c.plannedTaskId) && free.length > 0) ||
    (candidates.some((c) => c.status === "UNKNOWN") && idle.length > 0) ||
    overdue.some((o) => !o.notifiedToday);

  return { now: t, events, staff, candidates, openTasks, overdue, hasWork };
}

/** LLM'e verilen kompakt görünüm (İngilizce anahtar, Türkçe değer). */
export function perceptionForLLM(p: Perception) {
  const hhmm = (x: SimTime | null) => (x == null ? null : fmtHHMM(x));
  return {
    now: fmtTR(p.now),
    events: p.events.map((e) => ({ type: e.type, text: e.text })),
    limits: { max_open_tasks_per_staff: MAX_QUEUE, task_minutes: TASK_MIN },
    staff: p.staff.map((x) => ({
      id: x.id, name: x.name, home_floor: x.floor, position: x.posCode ?? `kat ${x.floor}`,
      open_tasks: x.openTasks, open_task_rooms: x.openTaskRooms, busy_cleaning: x.active,
    })),
    candidates: p.candidates.map((c) => ({
      room_id: c.roomId, code: c.code, type: c.type, floor: c.floor, status: c.status, why: c.why,
      window_end: hhmm(c.windowEnd) ?? "18:00", minutes_left: c.minutesLeft,
      score: c.score, score_breakdown: c.breakdown.map((b) => `${b.label}: ${b.points > 0 ? "+" : ""}${b.points}`),
      notes: c.notes, urgent: c.urgent, suggested_type: c.suggestedType,
      planned_task_id: c.plannedTaskId,
      distance_by_staff: Object.fromEntries(p.staff.map((x) => [x.id, distance(x.pos, c)])),
    })),
    open_tasks: p.openTasks.map((o) => ({
      task_id: o.id, room_id: o.roomId, code: o.code, staff_id: o.staffId, status: o.status,
      task_type: o.taskType, window_end: hhmm(o.windowEnd), scheduled_for: hhmm(o.scheduledFor),
    })),
    overdue: p.overdue.map((o) => ({
      room_id: o.roomId, code: o.code, days_since_clean: o.days,
      occupants: o.occupants.map((u) => ({ user_id: u.id, name: u.name })),
      already_notified_today: o.notifiedToday,
    })),
    tomorrow: dayToDate(dayIndex(p.now) + 1),
  };
}
