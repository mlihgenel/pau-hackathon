"use client";
import { Check, ChevronLeft, DoorClosed, DoorOpen, Info, List, Loader2, MessageSquare, ShieldQuestion, Sparkles } from "lucide-react";
import { useState } from "react";
import { StatusDot } from "@/components/Primitives";
import { MANUAL_LABEL, TASK_TYPE_LABEL, VISUAL, manualVisual } from "@/lib/status";
import { DAY_END, DAY_START, at, dayIndex, fmtDateTR, fmtHHMM, weekdayName } from "@/lib/time";
import type { ManualStatus, SimTime, TaskType } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface ParseResult {
  intervals: { date: string; start: string; end: string; status: ManualStatus }[];
  staff_note: string | null;
  task_type: TaskType;
  urgent: boolean;
  summary_tr: string;
  needs_clarification: string | null;
  away_windows?: { date: string; start: string; end: string; activity: string }[];
}
export interface ParseItem {
  status: ManualStatus;
  from: SimTime;
  until: SimTime;
  label?: string;
}
/** Hocanın odada olmadığı, girilip girilmeyeceği ayrıca sorulan aralık */
export interface AwayItem {
  from: SimTime;
  until: SimTime;
  activity: string;
  label?: string;
}
/** Hocanın izin tercihi: "yes" → yokken temizlenebilir (CLEAN_OK), "no" → girilmesin (DND) */
export type AwayChoice = "yes" | "no";
export interface ParseNote {
  text: string;
  taskType: TaskType | null;
  urgent: boolean;
}
export interface ParseOk {
  ok: true;
  result: ParseResult;
  items: ParseItem[];
  /** İzin sorulacak aralıklar (derste/toplantıda vb.) */
  away?: AwayItem[];
  warnings: string[];
  /** Sunucu hazır not gövdesi verirse /api/status'a aynen gönderilir */
  note?: ParseNote | null;
}

const TICKS = ["08", "10", "12", "14", "16", "18"];

/** 08:00–18:00 zaman çubuğu: aralıklar kendi renginde, aradaki boşluklar "belirtilmedi" (açık sarı), uçlar gri */
function Timeline({ items, day }: { items: ParseItem[]; day: number }) {
  const d0 = at(day, DAY_START);
  const d1 = at(day, DAY_END);
  const span = d1 - d0;
  const segs = items
    .map((i) => ({ v: manualVisual(i.status), from: Math.max(i.from, d0), until: Math.min(i.until, d1) }))
    .filter((s) => s.until > s.from)
    .sort((a, b) => a.from - b.from);
  const parts: { cls: string; w: number }[] = [];
  let cur = d0;
  segs.forEach((s, idx) => {
    if (s.from > cur) parts.push({ cls: idx === 0 ? VISUAL.skip.bg : VISUAL.unknown.bg, w: s.from - cur });
    const from = Math.max(s.from, cur);
    if (s.until > from) parts.push({ cls: VISUAL[s.v].dot, w: s.until - from });
    cur = Math.max(cur, s.until);
  });
  if (cur < d1) parts.push({ cls: VISUAL.skip.bg, w: d1 - cur });
  return (
    <div className="flex flex-col gap-1.5" aria-hidden="true">
      <div className="flex h-7 gap-0.5 overflow-hidden rounded-lg">
        {parts.map((p, i) => (
          <div key={i} className={p.cls} style={{ flex: `0 0 calc(${(100 * p.w) / span}% - 2px)` }} />
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-subtle">
        {TICKS.map((t) => (
          <span key={t}>{t}</span>
        ))}
      </div>
    </div>
  );
}

export function AcademicConfirm({
  text,
  parsed,
  simNow,
  saving,
  onBack,
  onConfirm,
}: {
  text: string;
  parsed: ParseOk;
  simNow: SimTime;
  saving: boolean;
  onBack: () => void;
  onConfirm: (consentItems: ParseItem[]) => void;
}) {
  const { result, items, warnings } = parsed;
  const away = parsed.away ?? [];
  const [choices, setChoices] = useState<Record<number, AwayChoice>>({});
  const unanswered = away.filter((_, i) => !choices[i]).length;
  // Onaylanan tercihler kayda gidecek aralıklara dönüşür: evet → Temizlenebilir, hayır → Rahatsız Etmeyin (izinsiz girilmez).
  const consentItems: ParseItem[] = away.flatMap((w, i) =>
    choices[i] ? [{ status: choices[i] === "yes" ? ("CLEAN_OK" as const) : ("DND" as const), from: w.from, until: w.until }] : [],
  );
  const allItems = [...items, ...consentItems].sort((a, b) => a.from - b.from);
  const today = dayIndex(simNow);
  const day = items.length ? dayIndex(Math.min(...items.map((i) => i.from))) : today;
  const dayLabel = day === today ? "Bugün" : day === today + 1 ? "Yarın" : fmtDateTR(day * 1440);
  const canConfirm = unanswered === 0 && (allItems.length > 0 || !!result.staff_note) || !!parsed.note || result.urgent || result.task_type !== "normal";

  return (
    // Geniş kapsayıcıda (≥ 900 px) iki sütun: solda mesaj + "Şunu anladım", sağda sabit eylem kartı.
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 pb-1.5 pt-3.5 @min-[720px]:px-[max(1.5rem,calc((100%_-_640px)/2))] @min-[720px]:pt-6 @min-[900px]:px-[max(2rem,calc((100%_-_1136px)/2))]">
        <button
          type="button"
          aria-label="Geri"
          onClick={onBack}
          className="flex size-11 shrink-0 items-center justify-center rounded-tile hover:bg-white @min-[720px]:-ml-3"
        >
          <ChevronLeft aria-hidden="true" className="size-[22px]" />
        </button>
        <span className="font-display text-[19px] font-bold">Durumu onayla</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-4 pt-1 @min-[720px]:px-[max(1.5rem,calc((100%_-_640px)/2))] @min-[720px]:pb-10 @min-[900px]:grid @min-[900px]:grid-cols-[minmax(0,1fr)_340px] @min-[900px]:content-start @min-[900px]:items-start @min-[900px]:gap-8 @min-[900px]:px-[max(2rem,calc((100%_-_1136px)/2))]">
        <div className="contents @min-[900px]:flex @min-[900px]:min-w-0 @min-[900px]:flex-col @min-[900px]:gap-3.5">
          <div className="max-w-[300px] self-end rounded-[18px_18px_4px_18px] bg-ink px-3.5 py-3 text-sm leading-5 text-white wrap-break-word @min-[720px]:max-w-[480px]">
            {text}
          </div>

          <div className="flex flex-col gap-3.5 rounded-card border border-line bg-white p-4">
            <div className="flex items-center gap-2">
              <Sparkles aria-hidden="true" className="size-[18px] text-active-fg" />
              <span className="text-[15px] font-bold">Şunu anladım</span>
              <span className="ml-auto shrink-0 text-xs text-subtle">
                {dayLabel} · {weekdayName(day * 1440, true)}
              </span>
            </div>
            <p className="text-sm leading-[21px] text-ink-soft wrap-break-word">{result.summary_tr}</p>
            {allItems.length > 0 && <Timeline items={allItems.filter((i) => dayIndex(i.from) === day)} day={day} />}

            <div className="flex flex-col border-t border-line-soft">
              {allItems.map((it, i) => {
                const v = manualVisual(it.status);
                return (
                  <div key={i} className="flex items-center gap-3 border-b border-line-soft py-3" title={it.label}>
                    <StatusDot v={v} />
                    <span className="w-[118px] shrink-0 font-display text-[15px] font-semibold tabular-nums">
                      {dayIndex(it.from) !== day && <span className="mr-1 text-xs font-normal text-subtle">{fmtDateTR(it.from)}</span>}
                      {fmtHHMM(it.from)} – {fmtHHMM(it.until)}
                    </span>
                    <span className={cn("min-w-0 text-sm font-semibold", VISUAL[v].fg)}>{MANUAL_LABEL[it.status]}</span>
                  </div>
                );
              })}
              {allItems.length === 0 && away.length === 0 && (
                <p className="border-b border-line-soft py-3 text-sm text-subtle">Zaman aralığı yok. Yalnızca personele not kaydedilecek.</p>
              )}
              {result.staff_note && (
                <div className="flex items-start gap-3 border-b border-line-soft py-3">
                  <MessageSquare aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-subtle" />
                  <span className="w-[98px] shrink-0 text-[13px] text-subtle">Personele not</span>
                  <span className="min-w-0 text-sm font-medium wrap-break-word">{result.staff_note}</span>
                </div>
              )}
              <div className="flex items-center gap-3 py-3">
                <List aria-hidden="true" className="size-4 shrink-0 text-subtle" />
                <span className="w-[98px] shrink-0 text-[13px] text-subtle">Görev tipi</span>
                <span className={cn("min-w-0 text-sm font-medium", result.urgent && VISUAL.dnd.fg)}>
                  {TASK_TYPE_LABEL[result.task_type] ?? result.task_type} · {result.urgent ? "acil" : "acil değil"}
                </span>
              </div>
            </div>

            {away.map((w, i) => (
              <ConsentCard
                key={i}
                w={w}
                today={today}
                laterFrom={items.find((it) => it.status === "CLEAN_OK" && it.from >= w.until)?.from ?? null}
                choice={choices[i]}
                onChoose={(c) => setChoices((prev) => ({ ...prev, [i]: c }))}
              />
            ))}

            {warnings.length > 0 && (
              <ul className={cn("flex flex-col gap-1 rounded-tile px-3 py-2 text-[13px]", VISUAL.unknown.pill)}>
                {warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    {w}
                  </li>
                ))}
              </ul>
            )}
            {result.needs_clarification && (
              <p className="rounded-tile bg-ai-tint px-3 py-2 text-[13px] text-ai-text">
                <b>Bir sorum var:</b> {result.needs_clarification}
              </p>
            )}
          </div>
        </div>

        <div className="flex-1 @min-[900px]:hidden" />
        <div className="flex flex-col gap-2 @min-[900px]:sticky @min-[900px]:top-0 @min-[900px]:rounded-card @min-[900px]:border @min-[900px]:border-line @min-[900px]:bg-white @min-[900px]:p-4">
          <button
            type="button"
            onClick={() => onConfirm(consentItems)}
            disabled={saving || !canConfirm}
            className="flex h-14 items-center justify-center gap-2 rounded-btn bg-ink text-base font-semibold text-white disabled:opacity-50"
          >
            {saving ? <Loader2 aria-hidden="true" className="size-5 animate-spin" /> : <Check aria-hidden="true" className="size-5" strokeWidth={2.5} />}
            Onayla ve kaydet
          </button>
          <button
            type="button"
            onClick={onBack}
            disabled={saving}
            className="flex h-[52px] items-center justify-center rounded-btn border border-line-strong bg-white text-[15px] font-semibold"
          >
            Düzelt
          </button>
          {unanswered > 0 && (
            <p className="text-center text-[13px] font-medium text-ai-text">
              Devam etmek için yukarıdaki izin sorusunu yanıtlayın.
            </p>
          )}
          <p className="mt-1 text-center text-xs leading-[18px] text-subtle">
            Onaylamadan hiçbir şey kaydedilmez. Durumlar gün sonunda kendiliğinden kalkar.
          </p>
        </div>
      </div>
    </div>
  );
}


/** Hoca odadayken değil, ama derste/toplantıdayken odaya girilip girilmeyeceğini açıkça soran tercih kartı */
function ConsentCard({
  w,
  today,
  laterFrom,
  choice,
  onChoose,
}: {
  w: AwayItem;
  today: number;
  laterFrom: SimTime | null;
  choice: AwayChoice | undefined;
  onChoose: (c: AwayChoice) => void;
}) {
  const d = dayIndex(w.from);
  const dayTxt = d === today ? "Bugün" : d === today + 1 ? "Yarın" : fmtDateTR(w.from);
  const range = `${fmtHHMM(w.from)}–${fmtHHMM(w.until)}`;
  const opt = (c: AwayChoice, title: string, sub: string, Icon: typeof DoorOpen) => (
    <button
      type="button"
      role="radio"
      aria-checked={choice === c}
      onClick={() => onChoose(c)}
      className={cn(
        "flex items-start gap-3 rounded-tile border px-3 py-2.5 text-left transition-colors",
        choice === c ? "border-ink bg-ink text-white" : "border-line-strong bg-white hover:bg-ai-tint",
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-[18px] shrink-0" />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-semibold">{title}</span>
        <span className={cn("text-xs leading-[17px]", choice === c ? "text-white/80" : "text-subtle")}>{sub}</span>
      </span>
    </button>
  );
  return (
    <div className="flex flex-col gap-2.5 rounded-card border border-ai-text/30 bg-ai-tint p-3.5">
      <div className="flex items-start gap-2">
        <ShieldQuestion aria-hidden="true" className="mt-0.5 size-[18px] shrink-0 text-ai-text" />
        <p className="min-w-0 text-sm leading-5 text-ink">
          {dayTxt} <b className="tabular-nums">{range}</b> arasında <b>{w.activity}</b> olduğunuzu anladım.
          Bu sürede siz yokken odanıza girilip temizlenebilir mi?
        </p>
      </div>
      <div role="radiogroup" aria-label={`${range} izin tercihi`} className="flex flex-col gap-2">
        {opt("yes", "Evet, ben yokken temizlensin", `${range} arası temizlenebilir olarak kaydedilir.`, DoorOpen)}
        {opt(
          "no",
          laterFrom !== null ? `Hayır, ${fmtHHMM(laterFrom)} sonrasını tercih ederim` : "Hayır, ben yokken girilmesin",
          `${range} arası "Rahatsız Etmeyin" olur; bu sürede odanıza girilmez.`,
          DoorClosed,
        )}
      </div>
    </div>
  );
}
