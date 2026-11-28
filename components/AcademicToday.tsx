"use client";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { SectionLabel } from "@/components/Primitives";
import { StatusCard, todayAt, type AcademicCtx } from "@/components/AcademicCommon";
import { isValidTime, roomCode } from "@/lib/client";
import { MANUAL_LABEL, VISUAL, manualVisual, type Visual } from "@/lib/status";
import { DAY_END, DAY_START, dayIndex, fmtDateTR, fmtHHMM, weekdayName } from "@/lib/time";
import type { Rule, SimTime, Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Row {
  from: SimTime;
  until: SimTime;
  v: Visual;
  title: string;
  sub: string;
}

function buildDay(snap: Snapshot, ctx: AcademicCtx): Row[] {
  const d0 = todayAt(snap, DAY_START);
  const d1 = todayAt(snap, DAY_END);
  const roomIds = new Set(ctx.user.roomIds);
  const planned = snap.tasks.filter(
    (t) => roomIds.has(t.roomId) && (t.status === "planned" || t.status === "assigned") && isValidTime(t.scheduledFor),
  );
  const hasNote = snap.notes.some((n) => n.userId === ctx.user.id && n.until > snap.simNow);
  const plannedIn = (from: SimTime, until: SimTime) => planned.some((t) => t.scheduledFor! >= from && t.scheduledFor! < until);
  const lecs = ctx.lectures.map((l) => ({ l, from: todayAt(snap, l.start), until: todayAt(snap, l.end), used: false }));

  const rows: Row[] = [];
  for (const o of snap.overrides.filter((x) => x.userId === ctx.user.id && x.until > d0 && x.from < d1)) {
    const from = Math.max(o.from, d0);
    const until = Math.min(o.until, d1);
    const lec = lecs.find((x) => !x.used && x.from === o.from);
    if (lec) lec.used = true;
    const title = `${fmtHHMM(from)} – ${fmtHHMM(until)}${lec ? ` · ${lec.l.course}, ${roomCode(snap, lec.l.roomId)}` : ""}`;
    let sub: string = MANUAL_LABEL[o.status];
    if (o.status === "CLEAN_OK" && plannedIn(from, until)) sub = "Temizlik planlandı";
    if (o.status === "CLEAN_OK" && hasNote) sub += " · notunuz iletildi";
    rows.push({ from, until, v: manualVisual(o.status), title, sub });
  }
  for (const x of lecs.filter((x) => !x.used)) {
    rows.push({
      from: x.from,
      until: x.until,
      v: "ok",
      title: `${x.l.start} – ${x.l.end} · ${x.l.course}, ${roomCode(snap, x.l.roomId)}`,
      sub: plannedIn(x.from, x.until) ? "Derste · temizlik planlandı" : "Derste · oda temizlenebilir",
    });
  }
  rows.sort((a, b) => a.from - b.from);
  const out: Row[] = [];
  for (const r of rows) {
    const prev = out[out.length - 1];
    if (prev && r.from > prev.until)
      out.push({ from: prev.until, until: r.from, v: "unknown", title: `${fmtHHMM(prev.until)} – ${fmtHHMM(r.from)}`, sub: "Belirtilmedi · personel beklemede" });
    out.push(r);
  }
  return out;
}

function lastCleanLabel(snap: Snapshot, t: SimTime): string {
  const d = dayIndex(t) - dayIndex(snap.simNow);
  const day = d === 0 ? "Bugün" : d === -1 ? "Dün" : fmtDateTR(t);
  return `${day} ${fmtHHMM(t)}`;
}

export function AcademicToday({ snap, ctx, savedBanner }: { snap: Snapshot; ctx: AcademicCtx; savedBanner: ReactNode }) {
  const rows = buildDay(snap, ctx);
  const [vote, setVote] = useState<"up" | "down" | null>(null);
  // Snapshot'ta kurallar yoksa bölüm gizlenir (sözleşmede Rule alanı Snapshot'a dahil değil).
  const rules = ((snap as Snapshot & { rules?: Rule[] }).rules ?? []).filter((r) => r.userId === ctx.user.id);
  const last = ctx.room?.lastCleanedAt;

  return (
    <>
      {savedBanner}
      <StatusCard snap={snap} ctx={ctx} />

      <SectionLabel className="mt-1">Bugün</SectionLabel>
      <div className="rounded-card border border-line bg-white px-4 py-1">
        {rows.length === 0 && <p className="py-3 text-sm text-subtle">Bugün için durum ya da ders yok.</p>}
        {rows.map((r, i) => (
          <div key={i} className={cn("flex gap-3 py-3", i < rows.length - 1 && "border-b border-line-soft")}>
            <span aria-hidden="true" className={cn("w-1 shrink-0 rounded", VISUAL[r.v].dot)} />
            <div className="flex flex-col gap-0.5">
              <span className="font-display text-sm font-semibold">{r.title}</span>
              <span className="text-sm">{r.sub}</span>
            </div>
          </div>
        ))}
      </div>

      {rules.length > 0 && (
        <>
          <SectionLabel className="mt-1">Haftalık kural</SectionLabel>
          {rules.map((r, i) => (
            <label key={i} className="flex items-center gap-3 rounded-btn border border-line bg-white px-4 py-3">
              <div className="flex flex-1 flex-col gap-0.5">
                <span className="text-sm font-semibold">
                  {weekdayName((r.weekday - 3 + 7) * 1440, true)} {r.start}–{r.end} · Ofis saati
                </span>
                <span className={cn("text-[13px]", VISUAL.dnd.fg)}>Rahatsız Etmeyin</span>
              </div>
              <input type="checkbox" checked readOnly className="size-[22px] accent-ink" aria-label="Kural etkin" />
            </label>
          ))}
        </>
      )}

      {isValidTime(last) && (
        <div className="flex items-center gap-2 rounded-btn border border-line bg-white py-2.5 pl-4 pr-3">
          <div className="flex flex-1 flex-col gap-0.5">
            <span className="text-sm font-semibold">Son temizlik nasıldı?</span>
            <span className="text-[13px] text-subtle">{lastCleanLabel(snap, last)}</span>
          </div>
          {(
            [
              ["up", "İyiydi", ThumbsUp, VISUAL.ok.fg],
              ["down", "Kötüydü", ThumbsDown, VISUAL.dnd.fg],
            ] as const
          ).map(([k, label, Icon, fg]) => (
            <button
              key={k}
              type="button"
              aria-label={label}
              aria-pressed={vote === k}
              onClick={() => {
                setVote(k);
                toast.success("Teşekkürler, geri bildiriminiz alındı");
              }}
              className={cn(
                "flex size-11 items-center justify-center rounded-tile border",
                vote === k ? cn("border-transparent", k === "up" ? VISUAL.ok.bg : VISUAL.dnd.bg) : "border-line bg-white",
              )}
            >
              <Icon aria-hidden="true" className={cn("size-5", fg)} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
