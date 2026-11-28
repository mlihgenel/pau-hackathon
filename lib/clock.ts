// Simüle saat: advanceTo(s, t1). emit() ÇAĞIRMAZ; dönen olayları route yayar.
import type { AgentEvent, AppState, SimTime } from "./types";
import { autoCompleteForJump, closeStaleTasks, revalidateOpenTasks, syncPlannedTasks } from "./tasks";
import { at, DAY, dayIndex, fmtHHMM, weekdayOf } from "./time";

export const MORNING_PLAN_TIME = "09:00";
export const TICK_MIN = 30;

const STATUS_TR = { DND: "Rahatsız etmeyin", CLEAN_OK: "Temizlenebilir", SKIP: "Bugün gerek yok" } as const;

export type AdvanceResult =
  | { ok: true; events: AgentEvent[]; systemActions: string[] }
  | { ok: false; error: string };

/** (t0, t1] aralığındaki sınır olayları (zaman sırasına göre). */
export function boundaryEvents(s: AppState, t0: SimTime, t1: SimTime): AgentEvent[] {
  const evs: AgentEvent[] = [];
  const seen = new Set<string>();
  // Tekilleştirme anahtarı zaman + metin: çok günlü atlamada her günün aynı metinli olayı (ör. sabah planı) ayrı sayılır.
  const push = (type: AgentEvent["type"], at_: SimTime, text: string) => {
    const key = `${at_}|${text}`;
    if (at_ <= t0 || at_ > t1 || seen.has(key)) return;
    seen.add(key);
    evs.push({ type, at: at_, text });
  };
  const code = (roomId: string) => s.rooms.find((r) => r.id === roomId)?.code ?? roomId;
  // Tetikleyici metinlerinde akademisyen adı geçmez: oda koduyla anılır.
  const officeOf = (userId: string) =>
    s.users
      .find((u) => u.id === userId)
      ?.roomIds.filter((rid) => s.rooms.find((r) => r.id === rid)?.type === "office")
      .map(code)
      .join(", ") || "Ofis";

  for (let d = dayIndex(t0); d <= dayIndex(t1); d++) {
    const wd = weekdayOf(d * DAY);
    const mp = at(d, MORNING_PLAN_TIME);
    push("morning_plan", mp, `Sabah planı (${MORNING_PLAN_TIME})`);
    for (const l of s.lectures) {
      if (l.weekday !== wd) continue;
      push("clock", at(d, l.start), `${code(l.roomId)}: ders başladı (${l.start})`);
      push("clock", at(d, l.end), `${code(l.roomId)}: ders bitti (${l.end})`);
    }
    for (const r of s.rules) {
      if (r.weekday !== wd) continue;
      const office = officeOf(r.userId);
      push("clock", at(d, r.start), `${office}: ofis saati başladı (${r.start})`);
      push("clock", at(d, r.end), `${office}: ofis saati bitti (${r.end})`);
    }
  }
  for (const o of s.overrides) {
    push("clock", o.from, `${officeOf(o.userId)}: "${STATUS_TR[o.status]}" başladı (${fmtHHMM(o.from)})`);
    push("clock", o.until, `${officeOf(o.userId)}: "${STATUS_TR[o.status]}" bitti (${fmtHHMM(o.until)})`);
  }
  for (const f of s.flags) push("clock", f.until, `${code(f.roomId)}: oda yeniden denenebilir (${fmtHHMM(f.until)})`);

  return evs.sort((a, b) => a.at - b.at);
}

export function advanceTo(s: AppState, t1: SimTime): AdvanceResult {
  const t0 = s.simNow;
  if (!Number.isFinite(t1)) return { ok: false, error: "Geçersiz saat." };
  t1 = Math.round(t1);
  if (t1 <= t0) return { ok: false, error: `Saat yalnızca ileri alınabilir (şu an ${fmtHHMM(t0)}). Geri gitmek için Sıfırla.` };

  const events = boundaryEvents(s, t0, t1);
  const completed = autoCompleteForJump(s, t0, t1);
  s.simNow = t1;
  // Gün devri: dünden kalan açık görevler kapatılır (otomatik tamamlamadan sonra; bitebilecek olan önce biter).
  const cancelled = [...(dayIndex(t1) > dayIndex(t0) ? closeStaleTasks(s, t1) : []), ...revalidateOpenTasks(s, t1)];
  const planned = syncPlannedTasks(s, t1);
  const systemActions = [...completed, ...cancelled, ...planned];

  // Sistem eylemleri ajan günlüğünde tetikleyici olarak görünsün diye tek satırlık özet olay.
  const parts: string[] = [];
  if (completed.length) parts.push(`${completed.length} görev simülasyonla tamamlandı`);
  if (cancelled.length) parts.push(cancelled.join("; "));
  if (planned.length) parts.push(planned.join("; "));
  if (parts.length) events.push({ type: "clock", at: t1, text: `Sistem: ${parts.join(" · ")}` });

  const last = s.agent.lastRunAt;
  if (events.length === 0 && (last === null || t1 - last >= TICK_MIN))
    events.push({ type: "tick", at: t1, text: `Periyodik kontrol (${fmtHHMM(t1)})` });

  return { ok: true, events, systemActions };
}
