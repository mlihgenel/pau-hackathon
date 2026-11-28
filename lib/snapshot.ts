// İstemciye giden anlık görüntü ve metrikler (saf, durumu değiştirmez).
import type { AppState, Metrics, RoomView, Snapshot, Task } from "./types";
import { cleanState, needsCleaning, roomAvailability } from "./availability";
import { isOpenTask } from "./rules";
import { dayIndex, startOfDay } from "./time";

export const OVERDUE_DAYS = 3;
const LOG_LIMIT = 30;
const NOTIFICATION_LIMIT = 200;

export function daysSince(s: AppState, at: number | null): number | null {
  return at === null ? null : dayIndex(s.simNow) - dayIndex(at);
}

export function computeMetrics(s: AppState): Metrics {
  const t = s.simNow;
  const today = startOfDay(t);
  let cleanedToday = 0, needToday = 0, overdueOffices = 0;
  for (const room of s.rooms) {
    const cleaned = room.lastCleanedAt !== null && room.lastCleanedAt >= today;
    if (cleaned) cleanedToday++;
    const skip = roomAvailability(s, room.id, t).status === "SKIP";
    if (cleaned || (!skip && needsCleaning(s, room, t))) needToday++;
    if (room.type === "office" && !cleaned && !skip) {
      const d = daysSince(s, room.lastCleanedAt);
      if (d === null || d >= OVERDUE_DAYS) overdueOffices++;
    }
  }
  const day = dayIndex(t);
  const occupiedToday = s.tasks.filter((k) => k.status === "occupied" && dayIndex(k.doneAt ?? k.createdAt) === day).length;
  return {
    coveragePct: needToday === 0 ? 100 : Math.round((100 * Math.min(cleanedToday, needToday)) / needToday),
    cleanedToday,
    needToday,
    occupiedToday,
    overdueOffices,
    agentRuns: s.agentLogs.length,
    llmRuns: s.agentLogs.filter((l) => l.mode === "llm" || l.mode === "single").length,
    fallbackRuns: s.agentLogs.filter((l) => l.mode === "fallback").length,
    rejectedTotal: s.agentLogs.reduce((n, l) => n + l.rejected.length, 0),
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

export function buildSnapshot(s: AppState): Snapshot {
  const t = s.simNow;
  const name = (id: string | null) => (id ? (s.users.find((u) => u.id === id)?.name ?? null) : null);

  const rooms: RoomView[] = s.rooms.map((room) => {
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

  const team: Snapshot["team"] = s.users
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

  return {
    simNow: t,
    rooms,
    users: s.users,
    tasks: s.tasks,
    lectures: s.lectures,
    notes: s.notes,
    overrides: s.overrides,
    agentLogs: s.agentLogs.slice(-LOG_LIMIT).reverse(),
    notifications: s.notifications.slice(-NOTIFICATION_LIMIT),
    settings: s.settings,
    agentRunning: s.agent.running,
    metrics: computeMetrics(s),
    team,
  };
}
