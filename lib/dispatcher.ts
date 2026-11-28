// Greedy yedek algoritma: deterministik, LLM'siz. Aynı girdiye her seferinde aynı çıktıyı verir.
import type { AppState, TaskType } from "./types";
import { dayIndex, dayToDate } from "./time";
import { addNotification } from "./store";
import { hhmmDative } from "./availability";
import { validateNotify, type RuleResult } from "./rules";
import { createTask, type OpResult } from "./tasks";
import { canTake, distance, type Candidate, type OverdueInfo, type Perception, type Slot, type StaffInfo } from "./scoring";

/** ctx.apply: doğrula + uygula + günlüğe yaz. "OK: ..." ya da "REDDEDİLDİ (KOD): ..." döner. */
export type ApplyFn = (tool: string, input: unknown, fn: () => OpResult | RuleResult) => string;

/** Kat değiştirmenin ek maliyeti (personel kendi katında kalmayı tercih eder). */
const OFF_FLOOR_PENALTY = 15;

export const SUGGEST_START = "12:00";
export const SUGGEST_END = "13:00";

/** Greedy zaman önerisi: yarınki ilk uygun pencere (sakin derste ve giriş izinli), yoksa sabit 12:00-13:00. */
export function greedySlot(s: AppState, o: Pick<OverdueInfo, "tomorrowWindows">): Slot {
  return o.tomorrowWindows[0] ?? { date: dayToDate(dayIndex(s.simNow) + 1), start: SUGGEST_START, end: SUGGEST_END };
}

export function overdueMessage(code: string, days: number | null, slot: Slot): string {
  const d = days == null ? "uzun süredir" : `${days} gündür`;
  return `Odanız (${code}) ${d} temizlenemedi. Yarın ${slot.start}-${slot.end} uygun mu?`;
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
  const u = s.users.find((x) => x.id === userId);
  // Ajan günlüğünde isim yerine rol/oda: personel adı, akademisyen için ofis kodu.
  const who = !u ? userId : u.role === "academic"
    ? `${u.roomIds.map((id) => s.rooms.find((r) => r.id === id)?.code ?? id).join("/") || u.id} sakini`
    : u.name;
  return { ok: true, message: `${who} bilgilendirildi` };
}

/** Oda notları burada EKLENMEZ: createTask notları gizlilik denetiminden geçirip kendisi ekler. */
function defaultInstructions(c: Candidate, type: TaskType): string {
  return type === "light" ? "Hızlı temizlik: çöpler ve yüzeyler." :
    type === "deep" ? "Kapsamlı temizlik." :
    c.type === "classroom" ? "Sınıf temizliği: sıralar, tahta, çöpler." : "Standart ofis temizliği.";
}

/**
 * Personel ekranındaki "AiReason" kutusuna gider: hocanın adı, konumu ya da ne yaptığı ASLA yazılmaz,
 * ders programına da atıf yapılmaz. Örnek: "Oda 11:50'ye kadar uygun (pencere 60 dk), en yakın sensin."
 */
export function greedyReason(c: Candidate, nearest: boolean): string {
  const who = nearest ? "en yakın sensin" : "uygun personel sensin";
  if (c.status === "UNKNOWN") {
    const urgent = c.rework ? " Yeniden temizlik istendi." : c.urgent ? " Acil not var." : "";
    return `Oda durumu bilinmiyor, önce kapıyı çal; ${who}.${urgent}`;
  }
  const what = c.type === "classroom" ? "Sınıf" : "Oda";
  const until = c.windowEnd != null ? `${hhmmDative(c.windowEnd)} kadar uygun` : "gün sonuna kadar uygun";
  const urgent = c.rework ? " Yeniden temizlik istendi." : c.urgent ? " Acil not var." : "";
  return `${what} ${until} (pencere ${c.minutesLeft} dk), ${who}.${urgent}`;
}

function cost(st: StaffInfo, c: Candidate): number {
  return st.openTasks * 20 + distance(st.pos, c) + (st.floor !== c.floor ? OFF_FLOOR_PENALTY : 0);
}

/**
 * Adaylar skor sırasına göre; her biri için kuyruk/kat kuralına (canTake) uyan en düşük maliyetli personel.
 * Acil adaylar (UNKNOWN olsa da) en önde ve 1 görevli personele de verilebilir; acil olmayan UNKNOWN odalar
 * yalnızca AVAILABLE adaylar bittikten sonra ve yalnızca boştaki (0 görevli) personele verilir.
 * Ret gelirse sıradaki adaya geçilir.
 */
export function runGreedy(s: AppState, p: Perception, apply: ApplyFn): { assigned: number; notified: number } {
  const staff = p.staff.map((x) => ({ ...x, pos: { ...x.pos } }));
  let assigned = 0;
  type St = (typeof staff)[number];
  /** Odaya özgü ret (pencere, durum, yinelenen görev…) başka personelle de tekrar eder; personele özgü ret etmez. */
  const dead = new Set<string>();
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
    if (!res.startsWith("OK")) {
      const code = /^REDDEDİLDİ \(([A-Z_]+)\)/.exec(res)?.[1] ?? "";
      if (!/STAFF/.test(code)) dead.add(c.roomId);
      return false;
    }
    assigned++;
    st.openTasks++;
    st.pos = { floor: c.floor, x: c.x, y: c.y };
    return true;
  };

  // 1. Acil ve AVAILABLE (ve zamanı gelmiş planlı) adaylar: algılama sırasıyla, her birine en düşük maliyetli uygun personel.
  for (const c of p.candidates.filter((x) => x.status !== "UNKNOWN" || x.urgent)) {
    const pool = staff.filter((st) => canTake(st, c, staff));
    const ranked = pool
      .map((st, i) => ({ st, i, cost: cost(st, c) }))
      .sort((a, b) => a.cost - b.cost || a.i - b.i);
    for (const { st } of ranked) if (dead.has(c.roomId) || tryAssign(c, st, pool)) break;
  }

  // 2. Acil olmayan UNKNOWN adaylar: yalnızca boştaki personele, her birine kendisine en uygun (skor − maliyet) tek oda.
  const unknowns = p.candidates.filter((x) => x.status === "UNKNOWN" && !x.urgent);
  const taken = new Set<string>();
  for (const st of staff.filter((x) => x.openTasks === 0)) {
    const ranked = unknowns
      .filter((c) => !taken.has(c.roomId) && !dead.has(c.roomId) && canTake(st, c, staff))
      .map((c) => ({ c, v: c.score - cost(st, c) }))
      .sort((a, b) => b.v - a.v || a.c.code.localeCompare(b.c.code));
    const pool = staff.filter((x) => x.openTasks === 0);
    for (const { c } of ranked) {
      if (dead.has(c.roomId)) continue;
      // Oda yalnızca atama başarılı olunca "alındı" sayılır; reddedilen oda başka boştaki personele denenebilir.
      if (tryAssign(c, st, pool)) {
        taken.add(c.roomId);
        break;
      }
    }
  }

  // 3. Gecikmiş ofisler: sakinlere yarın için tek bir somut zaman önerisi.
  let notified = 0;
  for (const o of p.overdue) {
    if (o.notifiedToday) continue;
    const slot = greedySlot(s, o);
    const message = overdueMessage(o.code, o.days, slot);
    for (const userId of o.occupants) {
      const res = apply("notify", { user_id: userId, message, suggest_slot: slot }, () =>
        sendNotify(s, userId, message, "suggest_slot", slot),
      );
      if (res.startsWith("OK")) notified++;
    }
  }
  return { assigned, notified };
}
