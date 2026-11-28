// Görev yaşam döngüsü. emit() ÇAĞIRMAZ: transition() yayılacak olayı döner, route yayar.
import type { AgentEvent, AppState, SimTime, Task, TaskType } from "./types";
import { hhmmDative, needsCleaning, roomAvailability } from "./availability";
import { isOpenTask, validateAssignment, validateDefer } from "./rules";
import { addFlag, addNotification, nextId } from "./store";
import { dayIndex, fmtHHMM, TASK_MIN } from "./time";

export type OpResult = { ok: true; message: string; task?: Task } | { ok: false; code: string; message: string };
export type TransitionResult = OpResult & { event?: AgentEvent };

const KNOCK = "Önce kapıyı çalın.";
const OCCUPIED_MIN = 60;
const BLOCKED_MIN = 30;

const roomOf = (s: AppState, id: string) => s.rooms.find((r) => r.id === id);
const userOf = (s: AppState, id: string | null) => (id ? s.users.find((u) => u.id === id) : undefined);
const codeOf = (s: AppState, roomId: string) => roomOf(s, roomId)?.code ?? roomId;
const nameOf = (s: AppState, id: string | null) => userOf(s, id)?.name ?? id ?? "?";

export function openTasksOf(s: AppState, staffId: string): Task[] {
  return s.tasks.filter((k) => k.staffId === staffId && isOpenTask(k));
}

function clampPriority(p: number): number {
  if (!Number.isFinite(p)) return 50;
  return Math.max(0, Math.min(100, Math.round(p)));
}

/** Notlardaki metinleri talimata (yoksa) ekler. */
function mergeNotes(instructions: string, notes: string[]): string {
  let out = instructions.trim();
  const low = () => out.toLocaleLowerCase("tr");
  for (const n of notes) {
    const txt = n.trim();
    if (!txt || low().includes(txt.toLocaleLowerCase("tr"))) continue;
    out = out ? `${out}${/[.!?]$/.test(out) ? "" : "."} Not: ${txt}` : `Not: ${txt}`;
  }
  return out;
}

export function createTask(
  s: AppState,
  input: { roomId: string; staffId: string; taskType: TaskType; priority: number; instructions: string; reason: string },
  createdBy: Task["createdBy"],
): OpResult {
  const t = s.simNow;
  const v = validateAssignment(s, input, t);
  if (!v.ok) return v;

  const room = roomOf(s, input.roomId)!;
  const staff = userOf(s, input.staffId)!;
  const av = roomAvailability(s, room.id, t);
  const planned = s.tasks.find((k) => k.roomId === room.id && k.status === "planned");

  let instructions = mergeNotes(input.instructions ?? "", av.notes);
  if (av.status === "UNKNOWN" && !instructions.includes(KNOCK)) instructions = `${KNOCK} ${instructions}`.trim();

  const fields = {
    staffId: staff.id,
    status: "assigned" as const,
    priority: clampPriority(input.priority),
    taskType: input.taskType,
    instructions,
    reason: (input.reason ?? "").trim(),
    windowEnd: av.windowEnd,
    createdBy,
    startedAt: null,
    doneAt: null,
  };

  let task: Task;
  if (planned) {
    Object.assign(planned, fields);
    task = planned;
  } else {
    task = { id: nextId(s, "t"), roomId: room.id, scheduledFor: null, createdAt: t, ...fields };
    s.tasks.push(task);
  }

  const until = task.windowEnd !== null ? ` (${hhmmDative(task.windowEnd)} kadar)` : "";
  addNotification(s, staff.id, `Yeni görev: ${room.code}${until}`);
  return { ok: true, message: `${room.code} → ${staff.name} atandı${planned ? " (planlı görev)" : ""}`, task };
}

export function cancelTask(s: AppState, taskId: string, reason: string): OpResult {
  const task = s.tasks.find((k) => k.id === taskId);
  if (!task) return { ok: false, code: "NOT_FOUND", message: `Görev bulunamadı: "${taskId}".` };
  if (task.status !== "assigned" && task.status !== "planned")
    return {
      ok: false,
      code: "INVALID_STATE",
      message: `${codeOf(s, task.roomId)} görevi '${task.status}' durumunda; yalnızca başlamamış (assigned/planned) görevler iptal edilebilir.`,
    };
  task.status = "cancelled";
  const code = codeOf(s, task.roomId);
  if (task.staffId) addNotification(s, task.staffId, `${code} görevi iptal edildi`);
  const why = reason?.trim() ? `: ${reason.trim()}` : "";
  return { ok: true, message: `${code} görevi iptal edildi (${nameOf(s, task.staffId)})${why}`, task };
}

export function transition(
  s: AppState,
  taskId: string,
  action: "start" | "done" | "occupied" | "blocked",
  staffId: string,
  t: SimTime,
): TransitionResult {
  const task = s.tasks.find((k) => k.id === taskId);
  if (!task) return { ok: false, code: "NOT_FOUND", message: `Görev bulunamadı: "${taskId}".` };
  if (task.staffId !== staffId) return { ok: false, code: "NOT_YOUR_TASK", message: "Bu görev size ait değil." };
  const room = roomOf(s, task.roomId);
  const code = room?.code ?? task.roomId;
  const name = nameOf(s, staffId);
  const bad = (): TransitionResult => ({
    ok: false,
    code: "INVALID_TRANSITION",
    message: `Geçersiz geçiş: '${task.status}' durumundaki göreve '${action}' uygulanamaz.`,
  });
  const ev = (type: AgentEvent["type"], text: string): AgentEvent => ({ type, at: t, text });

  switch (action) {
    case "start": {
      if (task.status !== "assigned") return bad();
      task.status = "in_progress";
      task.startedAt = t;
      return { ok: true, message: `${code}: temizlik başladı`, task, event: ev("task_started", `${code}: ${name} temizliğe başladı`) };
    }
    case "done": {
      if (!isOpenTask(task)) return bad();
      task.status = "done";
      task.startedAt ??= t;
      task.doneAt = t;
      if (room) {
        room.lastCleanedAt = t;
        room.lastCleanedBy = staffId;
      }
      return { ok: true, message: `${code} temizlendi`, task, event: ev("task_done", `${code}: ${name} temizliği bitirdi (${fmtHHMM(t)})`) };
    }
    case "occupied": {
      if (!isOpenTask(task)) return bad();
      task.status = "occupied";
      task.doneAt = t;
      addFlag(s, { roomId: task.roomId, kind: "occupied", until: t + OCCUPIED_MIN, reason: "Personel odada birini buldu", by: staffId });
      const who = room?.type === "classroom" ? "personel sınıfı dolu buldu" : "personel hocayı odada buldu";
      return { ok: true, message: `${code}: odada biri var, ${OCCUPIED_MIN} dk sonra tekrar denenecek`, task, event: ev("task_occupied", `${code}: ${who}`) };
    }
    case "blocked": {
      if (!isOpenTask(task)) return bad();
      task.status = "blocked";
      task.doneAt = t;
      addFlag(s, { roomId: task.roomId, kind: "blocked", until: t + BLOCKED_MIN, reason: "Personel odaya giremedi", by: staffId });
      return { ok: true, message: `${code}: odaya girilemedi, ${BLOCKED_MIN} dk sonra tekrar denenecek`, task, event: ev("task_blocked", `${code}: personel odaya giremedi`) };
    }
    default:
      return bad();
  }
}

/** Başlamamış görevleri yeniden denetler; oda artık uygun değilse ya da pencere yetmiyorsa iptal eder. */
export function revalidateOpenTasks(s: AppState, t: SimTime): string[] {
  const out: string[] = [];
  for (const task of s.tasks) {
    if (task.status !== "assigned") continue;
    const room = roomOf(s, task.roomId);
    if (!room) continue;
    const av = roomAvailability(s, room.id, t);
    let why: string | null = null;
    if (av.status === "NOT_NOW" || av.status === "SKIP") why = "oda artık uygun değil";
    else if (!needsCleaning(s, room, t)) why = "oda zaten temizlendi";
    else if (av.windowEnd !== null && av.windowEnd - t < TASK_MIN[task.taskType]) why = "pencere yetmiyor";
    if (why) {
      task.status = "cancelled";
      if (task.staffId) addNotification(s, task.staffId, `${room.code} görevi iptal: ${why}`);
      out.push(`${room.code} görevi iptal (${why}; ${nameOf(s, task.staffId)})`);
    } else {
      task.windowEnd = av.windowEnd;
    }
  }
  return out;
}

/** İleri tarihli her CLEAN_OK override'ın odasında bir planned görev olmasını sağlar; dayanağı kalmayanları siler. */
export function syncPlannedTasks(s: AppState, t: SimTime): string[] {
  const out: string[] = [];
  const cleanOk = s.overrides.filter((o) => o.status === "CLEAN_OK");

  // 1. Dayanağı kalmayan ya da süresi dolan planlı görevleri sil.
  s.tasks = s.tasks.filter((k) => {
    if (k.status !== "planned" || k.createdBy !== "system") return true;
    const code = codeOf(s, k.roomId);
    const backing = cleanOk.some(
      (o) => o.from === k.scheduledFor && (userOf(s, o.userId)?.roomIds.includes(k.roomId) ?? false),
    );
    if (!backing) {
      out.push(`${code} planlı temizlik kaldırıldı`);
      return false;
    }
    if (k.windowEnd !== null && k.windowEnd <= t) {
      out.push(`${code} planlı temizliğin süresi doldu`);
      return false;
    }
    return true;
  });

  // 2. Eksik planlı görevleri oluştur, var olanların talimatını güncelle.
  for (const o of cleanOk) {
    if (o.from <= t) continue;
    const user = userOf(s, o.userId);
    if (!user) continue;
    for (const roomId of user.roomIds) {
      const room = roomOf(s, roomId);
      if (!room || room.type !== "office") continue;
      const av = roomAvailability(s, roomId, o.from);
      const instructions = av.notes.map((n) => `Not: ${n}`).join(" ");
      const existing = s.tasks.find((k) => k.roomId === roomId && k.scheduledFor === o.from && k.status !== "cancelled");
      if (existing) {
        if (existing.status === "planned") {
          existing.instructions = instructions;
          existing.windowEnd = o.until;
          if (av.taskTypeHint) existing.taskType = av.taskTypeHint;
        }
        continue;
      }
      // Aynı odada aynı gün zaten başka bir planlı görev varsa yenisini açma.
      if (s.tasks.some((k) => k.roomId === roomId && k.status === "planned" && k.scheduledFor !== null && dayIndex(k.scheduledFor) === dayIndex(o.from)))
        continue;
      const task: Task = {
        id: nextId(s, "t"),
        roomId,
        staffId: null,
        status: "planned",
        priority: av.urgent ? 90 : 60,
        taskType: av.taskTypeHint ?? "normal",
        instructions,
        reason: `Oda ${fmtHHMM(o.from)} itibarıyla temizliğe uygun.`,
        windowEnd: o.until,
        scheduledFor: o.from,
        createdBy: "system",
        createdAt: t,
        startedAt: null,
        doneAt: null,
      };
      s.tasks.push(task);
      const dayTxt = dayIndex(o.from) === dayIndex(t) ? "" : dayIndex(o.from) === dayIndex(t) + 1 ? "yarın " : `${dayIndex(o.from) - dayIndex(t)} gün sonra `;
      out.push(`${room.code} ${dayTxt}${fmtHHMM(o.from)} için planlandı`);
    }
  }
  return out;
}

/** Saat atlatılırken, atlanan sürede bitmesi gereken açık görevleri "simülasyon" olarak tamamlar. */
export function autoCompleteForJump(s: AppState, t0: SimTime, t1: SimTime): string[] {
  if (!s.settings.autoCompleteOnJump || t1 <= t0) return [];
  const out: string[] = [];
  for (const task of s.tasks) {
    if (!isOpenTask(task)) continue;
    const base = task.startedAt ?? task.createdAt;
    const byWork = base + TASK_MIN[task.taskType] + 10;
    const deadline = task.windowEnd !== null ? Math.min(task.windowEnd, byWork) : byWork;
    if (deadline > t1) continue;
    const doneAt = Math.min(t1, Math.max(base + 1, deadline - 5));
    task.status = "done";
    task.startedAt ??= Math.max(base, doneAt - TASK_MIN[task.taskType]);
    task.doneAt = doneAt;
    task.simulated = true;
    const room = roomOf(s, task.roomId);
    if (room && (room.lastCleanedAt === null || room.lastCleanedAt < doneAt)) {
      room.lastCleanedAt = doneAt;
      room.lastCleanedBy = task.staffId;
    }
    out.push(`${room?.code ?? task.roomId} tamamlandı (simülasyon, ${fmtHHMM(doneAt)}, ${nameOf(s, task.staffId)})`);
  }
  return out;
}

export function deferRoom(s: AppState, roomId: string, until: SimTime, reason: string, by: string): OpResult {
  const v = validateDefer(s, { roomId, until }, s.simNow);
  if (!v.ok) return v;
  addFlag(s, { roomId, kind: "deferred", until, reason: reason?.trim() || "Ertelendi", by });
  return { ok: true, message: `${codeOf(s, roomId)} ${hhmmDative(until)} kadar ertelendi` };
}
