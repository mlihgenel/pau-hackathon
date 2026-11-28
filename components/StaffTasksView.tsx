"use client";
import { ArrowRight, Bell, Brush, Clock, MessageSquare } from "lucide-react";
import { AiReason, Banner, SectionLabel, StatusDot, StatusPill } from "@/components/Primitives";
import { TeamStrip } from "@/components/TeamStrip";
import { isValidTime, roomById, shortName, untilTR } from "@/lib/client";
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
      <div className="flex items-center justify-between">
        <div className="flex flex-col gap-0.5">
          <span className="font-display text-2xl font-bold">Merhaba {shortName(me.name)}</span>
          <span className="text-[13px] text-subtle">
            {me.floor ? `Kat ${me.floor} · ` : ""}
            {weekdayName(snap.simNow, true)} {fmtHHMM(snap.simNow)}
          </span>
        </div>
        <button
          type="button"
          onClick={onBell}
          aria-expanded={showNotifs}
          aria-label={unread ? `Bildirimler, ${unread} yeni` : "Bildirimler"}
          className="relative flex size-12 items-center justify-center rounded-btn border border-line bg-white"
        >
          <Bell aria-hidden="true" className="size-[22px]" />
          {unread > 0 && <span className="absolute right-[11px] top-2.5 size-[9px] rounded-full border-2 border-white bg-dnd-dot" />}
        </button>
      </div>

      {showNotifs ? (
        <ul className="flex flex-col gap-1.5 rounded-btn border border-line bg-white p-2">
          {notifs.length === 0 && <li className="p-2 text-sm text-subtle">Bildirim yok.</li>}
          {notifs.slice(0, 6).map((n) => (
            <li key={n.id} className="flex gap-2 rounded-lg px-2 py-1.5 text-sm">
              <span className="w-11 shrink-0 font-display font-semibold tabular-nums text-subtle">{fmtHHMM(n.ts)}</span>
              <span className="min-w-0">{n.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        latest &&
        dayIndex(latest.ts) === dayIndex(snap.simNow) && (
          <Banner tone="active" icon={Bell}>
            {latest.text}
          </Banner>
        )
      )}

      <SectionLabel className="mt-0.5">Şimdi</SectionLabel>
      {now && room ? (
        <div className="flex flex-col gap-3 rounded-[20px] border border-line bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-4xl font-bold leading-10">{room.code}</span>
              <span className="text-sm text-subtle">{ROOM_TYPE_LABEL[room.type]}</span>
            </div>
            {now.status === "in_progress" ? (
              <StatusPill v="active">Temizleniyor</StatusPill>
            ) : (
              taskWindow(now) && <StatusPill v="ok">{taskWindow(now)}</StatusPill>
            )}
          </div>
          <div className="flex gap-4 text-sm font-medium">
            <span className="flex items-center gap-1.5">
              <Clock aria-hidden="true" className="size-[18px] text-subtle" />~{TASK_MIN[now.taskType] ?? 20} dk
            </span>
            <span className="flex items-center gap-1.5">
              <Brush aria-hidden="true" className="size-[18px] text-subtle" />
              {TASK_TYPE_LABEL[now.taskType]} temizlik
            </span>
          </div>
          {now.instructions && (
            <div className={cn("flex items-start gap-2 rounded-tile px-3 py-2.5 text-sm font-semibold", VISUAL.unknown.pill)}>
              <MessageSquare aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {now.instructions}
            </div>
          )}
          {now.reason && <AiReason>{now.reason}</AiReason>}
          <button
            type="button"
            onClick={() => onOpen(now.id)}
            className="flex h-14 items-center justify-center gap-2 rounded-btn bg-ink text-[17px] font-semibold text-white"
          >
            Göreve git <ArrowRight aria-hidden="true" className="size-5" />
          </button>
        </div>
      ) : (
        <div className="rounded-[20px] border border-dashed border-line-strong bg-white p-5 text-center text-sm leading-5 text-subtle">
          Şu an uygun oda yok. Ajan yeni bir pencere açılınca haber verecek.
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
    </>
  );
}
