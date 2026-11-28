// Greedy yedek algoritma: deterministik, LLM'siz. Aynı girdiye her seferinde aynı çıktıyı verir.
import type { AppState, TaskType } from "./types";
import { dayIndex, dayToDate } from "./time";
import { addNotification } from "./store";
import { hhmmDative } from "./availability";
import { MAX_QUEUE, validateNotify, type RuleResult } from "./rules";
import { createTask, type OpResult } from "./tasks";
import { distance, type Candidate, type Perception, type StaffInfo } from "./scoring";

/** ctx.apply: doğrula + uygula + günlüğe yaz. "OK: ..." ya da "REDDEDİLDİ (KOD): ..." döner. */
export type ApplyFn = (tool: string, input: unknown, fn: () => OpResult | RuleResult) => string;

/** Kat değiştirmenin ek maliyeti (personel kendi katında kalmayı tercih eder). */
const OFF_FLOOR_PENALTY = 15;

export const SUGGEST_START = "12:00";
export const SUGGEST_END = "13:00";

export function overdueMessage(code: string, days: number | null): string {
  const d = days == null ? "uzun süredir" : `${days} gündür`;
  return `Odanız (${code}) ${d} temizlenemedi. Yarın ${SUGGEST_START}-${SUGGEST_END} uygun mu?`;
}

export function suggestPayload(s: AppState) {
  return { date: dayToDate(dayIndex(s.simNow) + 1), start: SUGGEST_START, end: SUGGEST_END };
}

/** Bildirimi doğrulayıp gönderen ortak işlem (greedy ve ajan araçları kullanır). */
export function sendNotify(
  s: AppState,
  userId: string,
  message: string,
  kind?: "suggest_slot",
  payload?: unknown,
): OpResult | RuleResult {
  const r = validateNotify(s, { userId, message, kind }, s.simNow);
  if (!r.ok) return r;
  addNotification(s, userId, message.trim(), kind ? { kind, payload } : undefined);
  const name = s.users.find((u) => u.id === userId)?.name ?? userId;
  return { ok: true, message: `${name} bilgilendirildi` };
}

function defaultInstructions(c: Candidate, type: TaskType): string {
  const base =
    type === "light" ? "Hızlı temizlik: çöpler ve yüzeyler." :
    type === "deep" ? "Kapsamlı temizlik." :
    c.type === "classroom" ? "Sınıf temizliği: sıralar, tahta, çöpler." : "Standart ofis temizliği.";
  return c.notes.length ? `${base} ${c.notes.join(" ")}` : base;
}

/**
 * Personel ekranındaki "AiReason" kutusuna gider: hocanın adı, konumu ya da ne yaptığı ASLA yazılmaz.
 * Örnek: "Ders programına göre oda 11:50'ye kadar uygun, en yakın sensin."
 */
export function greedyReason(c: Candidate, nearest: boolean): string {
  const who = nearest ? "en yakın sensin" : "uygun personel sensin";
  if (c.status === "UNKNOWN") return `Oda durumu bilinmiyor, önce kapıyı çal; ${who}.`;
  const what = c.type === "classroom" ? "sınıf" : "oda";
  const until = c.windowEnd != null ? `${hhmmDative(c.windowEnd)} kadar uygun` : "gün sonuna kadar uygun";
  const bySchedule = c.type === "classroom" || /^derste/i.test(c.why) ? "Ders programına göre " : "";
  const head = bySchedule ? `${bySchedule}${what}` : what.charAt(0).toLocaleUpperCase("tr") + what.slice(1);
  const urgent = c.urgent ? " Acil not var." : "";
  return `${head} ${until} (pencere ${c.minutesLeft} dk), ${who}.${urgent}`;
}

function cost(st: StaffInfo, c: Candidate): number {
  return st.openTasks * 20 + distance(st.pos, c) + (st.floor !== c.floor ? OFF_FLOOR_PENALTY : 0);
}

/**
 * Adaylar skor sırasına göre; her biri için en düşük maliyetli uygun personel.
 * UNKNOWN odalar yalnızca AVAILABLE adaylar bittikten sonra ve yalnızca boştaki (0 görevli) personele verilir.
 * Ret gelirse sıradaki adaya geçilir.
 */
export function runGreedy(s: AppState, p: Perception, apply: ApplyFn): { assigned: number; notified: number } {
  const staff = p.staff.map((x) => ({ ...x, pos: { ...x.pos } }));
  let assigned = 0;
  type St = (typeof staff)[number];
  const tryAssign = (c: Candidate, st: St, pool: St[]): boolean => {
    const nearest = Math.min(...pool.map((x) => distance(x.pos, c))) === distance(st.pos, c);
    const type = c.suggestedType;
    const instructions = defaultInstructions(c, type);
    const reason = greedyReason(c, nearest);
    const input = { staff_id: st.id, room_id: c.roomId, priority: c.score, task_type: type, instructions, reason };
    const res = apply("assign_task", input, () =>
      createTask(
        s,
        { roomId: c.roomId, staffId: st.id, taskType: type, priority: c.score, instructions, reason },
        "fallback",
      ),
    );
    if (!res.startsWith("OK")) return false;
    assigned++;
    st.openTasks++;
    st.pos = { floor: c.floor, x: c.x, y: c.y };
    return true;
  };

  // 1. AVAILABLE (ve zamanı gelmiş planlı) adaylar: skor sırasıyla, her birine en düşük maliyetli personel.
  for (const c of p.candidates.filter((x) => x.status !== "UNKNOWN")) {
    const pool = staff.filter((st) => st.openTasks < MAX_QUEUE);
    const best = pool
      .map((st, i) => ({ st, i, cost: cost(st, c) }))
      .sort((a, b) => a.cost - b.cost || a.i - b.i)[0];
    if (best) tryAssign(c, best.st, pool);
  }

  // 2. UNKNOWN adaylar: yalnızca boştaki personele, her birine kendisine en uygun (skor − maliyet) tek oda.
  const unknowns = p.candidates.filter((x) => x.status === "UNKNOWN");
  const taken = new Set<string>();
  for (const st of staff.filter((x) => x.openTasks === 0)) {
    const ranked = unknowns
      .filter((c) => !taken.has(c.roomId))
      .map((c) => ({ c, v: c.score - cost(st, c) }))
      .sort((a, b) => b.v - a.v || a.c.code.localeCompare(b.c.code));
    const pool = staff.filter((x) => x.openTasks === 0);
    for (const { c } of ranked) {
      taken.add(c.roomId);
      if (tryAssign(c, st, pool)) break;
    }
  }

  let notified = 0;
  for (const o of p.overdue) {
    if (o.notifiedToday) continue;
    for (const u of o.occupants) {
      const message = overdueMessage(o.code, o.days);
      const res = apply("notify", { user_id: u.id, message, suggest_slot: suggestPayload(s) }, () =>
        sendNotify(s, u.id, message, "suggest_slot", suggestPayload(s)),
      );
      if (res.startsWith("OK")) notified++;
    }
  }
  return { assigned, notified };
}
