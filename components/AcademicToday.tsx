"use client";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, ThumbsDown, ThumbsUp } from "lucide-react";
import { SectionLabel } from "@/components/Primitives";
import { StatusCard, todayAt, type AcademicCtx } from "@/components/AcademicCommon";
import { isValidTime, post, roomCode } from "@/lib/client";
import { MANUAL_LABEL, VISUAL, manualVisual, type Visual } from "@/lib/status";
import { DAY_END, DAY_START, dayIndex, fmtDateTR, fmtHHMM, weekdayName, weekdayOf } from "@/lib/time";
import type { SimTime, Snapshot } from "@/lib/types";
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
  // Ders saatinde girilmesi hocanın iznine bağlı (entryWhenAway, opt-in)
  const entryOk = ctx.user.entryWhenAway === true;
  for (const x of lecs.filter((x) => !x.used)) {
    rows.push({
      from: x.from,
      until: x.until,
      v: entryOk ? "ok" : "unknown",
      title: `${x.l.start} – ${x.l.end} · ${x.l.course}, ${roomCode(snap, x.l.roomId)}`,
      sub: plannedIn(x.from, x.until)
        ? "Derste · temizlik planlandı"
        : entryOk
          ? "Derste · oda temizlenebilir"
          : "Derste · yokken girilmesine izin vermediniz",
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
  const last = ctx.room?.lastCleanedAt;
  // Oy, son temizliğe bağlı: yeni bir temizlik olunca yeniden sorulur.
  const voteKey = `${ctx.user.id}|${ctx.room?.id ?? ""}|${last ?? ""}`;
  const [votes, setVotes] = useState<Record<string, "up" | "down">>({});
  const [sending, setSending] = useState(false);
  const stored = (snap.feedback ?? []).filter(
    (f) => f.userId === ctx.user.id && f.roomId === ctx.room?.id && isValidTime(last) && f.ts >= last,
  );
  const latestFb = stored.sort((a, b) => b.ts - a.ts)[0];
  const vote = votes[voteKey] ?? (latestFb ? (latestFb.positive ? "up" : "down") : null);
  // Yalnızca bugünün haftalık kuralları (kurallar snapshot'ta yoksa bölüm gizli kalır).
  const wd = weekdayOf(snap.simNow);
  const rules = (snap.rules ?? []).filter((r) => r.userId === ctx.user.id && r.weekday === wd);

  async function sendVote(k: "up" | "down") {
    if (!ctx.room || vote || sending) return;
    setSending(true);
    const r = await post("/api/feedback", { userId: ctx.user.id, roomId: ctx.room.id, positive: k === "up" });
    setSending(false);
    if (r.ok) {
      setVotes((v) => ({ ...v, [voteKey]: k }));
      toast.success("Teşekkürler, geri bildiriminiz kaydedildi");
    } else if (r.status === 404 && !(r.data && typeof r.data === "object" && "error" in r.data)) {
      // Uç nokta henüz yoksa yerel olarak işaretlenir
      setVotes((v) => ({ ...v, [voteKey]: k }));
      toast.success("Teşekkürler, geri bildiriminiz alındı");
    } else {
      toast.error(`Geri bildirim gönderilemedi: ${r.error}`);
    }
  }

  const feedback = isValidTime(last) && (
    <div className="order-last flex items-center gap-2 rounded-btn border border-line bg-white py-2.5 pl-4 pr-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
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
          disabled={vote !== null || sending || !ctx.room}
          onClick={() => sendVote(k)}
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-tile border disabled:cursor-default",
            vote !== null && vote !== k && "opacity-40",
            vote === k ? cn("border-transparent", k === "up" ? VISUAL.ok.bg : VISUAL.dnd.bg) : "border-line bg-white",
          )}
        >
          <Icon aria-hidden="true" className={cn("size-5", fg)} />
        </button>
      ))}
    </div>
  );

  // Geniş düzende iki sütun (sol: kayıt şeridi, durum, geri bildirim · sağ: günün planı, kurallar).
  // Dar düzende sütunlar "contents" olur; geri bildirim "order-last" ile telefon tasarımındaki gibi en alta iner.
  return (
    <>
      <div className={COLUMN}>
        {savedBanner}
        <StatusCard snap={snap} ctx={ctx} />
        {feedback}
      </div>

      <div className={COLUMN}>
        <SectionLabel className="mt-1 @min-[900px]:mt-0">Bugün</SectionLabel>
        <div className="rounded-card border border-line bg-white px-4 py-1">
          {rows.length === 0 && <p className="py-3 text-sm text-subtle">Bugün için durum ya da ders yok.</p>}
          {rows.map((r, i) => (
            <div key={i} className={cn("flex gap-3 py-3", i < rows.length - 1 && "border-b border-line-soft")}>
              <span aria-hidden="true" className={cn("w-1 shrink-0 rounded", VISUAL[r.v].dot)} />
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="wrap-break-word font-display text-sm font-semibold">{r.title}</span>
                <span className="wrap-break-word text-sm">{r.sub}</span>
              </div>
            </div>
          ))}
        </div>

        {rules.length > 0 && (
          <>
            <SectionLabel className="mt-1">Haftalık kural</SectionLabel>
            {rules.map((r, i) => (
              <div key={i} className="flex items-center gap-3 rounded-btn border border-line bg-white px-4 py-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-semibold">
                    {weekdayName(snap.simNow, true)} {r.start}–{r.end}
                  </span>
                  <span className={cn("text-[13px]", VISUAL.dnd.fg)}>Rahatsız Etmeyin</span>
                </div>
                {/* Salt gösterge: kural etkin (önceden tıklanamayan, değişmeyen bir onay kutusuydu) */}
                <span role="img" aria-label="Kural etkin" className="flex size-[22px] shrink-0 items-center justify-center rounded-[4px] bg-ink">
                  <Check aria-hidden="true" className="size-4 text-white" strokeWidth={3} />
                </span>
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
}

/** Geniş düzende sütun; dar düzende "contents" (AcademicPanel'deki ile aynı). */
const COLUMN = "contents @min-[900px]:flex @min-[900px]:min-w-0 @min-[900px]:flex-col @min-[900px]:gap-3";
