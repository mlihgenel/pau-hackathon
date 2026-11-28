// İstemciye giden anlık görüntü ve metrikler (saf, durumu değiştirmez).
import type { AgentLog, AppState, Metrics, RoomView, Snapshot, Task, User } from "./types";
import { classroomWindows, cleanState, needsCleaning, roomAvailability } from "./availability";
import { isOpenTask, OVERDUE_DAYS } from "./rules";
import { dayIndex, startOfDay } from "./time";

export { OVERDUE_DAYS };
const LOG_LIMIT = 30;
const NOTIFICATION_LIMIT = 200;

export function daysSince(s: AppState, at: number | null): number | null {
  return at === null ? null : dayIndex(s.simNow) - dayIndex(at);
}

export function computeMetrics(s: AppState): Metrics {
  const t = s.simNow;
  const today = startOfDay(t);
  let cleanedToday = 0, covered = 0, needToday = 0, overdueOffices = 0;
  for (const room of s.rooms) {
    const cleaned = room.lastCleanedAt !== null && room.lastCleanedAt >= today;
    const dirty = needsCleaning(s, room, t);
    if (cleaned) cleanedToday++;
    // Kapsama: bugün temizlenmiş VE şu an yeniden kirlenmemiş oda "temiz" sayılır.
    const ok = cleaned && !dirty;
    if (ok) covered++;
    const skip = roomAvailability(s, room.id, t).status === "SKIP";
    if (ok || (!skip && dirty)) needToday++;
    if (room.type === "office" && !cleaned && !skip) {
      const d = daysSince(s, room.lastCleanedAt);
      if (d === null || d >= OVERDUE_DAYS) overdueOffices++;
    }
  }
  const day = dayIndex(t);
  const occupiedToday = s.tasks.filter((k) => k.status === "occupied" && dayIndex(k.doneAt ?? k.createdAt) === day).length;
  const fbToday = s.feedback.filter((f) => dayIndex(f.ts) === day);
  return {
    coveragePct: needToday === 0 ? 100 : Math.round((100 * Math.min(covered, needToday)) / needToday),
    cleanedToday,
    needToday,
    occupiedToday,
    overdueOffices,
    agentRuns: s.agentLogs.length,
    llmRuns: s.agentLogs.filter((l) => l.mode === "llm" || l.mode === "single").length,
    fallbackRuns: s.agentLogs.filter((l) => l.mode === "fallback").length,
    rejectedTotal: s.agentLogs.reduce((n, l) => n + l.rejected.length, 0),
    feedbackPositive: fbToday.filter((f) => f.positive).length,
    feedbackNegative: fbToday.filter((f) => !f.positive).length,
  };
}

function activeTaskOf(s: AppState, roomId: string): Task | null {
  const day = dayIndex(s.simNow);
  return (
    s.tasks.find((k) => k.roomId === roomId && k.status === "in_progress") ??
    s.tasks.find((k) => k.roomId === roomId && k.status === "assigned") ??
    s.tasks.find(
      (k) => k.roomId === roomId && k.status === "planned" && (k.scheduledFor === null || dayIndex(k.scheduledFor) === day),
    ) ??
    null
  );
}

function roomViews(s: AppState): RoomView[] {
  const t = s.simNow;
  const name = (id: string | null) => (id ? (s.users.find((u) => u.id === id)?.name ?? null) : null);
  return s.rooms.map((room) => {
    const activeTask = activeTaskOf(s, room.id);
    return {
      ...room,
      availability: roomAvailability(s, room.id, t),
      cleanState: cleanState(s, room, t),
      activeTask,
      staffName: name(activeTask?.staffId ?? null),
      daysSinceClean: daysSince(s, room.lastCleanedAt),
    };
  });
}

function team(s: AppState): Snapshot["team"] {
  return s.users
    .filter((u) => u.role === "staff")
    .map((u) => {
      const open = s.tasks.filter((k) => k.staffId === u.id && isOpenTask(k));
      const cur = open.find((k) => k.status === "in_progress") ?? open[0];
      return {
        staffId: u.id,
        name: u.name,
        roomCode: cur ? (s.rooms.find((r) => r.id === cur.roomId)?.code ?? null) : null,
        status: cur ? (cur.status === "in_progress" ? "in_progress" : "assigned") : "idle",
      };
    });
}

/** Bugünün sınıf boşlukları (≥ MIN_GAP dk, DAY_START-DAY_END'e kırpılmış). */
function todaysClassroomWindows(s: AppState): Snapshot["classroomWindows"] {
  const day = dayIndex(s.simNow);
  return s.rooms
    .filter((r) => r.type === "classroom")
    .map((r) => ({ roomId: r.id, code: r.code, windows: classroomWindows(s, r.id, day) }));
}

export function buildSnapshot(s: AppState): Snapshot {
  return {
    simNow: s.simNow,
    rooms: roomViews(s),
    users: s.users,
    tasks: s.tasks,
    lectures: s.lectures,
    notes: s.notes,
    overrides: s.overrides,
    rules: s.rules,
    feedback: s.feedback,
    classroomWindows: todaysClassroomWindows(s),
    agentLogs: s.agentLogs.slice(0, LOG_LIMIT), // agentLogs yeniden eskiye saklanır (unshift)
    notifications: s.notifications.slice(-NOTIFICATION_LIMIT),
    settings: s.settings,
    agentRunning: s.agent.running,
    metrics: computeMetrics(s),
    team: team(s),
  };
}

/**
 * Personel görünümü (GET /api/state?view=staff): gerekçe, override, not, ders, kural, geri bildirim ve akademisyenler
 * (ad ve kimlik) ayıklanır. Oda durumu yalnızca publicLabel ile gelir; hoca notları yalnızca görev talimatına eklenmiş haliyle görünür.
 */
export function buildStaffSnapshot(s: AppState): Snapshot {
  const staffIds = new Set(s.users.filter((u) => u.role === "staff").map((u) => u.id));
  // Akademisyenler personel görünümüne hiç girmez: kimlikleri bile ad içeriyor (u-ayse…), personel ekranı onlara ihtiyaç duymaz.
  const users: User[] = s.users
    .filter((u) => u.role === "staff")
    .map((u) => ({ id: u.id, name: u.name, role: u.role, roomIds: [], ...(u.floor !== undefined ? { floor: u.floor } : {}) }));
  const rooms: RoomView[] = roomViews(s).map((r) => ({
    ...r,
    availability: { ...r.availability, reason: r.availability.publicLabel, notes: [] },
  }));
  const agentLogs: AgentLog[] = s.agentLogs.slice(0, LOG_LIMIT).map((l) => ({
    id: l.id,
    ts: l.ts,
    trigger: l.trigger,
    mode: l.mode,
    actions: [],
    rejected: [],
    systemActions: l.systemActions,
    summary: "",
    durationMs: l.durationMs,
    error: null,
  }));
  return {
    simNow: s.simNow,
    rooms,
    users,
    tasks: s.tasks,
    lectures: [],
    notes: [],
    overrides: [],
    rules: [],
    feedback: [],
    classroomWindows: todaysClassroomWindows(s),
    agentLogs,
    notifications: s.notifications.filter((n) => staffIds.has(n.userId)).slice(-NOTIFICATION_LIMIT),
    settings: s.settings,
    agentRunning: s.agent.running,
    metrics: computeMetrics(s),
    team: team(s),
  };
}
