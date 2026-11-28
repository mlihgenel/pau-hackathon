"use client";
import { ArrowRight, Bell, Brush, Check, Clock, MessageSquare } from "lucide-react";
import { AiReason, Banner, SectionLabel, StatusDot, StatusPill } from "@/components/Primitives";
import { TeamStrip } from "@/components/TeamStrip";
import { isValidTime, roomById, roomCode, shortName, untilTR, userName } from "@/lib/client";
import { ROOM_TYPE_LABEL, TASK_TYPE_LABEL, VISUAL, availabilityVisual, type Visual } from "@/lib/status";
import { TASK_MIN, dayIndex, fmtHHMM, weekdayName } from "@/lib/time";
import type { Notification, Snapshot, Task, User } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Personelin açık görevleri: önce sürmekte olan, sonra önceliğe göre */
export function myOpenTasks(snap: Snapshot, staffId: string | undefined): Task[] {
  return snap.tasks
    .filter((t) => t.staffId === staffId && (t.status === "assigned" || t.status === "in_progress"))
    .sort((a, b) => Number(b.status === "in_progress") - Number(a.status === "in_progress") || b.priority - a.priority);
}

export function taskWindow(t: Task): string | null {
  return isValidTime(t.windowEnd) ? untilTR(fmtHHMM(t.windowEnd)) : null;
}

export function taskMeta(snap: Snapshot, t: Task, withType = true): string {
  const room = roomById(snap, t.roomId);
  const parts = [room ? ROOM_TYPE_LABEL[room.type] : "Oda"];
  if (withType && t.taskType !== "normal") parts.push(TASK_TYPE_LABEL[t.taskType].toLocaleLowerCase("tr"));
  parts.push(`${TASK_MIN[t.taskType] ?? 20} dk`);
  return parts.join(" · ");
}

/**
 * Bildirimin kısa satırı. room_cleaned: "B-104 temizlendi · Ali 11:05" (yük varsa ondan,
 * yoksa sunucu metni + saat). Diğer türler düz metin.
 */
export function notifLine(snap: Snapshot, n: Notification): string {
  if (n.kind === "room_cleaned") {
    const p = (n.payload && typeof n.payload === "object" ? n.payload : {}) as Record<string, unknown>;
    const rid = typeof p.roomId === "string" ? p.roomId : typeof p.room_id === "string" ? p.room_id : null;
    const code = typeof p.roomCode === "string" ? p.roomCode : rid ? roomCode(snap, rid) : null;
    const sid = typeof p.staffId === "string" ? p.staffId : typeof p.by === "string" ? p.by : null;
    const who = sid ? shortName(userName(snap, sid)) : null;
    if (code) return `${code} temizlendi${who ? ` · ${who}` : ""} ${fmtHHMM(n.ts)}`;
  }
  return n.text;
}

/** SONRA satırı (60 px) */
export function TaskRow({
  code,
  dot,
  meta,
  right,
  onClick,
}: {
  code: string;
  dot: Visual;
  meta: string;
  right: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <StatusDot v={dot} />
      <span className="w-16 shrink-0 font-display text-lg font-bold">{code}</span>
      <span className="min-w-0 flex-1 truncate text-[13px] text-subtle">{meta}</span>
      <span className="shrink-0 text-[13px] font-semibold">{right}</span>
    </>
  );
  const cls = "flex h-[60px] w-full items-center gap-3 rounded-btn border border-line bg-white px-3.5 text-left";
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, "hover:bg-surface-subtle")}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function StaffTasksView({
  snap,
  me,
  notifs,
  unread,
  showNotifs,
  onBell,
  onOpen,
}: {
  snap: Snapshot;
  me: User;
  notifs: Notification[];
  unread: number;
  showNotifs: boolean;
  onBell: () => void;
  onOpen: (taskId: string) => void;
}) {
  const tasks = myOpenTasks(snap, me.id);
  const [now, ...later] = tasks;
  const room = now ? roomById(snap, now.roomId) : undefined;
  const latest = notifs[0];

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-display text-2xl font-bold @2xl:text-[28px] @2xl:leading-9">Merhaba {shortName(me.name)}</span>
          <span className="text-[13px] text-subtle @2xl:text-sm">
            {me.floor ? `Kat ${me.floor} · ` : ""}
            {weekdayName(snap.simNow, true)} {fmtHHMM(snap.simNow)}
          </span>
        </div>
        <button
          type="button"
          onClick={onBell}
          aria-expanded={showNotifs}
          aria-label={unread ? `Bildirimler, ${unread} yeni` : "Bildirimler"}
          className="relative flex size-12 shrink-0 items-center justify-center rounded-btn border border-line bg-white hover:bg-surface-subtle"
        >
          <Bell aria-hidden="true" className="size-[22px]" />
          {unread > 0 && <span className="absolute right-[11px] top-2.5 size-[9px] rounded-full border-2 border-white bg-dnd-dot" />}
        </button>
      </div>

      {showNotifs ? (
        <ul aria-label="Bildirimler" className="flex flex-col gap-1.5 rounded-btn border border-line bg-white p-2">
          {notifs.length === 0 && <li className="p-2 text-sm text-subtle">Bildirim yok.</li>}
          {notifs.slice(0, 8).map((n) => (
            <li
              key={n.id}
              className={cn("flex items-start gap-2 rounded-lg px-2 py-1.5 text-sm", n.kind === "room_cleaned" && VISUAL.ok.pill)}
            >
              <span className="w-11 shrink-0 font-display font-semibold tabular-nums text-subtle">{fmtHHMM(n.ts)}</span>
              {n.kind === "room_cleaned" && <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={2.5} />}
              <span className="min-w-0 [overflow-wrap:anywhere]">{notifLine(snap, n)}</span>
            </li>
          ))}
        </ul>
      ) : (
        latest &&
        dayIndex(latest.ts) === dayIndex(snap.simNow) && (
          <Banner
            tone={latest.kind === "room_cleaned" ? "ok" : "active"}
            icon={latest.kind === "room_cleaned" ? Check : Bell}
            className="[overflow-wrap:anywhere]"
          >
            {notifLine(snap, latest)}
          </Banner>
        )
      )}

      {/* Dar: tek sütun. Geniş (≥ 896 px): solda ŞİMDİ, sağda SONRA + ARKADAŞLAR */}
      <div className="grid grid-cols-1 gap-2.5 @4xl:grid-cols-[minmax(0,1.45fr)_minmax(300px,1fr)] @4xl:items-start @4xl:gap-8">
        <section className="flex min-w-0 flex-col gap-2.5 @2xl:gap-3">
          <SectionLabel className="mt-0.5">Şimdi</SectionLabel>
          {now && room ? (
            <div className="flex flex-col gap-3 rounded-[20px] border border-line bg-white p-4 @2xl:gap-4 @2xl:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="font-display text-4xl font-bold leading-10 @2xl:text-5xl @2xl:leading-[56px]">{room.code}</span>
                  <span className="text-sm text-subtle">{ROOM_TYPE_LABEL[room.type]}</span>
                </div>
                {now.status === "in_progress" ? (
                  <StatusPill v="active">Temizleniyor</StatusPill>
                ) : (
                  taskWindow(now) && <StatusPill v="ok">{taskWindow(now)}</StatusPill>
                )}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm font-medium @2xl:text-[15px]">
                <span className="flex items-center gap-1.5">
                  <Clock aria-hidden="true" className="size-[18px] text-subtle" />~{TASK_MIN[now.taskType] ?? 20} dk
                </span>
                <span className="flex items-center gap-1.5">
                  <Brush aria-hidden="true" className="size-[18px] text-subtle" />
                  {TASK_TYPE_LABEL[now.taskType]} temizlik
                </span>
              </div>
              {now.instructions && (
                <div
                  className={cn(
                    "flex items-start gap-2 rounded-tile px-3 py-2.5 text-sm font-semibold @2xl:text-[15px]",
                    VISUAL.unknown.pill,
                  )}
                >
                  <MessageSquare aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{now.instructions}</span>
                </div>
              )}
              {now.reason && <AiReason className="[overflow-wrap:anywhere]">{now.reason}</AiReason>}
              <button
                type="button"
                onClick={() => onOpen(now.id)}
                className="flex h-14 items-center justify-center gap-2 rounded-btn bg-ink text-[17px] font-semibold text-white hover:bg-ink/90"
              >
                Göreve git <ArrowRight aria-hidden="true" className="size-5" />
              </button>
            </div>
          ) : (
            <div className="rounded-[20px] border border-dashed border-line-strong bg-white p-5 text-center text-sm leading-5 text-subtle">
              Şu an uygun oda yok. Ajan yeni bir pencere açılınca haber verecek.
            </div>
          )}
        </section>

        <aside className="flex min-w-0 flex-col gap-2.5 @2xl:gap-3">
          {later.length === 0 && (
            <div className="hidden flex-col gap-3 @4xl:flex">
              <SectionLabel className="mt-0.5">Sonra</SectionLabel>
              <p className="rounded-btn border border-dashed border-line-strong px-3.5 py-4 text-sm text-subtle">Sırada başka görev yok.</p>
            </div>
          )}
          {later.length > 0 && (
            <>
              <SectionLabel className="mt-0.5">Sonra</SectionLabel>
              <div className="flex flex-col gap-2">
                {later.map((t) => {
                  const r = roomById(snap, t.roomId);
                  return (
                    <TaskRow
                      key={t.id}
                      code={r?.code ?? t.roomId}
                      dot={availabilityVisual(r?.availability?.status)}
                      meta={taskMeta(snap, t)}
                      right={taskWindow(t) ?? ""}
                      onClick={() => onOpen(t.id)}
                    />
                  );
                })}
              </div>
            </>
          )}

          {(snap.team ?? []).some((m) => m.staffId !== me.id) && (
            <>
              <SectionLabel className="mt-0.5">Arkadaşlar</SectionLabel>
              <TeamStrip snap={snap} selfId={me.id} />
            </>
          )}
        </aside>
      </div>
    </>
  );
}
