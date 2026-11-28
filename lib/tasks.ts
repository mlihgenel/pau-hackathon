// Görev yaşam döngüsü. emit() ÇAĞIRMAZ: transition()/recordFeedback() yayılacak olayı döner, route yayar.
import type { AgentEvent, AppState, Feedback, SimTime, StatusOverride, Task, TaskType } from "./types";
import { hhmmDative, needsCleaning, neutralizeNote, personalStatus, roomAvailability } from "./availability";
import { isOpenTask, privacyLeakFor, validateAssignment, validateDefer } from "./rules";
import { addFlag, addNotification, nextId } from "./store";
import { DAY, dayIndex, endOfDay, fmtHHMM, startOfDay, TASK_MIN } from "./time";

export type OpResult = { ok: true; message: string; task?: Task } | { ok: false; code: string; message: string };
export type TransitionResult = OpResult & { event?: AgentEvent };

const KNOCK = "Önce kapıyı çalın.";
export const SANITIZED_NOTE = "Hocanın notu var: hassas eşyalara dokunmayın.";
const OCCUPIED_MIN = 60;
const BLOCKED_MIN = 30;
/** Planlı görev en fazla bu kadar dakika erken atanabilir (daha erken atamada ayrı görev açılır). */
const PLANNED_EARLY_MIN = 30;
/** Personel boştayken bu kadar dakika başlanmayan atanmış görev iptal edilir, oda yeniden planlanır, yönetici bilgilenir. */
export const UNSTARTED_MIN = 60;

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

/**
 * Hoca notlarını talimata (yoksa) bir kez ekler. Gizlilik denetiminden geçmeyen not, genel bir uyarıyla değiştirilir.
 * Boş metinli notlar (yalnızca acil/tip ipucu) eklenmez.
 */
export function mergeNotes(s: AppState, instructions: string, notes: string[]): { text: string; sanitized: number } {
  let out = (instructions ?? "").trim();
  let sanitized = 0;
  const has = (x: string) => out.toLocaleLowerCase("tr").includes(x.toLocaleLowerCase("tr"));
  for (const n of notes) {
    const txt = (n ?? "").trim();
    if (!txt) continue;
    const leak = privacyLeakFor(s, txt);
    // Not hocanın sözü olarak etiketlenir; komut gibi görünen not (prompt injection) genel bir uyarıya indirgenir.
    const shown = leak ? SANITIZED_NOTE : neutralizeNote(txt);
    const piece = leak ? SANITIZED_NOTE : `Hocanın notu: ${shown}`;
    if (leak) sanitized++;
    if (has(shown)) continue;
    out = out ? `${out}${/[.!?]$/.test(out) ? "" : "."} ${piece}` : piece;
  }
  return { text: out, sanitized };
}

/** Planlı görev şimdi dönüştürülebilir mi? (bugün ve en fazla PLANNED_EARLY_MIN dk erken) */
function convertiblePlanned(k: Task, t: SimTime): boolean {
  return k.scheduledFor === null || (dayIndex(k.scheduledFor) === dayIndex(t) && k.scheduledFor <= t + PLANNED_EARLY_MIN);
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
  const planned = s.tasks.find((k) => k.roomId === room.id && k.status === "planned" && convertiblePlanned(k, t));

  const merged = mergeNotes(s, input.instructions ?? "", av.notes);
  let instructions = merged.text;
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
    assignedAt: t,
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
  addNotification(s, staff.id, `Yeni görev: ${room.code}${until}`, { payload: { taskId: task.id } });
  const extra = merged.sanitized ? "; hassas not genel uyarıyla değiştirildi" : "";
  return { ok: true, message: `${room.code} → ${staff.name} atandı${planned ? " (planlı görev)" : ""}${extra}`, task };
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
  // İptal edilen görev listede "cancelled" olarak kalır; syncPlannedTasks aynı scheduledFor için yenisini açmaz.
  task.status = "cancelled";
  const code = codeOf(s, task.roomId);
  if (task.staffId) addNotification(s, task.staffId, `${code} görevi iptal edildi`, { payload: { taskId: task.id } });
  const why = reason?.trim() ? `: ${reason.trim()}` : "";
  return { ok: true, message: `${code} görevi iptal edildi (${nameOf(s, task.staffId)})${why}`, task };
}

/** Oda temizlenince diğer personele (sınıfsa yöneticilere de) haber verir. */
function notifyCleaned(s: AppState, task: Task, staffId: string | null, at: SimTime): void {
  const room = roomOf(s, task.roomId);
  if (!room) return;
  const text = `${room.code} temizlendi · ${nameOf(s, staffId)} ${fmtHHMM(at)}`;
  for (const u of s.users) {
    const toStaff = u.role === "staff" && u.id !== staffId;
    const toAdmin = u.role === "admin" && room.type === "classroom";
    if (toStaff || toAdmin)
      addNotification(s, u.id, text, {
        kind: "room_cleaned",
        payload: { roomId: room.id, roomCode: room.code, staffId, at, taskId: task.id },
      });
  }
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
      notifyCleaned(s, task, staffId, t);
      return { ok: true, message: `${code} temizlendi`, task, event: ev("task_done", `${code}: ${name} temizliği bitirdi (${fmtHHMM(t)})`) };
    }
    case "occupied": {
      if (!isOpenTask(task)) return bad();
      // Bayraktan ÖNCE hesaplanan pencere: hoca "yok" sanılan pencerede odadaysa pencere bitene kadar tekrar denenmez.
      const av = roomAvailability(s, task.roomId, t);
      const until = Math.max(t + OCCUPIED_MIN, av.status === "AVAILABLE" && av.windowEnd !== null ? av.windowEnd : 0);
      task.status = "occupied";
      task.doneAt = t;
      addFlag(s, { roomId: task.roomId, kind: "occupied", until, reason: "Personel odada birini buldu", by: staffId });
      const who = room?.type === "classroom" ? "personel sınıfı dolu buldu" : "personel hocayı odada buldu";
      return {
        ok: true,
        message: `${code}: odada biri var, ${fmtHHMM(until)} sonrası tekrar denenecek`,
        task,
        event: ev("task_occupied", `${code}: ${who}`),
      };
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

const taskBase = (k: Task): SimTime => k.startedAt ?? k.assignedAt ?? k.createdAt;

/**
 * Açık görevleri yeniden denetler.
 * - assigned: oda artık uygun değilse ya da pencere gerçekten yetmiyorsa iptal eder. Saat atlatmada otomatik tamamlama
 *   açıksa, atamadan itibaren iş pencereye sığıyorsa (base + TASK_MIN ≤ windowEnd) "pencere yetmiyor" iptali yapılmaz.
 * - in_progress: oda artık uygun değilse personele bir kez "kısa sürede bitirin" uyarısı gider.
 */
export function revalidateOpenTasks(s: AppState, t: SimTime): string[] {
  const out: string[] = [];
  const unstarted: string[] = [];
  for (const task of s.tasks) {
    if (task.status !== "assigned" && task.status !== "in_progress") continue;
    const room = roomOf(s, task.roomId);
    if (!room) continue;
    const av = roomAvailability(s, room.id, t);
    const unavailable = av.status === "NOT_NOW" || av.status === "SKIP";

    if (task.status === "in_progress") {
      if (!unavailable || !task.staffId) continue;
      const warned = s.notifications.some(
        (n) => n.userId === task.staffId && n.kind === "info" && (n.payload as { taskId?: string } | undefined)?.taskId === task.id,
      );
      if (warned) continue;
      addNotification(s, task.staffId, `${room.code}: oda artık uygun değil, işinizi kısa sürede bitirin.`, {
        kind: "info",
        payload: { taskId: task.id },
      });
      out.push(`${room.code}: temizlik sürerken oda uygunluğu bitti, ${nameOf(s, task.staffId)} uyarıldı`);
      continue;
    }

    let why: string | null = null;
    if (unavailable) why = "oda artık uygun değil";
    else if (!needsCleaning(s, room, t)) why = "oda zaten temizlendi";
    else if (unstartedTooLong(s, task, t)) {
      why = `${UNSTARTED_MIN} dk içinde başlanmadı`;
      unstarted.push(room.code);
    }
    else if (av.windowEnd !== null && av.windowEnd - t < TASK_MIN[task.taskType]) {
      const fitsFromBase = taskBase(task) + TASK_MIN[task.taskType] <= av.windowEnd;
      if (!(s.settings.autoCompleteOnJump && fitsFromBase)) why = "pencere yetmiyor";
    }
    if (why) {
      task.status = "cancelled";
      if (task.staffId) addNotification(s, task.staffId, `${room.code} görevi iptal: ${why}`, { payload: { taskId: task.id } });
      out.push(`${room.code} görevi iptal (${why}; ${nameOf(s, task.staffId)})`);
    } else {
      task.windowEnd = av.windowEnd;
    }
  }
  if (unstarted.length) notifyAdmins(s, `Başlanmayan görevler iptal edildi, yeniden planlanacak: ${unstarted.join(", ")}`);
  return out;
}

function notifyAdmins(s: AppState, text: string, payload?: unknown): void {
  for (const a of s.users.filter((u) => u.role === "admin")) addNotification(s, a.id, text, { kind: "info", payload });
}

/**
 * Atanmış görev, personel boşta olduğu hâlde UNSTARTED_MIN dakikadır başlanmadı mı?
 * Personelin sürmekte olan işi varsa sıradaki görev beklemede sayılmaz; süre atamadan ya da personelin son bitirdiği
 * (done/occupied/blocked) işten itibaren ölçülür.
 */
function unstartedTooLong(s: AppState, task: Task, t: SimTime): boolean {
  if (task.status !== "assigned" || task.assignedAt === null || !task.staffId) return false;
  let since = task.assignedAt;
  for (const k of s.tasks) {
    if (k.staffId !== task.staffId) continue;
    if (k.status === "in_progress") return false;
    if (k.doneAt !== null && k.doneAt <= t && k.doneAt > since) since = k.doneAt;
  }
  return t - since >= UNSTARTED_MIN;
}

/**
 * Gün devri: önceki günden kalan açık görevleri kapatır (yoksa oda ve personel kapasitesi kalıcı kilitlenir).
 * - assigned → cancelled.
 * - in_progress → cancelled, startedAt korunur ("başlandı ama bitirildi doğrulanmadı"). Oda temizlenmiş sayılmaz,
 *   kirli kalır ve yeniden planlanır; yöneticiye bildirim gider.
 */
export function closeStaleTasks(s: AppState, t: SimTime): string[] {
  const out: string[] = [];
  const unverified: string[] = [];
  const today = dayIndex(t);
  for (const task of s.tasks) {
    if (!isOpenTask(task) || dayIndex(taskBase(task)) >= today) continue;
    const code = codeOf(s, task.roomId);
    const started = task.status === "in_progress";
    task.status = "cancelled";
    const why = started ? "dünkü temizlik bitirildi olarak işaretlenmedi (doğrulanmadı)" : "dünkü görev başlanmadan kapatıldı";
    if (task.staffId) addNotification(s, task.staffId, `${code}: ${why}`, { payload: { taskId: task.id } });
    if (started) unverified.push(code);
    out.push(`${code}: ${why} (${nameOf(s, task.staffId)})`);
  }
  if (unverified.length)
    notifyAdmins(s, `Dünden bitirilmemiş görevler doğrulanmadı, odalar yeniden planlanacak: ${unverified.join(", ")}`);
  return out;
}

/**
 * İleri tarihli her geçerli CLEAN_OK override'ın odasında bir planned görev olmasını sağlar; dayanağı kalmayanları siler.
 * Geçerli = o.from anında hocanın kişisel durumu AVAILABLE (daha yeni bir DND/SKIP onu ezmemiş).
 * Aynı oda + scheduledFor için herhangi bir durumda görev varsa (iptal edilmiş dahil) yenisi açılmaz.
 */
export function syncPlannedTasks(s: AppState, t: SimTime): string[] {
  const out: string[] = [];
  const effective = s.overrides.filter(
    (o) => o.status === "CLEAN_OK" && personalStatus(s, o.userId, o.from).status === "AVAILABLE",
  );

  // 1. Dayanağı kalmayan, süresi dolan ya da artık gerekmeyen planlı görevleri sil.
  s.tasks = s.tasks.filter((k) => {
    if (k.status !== "planned" || k.createdBy !== "system") return true;
    const code = codeOf(s, k.roomId);
    const backing = effective.some(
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
    const room = roomOf(s, k.roomId);
    if (room && k.scheduledFor !== null && !needsCleaning(s, room, Math.max(t, k.scheduledFor))) {
      out.push(`${code} planlı temizlik kaldırıldı (oda bugün zaten temizlendi)`);
      return false;
    }
    return true;
  });

  // 2. Eksik planlı görevleri oluştur, var olanların talimatını güncelle.
  for (const o of effective) {
    if (o.from <= t) continue;
    const user = userOf(s, o.userId);
    if (!user) continue;
    const ps = personalStatus(s, o.userId, o.from);
    const windowEnd = ps.until ?? o.until;
    for (const roomId of user.roomIds) {
      const room = roomOf(s, roomId);
      if (!room || room.type !== "office") continue;
      if (!needsCleaning(s, room, o.from)) continue;
      const av = roomAvailability(s, roomId, o.from);
      const merged = mergeNotes(s, "", av.notes);
      const existing = s.tasks.find((k) => k.roomId === roomId && k.scheduledFor === o.from);
      if (existing) {
        if (existing.status === "planned") {
          existing.instructions = merged.text;
          existing.windowEnd = windowEnd;
          if (av.taskTypeHint) existing.taskType = av.taskTypeHint;
          if (av.urgent) existing.priority = Math.max(existing.priority, 90);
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
        instructions: merged.text,
        reason: `Oda ${fmtHHMM(o.from)} itibarıyla temizliğe uygun.`,
        windowEnd,
        scheduledFor: o.from,
        createdBy: "system",
        createdAt: t,
        assignedAt: null,
        startedAt: null,
        doneAt: null,
      };
      s.tasks.push(task);
      const dayTxt = dayIndex(o.from) === dayIndex(t) ? "" : dayIndex(o.from) === dayIndex(t) + 1 ? "yarın " : `${dayIndex(o.from) - dayIndex(t)} gün sonra `;
      out.push(`${room.code} ${dayTxt}${fmtHHMM(o.from)} için planlandı${merged.sanitized ? " (hassas not genelleştirildi)" : ""}`);
    }
  }
  return out;
}

/** Simülasyonda personelin atamadan sonra odaya varma süresi. */
const SIM_WALK_MIN = 5;
/**
 * Simülasyonun bitişi fark etme gecikmesi (personelin "Bitti"ye geç basması): başlamamış görevde 5 dk, personelin
 * kendisi başlattığı görevde 10 dk (o süre içinde personel kendisi bitirebilir).
 */
const SIM_LAG_MIN = { unstarted: 5, started: 10 } as const;

/**
 * Saat atlatılırken personelin butona bastığını simüle eder (otomatik tamamlama açıksa).
 * - Başlamamış görev atamadan SIM_WALK_MIN dk sonra (planlı görevde en erken scheduledFor'da) başlamış sayılır;
 *   pencereye sığması için gerekirse daha erken. Bitiş = startedAt + TASK_MIN (gerçekçi süre).
 * - Simülasyon bitişten SIM_LAG_MIN sonra (iş pencereye sığıyorsa en geç pencere sonunda) devreye girer;
 *   t1'e kadar devreye giremeyen görev olduğu gibi kalır.
 */
export function autoCompleteForJump(s: AppState, t0: SimTime, t1: SimTime): string[] {
  if (!s.settings.autoCompleteOnJump || t1 <= t0) return [];
  const out: string[] = [];
  for (const task of s.tasks) {
    if (!isOpenTask(task)) continue;
    const need = TASK_MIN[task.taskType];
    const base = Math.max(task.assignedAt ?? task.createdAt, task.scheduledFor ?? -Infinity);
    const startedAt =
      task.startedAt ?? Math.max(base, Math.min(base + SIM_WALK_MIN, (task.windowEnd ?? Infinity) - need));
    const doneAt = startedAt + need;
    const lag = doneAt + (task.startedAt !== null ? SIM_LAG_MIN.started : SIM_LAG_MIN.unstarted);
    const trigger = task.windowEnd !== null && doneAt <= task.windowEnd ? Math.min(lag, task.windowEnd) : lag;
    if (trigger > t1) continue;
    task.status = "done";
    task.startedAt = startedAt;
    task.doneAt = doneAt;
    task.simulated = true;
    const room = roomOf(s, task.roomId);
    if (room && (room.lastCleanedAt === null || room.lastCleanedAt < doneAt)) {
      room.lastCleanedAt = doneAt;
      room.lastCleanedBy = task.staffId;
    }
    notifyCleaned(s, task, task.staffId, doneAt);
    out.push(`${room?.code ?? task.roomId} tamamlandı (simülasyon, ${fmtHHMM(doneAt)}, ${nameOf(s, task.staffId)})`);
  }
  return out;
}

export function deferRoom(s: AppState, roomId: string, until: SimTime, reason: string, by: string): OpResult {
  const v = validateDefer(s, { roomId, until }, s.simNow);
  if (!v.ok) return v;
  addFlag(s, { roomId, kind: "deferred", until, reason: reason?.trim() || "Ertelendi", by });
  const sys = revalidateOpenTasks(s, s.simNow);
  return { ok: true, message: `${codeOf(s, roomId)} ${hhmmDative(until)} kadar ertelendi${sys.length ? ` (${sys.join("; ")})` : ""}` };
}

// ---------------------------------------------------------------- Geri bildirim

export type FeedbackResult =
  | { ok: true; feedback: Feedback; event?: AgentEvent; message: string }
  | { ok: false; code: string; message: string };

/**
 * Hocanın temizlik sonrası 👍/👎 geri bildirimi. Olumsuzsa: yöneticilere bildirim, oda yeniden "temizlenmesi gerekiyor"
 * durumuna düşer ve ajan olayı döner (route yayar).
 */
export function recordFeedback(
  s: AppState,
  input: { userId: string; roomId?: string | null; taskId?: string | null; positive: boolean; comment?: string | null },
): FeedbackResult {
  const t = s.simNow;
  const user = userOf(s, input.userId);
  if (!user) return { ok: false, code: "UNKNOWN_USER", message: `Kullanıcı bulunamadı: "${input.userId}".` };
  const roomId = input.roomId ?? user.roomIds.find((rid) => roomOf(s, rid)?.type === "office") ?? null;
  if (!roomId) return { ok: false, code: "NO_ROOM", message: "Geri bildirim için bir oda gerekli (kullanıcının ofisi yok)." };
  const room = roomOf(s, roomId);
  if (!room) return { ok: false, code: "UNKNOWN_ROOM", message: `Oda bulunamadı: "${roomId}".` };
  // Yalnızca odanın sakini (akademisyen) geri bildirim verebilir: başkası odayı "kirli" yapıp yöneticiye şikâyet düşüremez.
  if (user.role !== "academic" || !user.roomIds.includes(room.id))
    return { ok: false, code: "NOT_YOUR_ROOM", message: `${room.code} için geri bildirimi yalnızca odanın sakini verebilir.` };

  let taskId: string | null = input.taskId ?? null;
  if (taskId) {
    const k = s.tasks.find((x) => x.id === taskId);
    if (!k) return { ok: false, code: "NOT_FOUND", message: `Görev bulunamadı: "${taskId}".` };
    if (k.roomId !== room.id) return { ok: false, code: "ROOM_MISMATCH", message: `${taskId} görevi ${room.code} odasına ait değil.` };
  } else {
    const today = startOfDay(t);
    let best: Task | null = null;
    for (const k of s.tasks)
      if (k.roomId === room.id && k.status === "done" && k.doneAt !== null && k.doneAt >= today && (!best || k.doneAt > (best.doneAt ?? 0)))
        best = k;
    taskId = best?.id ?? null;
  }

  const comment = input.comment?.trim() ? input.comment.trim().slice(0, 500) : null;
  const fb: Feedback = { id: nextId(s, "fb"), userId: user.id, roomId: room.id, taskId, positive: input.positive, comment, ts: t };
  s.feedback.push(fb);
  if (fb.positive) return { ok: true, feedback: fb, message: `${room.code}: olumlu geri bildirim kaydedildi` };

  for (const a of s.users.filter((u) => u.role === "admin"))
    addNotification(s, a.id, `${room.code}: hoca temizlikten memnun değil${comment ? ": " + comment : ""}`, {
      kind: "feedback",
      payload: { roomId: room.id, taskId, feedbackId: fb.id },
    });
  // Oda yeniden temizlenmeli: bugünkü temizlik sayılmaz.
  if (room.lastCleanedAt !== null && room.lastCleanedAt >= startOfDay(t))
    room.lastCleanedAt = room.type === "office" ? startOfDay(t) - 1 : null;
  return {
    ok: true,
    feedback: fb,
    event: { type: "feedback", at: t, text: `${room.code}: olumsuz geri bildirim` },
    message: `${room.code}: olumsuz geri bildirim kaydedildi, oda yeniden temizlenecek`,
  };
}

// ---------------------------------------------------------------- Hoca durum güncellemesi (POST /api/status)

/** Bir durum kalemi en fazla 7 gün sürebilir (kalıcı "Rahatsız etmeyin" konamaz). */
export const MAX_STATUS_DAYS = 7;

export type StatusInput =
  | { userId: string; clear: true }
  | {
      userId: string;
      source: StatusOverride["source"];
      items: { status: StatusOverride["status"]; from: SimTime; until: SimTime }[];
      note?: { text: string; taskType?: TaskType | null; urgent?: boolean } | null;
    };

export type StatusResult = { ok: true; systemActions: string[]; event: AgentEvent } | { ok: false; error: string };

/** Notun personele bir bilgi taşıyıp taşımadığı: metin, acil işareti ya da "normal" dışında bir tip. */
export function noteCarriesInfo(note: { text: string; taskType?: TaskType | null; urgent?: boolean }): boolean {
  return note.text.trim() !== "" || note.urgent === true || (note.taskType != null && note.taskType !== "normal");
}

/** Hocanın manuel durumlarını (ve personel notunu) uygular. Olay metninde hoca adı geçmez (oda kodu). */
export function applyStatus(s: AppState, input: StatusInput): StatusResult {
  const t = s.simNow;
  const user = userOf(s, input.userId);
  if (!user) return { ok: false, error: `Kullanıcı bulunamadı: ${input.userId}` };
  const offices = user.roomIds.filter((rid) => roomOf(s, rid)?.type === "office");
  // Durum yalnızca ofisi olan akademisyene ait olabilir: personel/yönetici override'ı hiçbir odayı etkilemez, anlamsız kayıt bırakır.
  if (user.role !== "academic" || offices.length === 0)
    return { ok: false, error: "Durum yalnızca ofisi olan akademisyenler için ayarlanabilir" };
  const label = offices.map((rid) => codeOf(s, rid)).join(", ") || "Kullanıcı";
  const ev = (text: string, sys: string[]): AgentEvent => ({
    type: "status_changed",
    at: t,
    text: sys.length ? `${text} (${sys.join("; ")})` : text,
  });

  if ("clear" in input) {
    s.overrides = s.overrides.filter((o) => !(o.userId === user.id && o.until > t));
    s.notes = s.notes.filter((n) => !(n.userId === user.id && n.until > t));
    const sys = [...syncPlannedTasks(s, t), ...revalidateOpenTasks(s, t)];
    return { ok: true, systemActions: sys, event: ev(`${label} durumu sıfırlandı`, sys) };
  }

  const note = input.note ?? null;
  if (input.items.length === 0 && !note) return { ok: false, error: "En az bir durum ya da not gerekli" };
  if (note && !noteCarriesInfo(note)) return { ok: false, error: "Not boş: metin, acil işareti ya da görev tipi gerekli" };
  for (const i of input.items)
    if (!Number.isFinite(i.from) || !Number.isFinite(i.until) || i.until <= i.from)
      return { ok: false, error: "until, from'dan büyük olmalı" };

  // En fazla 7 gün: until ≤ from + 7 gün ve ≤ (from gününün sonu) + 7 gün.
  const items = input.items.map((i) => ({
    ...i,
    until: Math.min(i.until, i.from + MAX_STATUS_DAYS * DAY, endOfDay(i.from) + MAX_STATUS_DAYS * DAY),
  }));

  // Yeni durumların tamamen kapsadığı eski override'ları sil.
  s.overrides = s.overrides.filter((o) => !(o.userId === user.id && items.some((i) => i.from <= o.from && o.until <= i.until)));
  for (const i of items)
    s.overrides.push({ id: nextId(s, "o"), userId: user.id, status: i.status, from: i.from, until: i.until, source: input.source, createdAt: t });

  if (note) {
    const until = items.length ? Math.max(...items.map((i) => i.until)) : endOfDay(t);
    s.notes.push({
      id: nextId(s, "note"),
      userId: user.id,
      roomId: offices[0],
      text: note.text.trim(),
      from: t,
      until: Math.max(until, t + 1),
      taskType: note.taskType ?? null,
      urgent: note.urgent ?? false,
    });
  }

  const sys = [...syncPlannedTasks(s, t), ...revalidateOpenTasks(s, t)];
  return { ok: true, systemActions: sys, event: ev(`${label} durumu güncellendi`, sys) };
}
