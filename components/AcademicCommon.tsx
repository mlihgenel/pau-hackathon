"use client";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Avatar, Logo, StatusDot } from "@/components/Primitives";
import { fmtDateTR, fmtHHMM, hhmmToMin, minuteOfDay, weekdayName, weekdayOf, dayIndex, at } from "@/lib/time";
import { initials, post, roomById, untilTR } from "@/lib/client";
import { MANUAL_LABEL, VISUAL, manualVisual } from "@/lib/status";
import type { Lecture, RoomView, Snapshot, StatusOverride, User } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface AcademicCtx {
  user: User;
  room: RoomView | undefined;
  /** Şu an geçerli manuel durum (en son oluşturulan kazanır) */
  current: StatusOverride | null;
  /** Bugün ve sonrası için kalan durumlar */
  upcoming: StatusOverride[];
  lectures: Lecture[];
}

export function academicCtx(snap: Snapshot, user: User): AcademicCtx {
  const now = snap.simNow;
  const room = user.roomIds.map((id) => roomById(snap, id)).find((r) => r?.type === "office") ?? roomById(snap, user.roomIds[0]);
  const mine = snap.overrides.filter((o) => o.userId === user.id && o.until > now);
  const current =
    mine.filter((o) => o.from <= now).sort((a, b) => b.createdAt - a.createdAt || b.from - a.from)[0] ?? null;
  const lectures = snap.lectures
    .filter((l) => l.userId === user.id && l.weekday === weekdayOf(now))
    .sort((a, b) => hhmmToMin(a.start) - hhmmToMin(b.start));
  return { user, room, current, upcoming: mine.sort((a, b) => a.from - b.from), lectures };
}

export function AcademicHeader({ snap, user, className }: { snap: Snapshot; user: User; className?: string }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <div className="flex shrink-0 items-center gap-2">
        <Logo />
        <span className="font-display text-[19px] font-bold">TEMİS</span>
      </div>
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="truncate text-[13px] text-subtle">
          {weekdayName(snap.simNow, true)} {fmtHHMM(snap.simNow)}
        </span>
        <Avatar text={initials(user.name)} size={36} className="bg-ink text-[13px] font-semibold" />
      </div>
    </div>
  );
}

const CURRENT_HINT = { DND: "kapınız çalınmaz", CLEAN_OK: "personel gelebilir", SKIP: "bugün temizlik yok" } as const;

/**
 * "Erken bitir": sözleşmede tek bir durumu silen uç yok. {clear:true} hocanın bütün ileri
 * durumlarını ve notlarını siler; ardından kalan durumlar ve en son not TEK çağrıyla geri yazılır.
 */
async function endEarly(snap: Snapshot, user: User, o: StatusOverride) {
  const now = snap.simNow;
  const keep = snap.overrides.filter((x) => x.userId === user.id && x.until > now && x.id !== o.id);
  const note = snap.notes.filter((n) => n.userId === user.id && n.until > now).sort((a, b) => b.from - a.from)[0];
  const cleared = await post("/api/status", { userId: user.id, clear: true });
  if (!cleared.ok || (keep.length === 0 && !note)) return cleared;
  return post("/api/status", {
    userId: user.id,
    source: "button",
    items: keep.map(({ status, from, until }) => ({ status, from: Math.max(from, now), until })),
    note: note ? { text: note.text, taskType: note.taskType, urgent: note.urgent } : null,
  });
}

function lectureSentence(snap: Snapshot, user: User, lectures: Lecture[]): string {
  const mod = minuteOfDay(snap.simNow);
  // Ders saatinde girilmesi opt-in (entryWhenAway); izin yoksa oda kendiliğinden açılmaz.
  const tail = user.entryWhenAway === true ? "oda kendiliğinden temizlenebilir olur." : "yokken girilmesine izin vermediğiniz için oda kapalı kalır.";
  const live = lectures.find((l) => hhmmToMin(l.start) <= mod && mod < hhmmToMin(l.end));
  if (live) return `Şu an derstesiniz (${live.start}–${live.end}), ${tail}`;
  const next = lectures.find((l) => hhmmToMin(l.start) > mod);
  if (next) return `${next.start}–${next.end} derstesiniz, ${tail}`;
  return "Bugün başka dersiniz yok.";
}

/** A1 / A3 "ŞU ANKİ DURUM" kartı */
export function StatusCard({ snap, ctx }: { snap: Snapshot; ctx: AcademicCtx }) {
  const [busy, setBusy] = useState(false);
  const o = ctx.current;
  const v = manualVisual(o?.status);
  const head = `${ctx.room?.code ?? "Ofis"} · ŞU ANKİ DURUM`;

  if (!o) {
    return (
      <div className="flex flex-col gap-2 rounded-card border border-line bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="shrink-0 whitespace-nowrap text-xs font-semibold tracking-[0.6px] text-subtle">{head}</span>
          <span className="min-w-0 truncate text-xs text-subtle" title={ctx.user.name}>
            {ctx.user.name}
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          <StatusDot v="unknown" size={14} />
          <span className="font-display text-2xl font-bold">Belirtilmedi</span>
        </div>
        <p className="text-sm leading-5 text-subtle">Personel odanıza gelmeden bekler. {lectureSentence(snap, ctx.user, ctx.lectures)}</p>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-2.5 rounded-card p-4", VISUAL[v].bg)}>
      <div className="flex items-center justify-between gap-2">
        <span className={cn("shrink-0 whitespace-nowrap text-xs font-semibold tracking-[0.6px]", v === "dnd" ? "text-dnd-strong" : VISUAL[v].fg)}>
          {head}
        </span>
        <span className={cn("min-w-0 truncate text-xs opacity-80", VISUAL[v].fg)} title={ctx.user.name}>
          {ctx.user.name}
        </span>
      </div>
      <div className="flex items-center gap-2.5">
        <StatusDot v={v} size={14} />
        <span className={cn("min-w-0 font-display text-2xl font-bold", VISUAL[v].fg)}>{MANUAL_LABEL[o.status]}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={cn("min-w-0 text-sm", v === "dnd" ? "text-dnd-strong" : VISUAL[v].fg)}>
          {dayIndex(o.until) === dayIndex(snap.simNow) ? untilTR(fmtHHMM(o.until)) : `${fmtDateTR(o.until)} ${untilTR(fmtHHMM(o.until))}`} · {CURRENT_HINT[o.status]}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await endEarly(snap, ctx.user, o);
            setBusy(false);
            if (!r.ok) toast.error(r.error);
            else toast.success("Durum erken bitirildi");
          }}
          className={cn("flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] bg-white px-3.5 text-sm font-semibold disabled:opacity-60", VISUAL[v].fg)}
        >
          {busy && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
          Erken bitir
        </button>
      </div>
    </div>
  );
}

/** Bugünün dilimi için SimTime */
export const todayAt = (snap: Snapshot, hhmm: string) => at(dayIndex(snap.simNow), hhmm);
