"use client";
import { useState } from "react";
import { Check, ChevronLeft, DoorClosed, Loader2, Lock, MessageSquare, Play, type LucideIcon } from "lucide-react";
import { StatusPill } from "@/components/Primitives";
import { fmtDur, isValidTime, roomById, sfx, untilTR } from "@/lib/client";
import { ROOM_TYPE_LABEL, VISUAL, availabilityVisual } from "@/lib/status";
import { fmtHHMM } from "@/lib/time";
import type { Snapshot, Task } from "@/lib/types";
import { cn } from "@/lib/utils";

export type TaskAction = "start" | "done" | "occupied" | "blocked";

const BIG: { action: TaskAction; label: string; icon: LucideIcon; cls: string }[] = [
  { action: "start", label: "Başladım", icon: Play, cls: "bg-active-fg text-white" },
  { action: "done", label: "Bitti", icon: Check, cls: "bg-ok-fg text-white" },
  { action: "occupied", label: "Odada", icon: DoorClosed, cls: "border-2 border-dnd-dot bg-dnd-bg text-dnd-fg" },
  { action: "blocked", label: "Giremedim", icon: Lock, cls: "border-2 border-skip-border bg-skip-bg text-subtle-strong" },
];

/** P2 · Kapıda: kahraman kart + 4 büyük buton (120 px) */
export function StaffTaskView({
  snap,
  task,
  onBack,
  onAction,
}: {
  snap: Snapshot;
  task: Task;
  onBack: () => void;
  onAction: (a: TaskAction) => Promise<void>;
}) {
  const [busy, setBusy] = useState<TaskAction | null>(null);
  const room = roomById(snap, task.roomId);
  const code = room?.code ?? task.roomId;
  const inProgress = task.status === "in_progress";
  const now = snap.simNow;
  const end = isValidTime(task.windowEnd) ? task.windowEnd : null;
  const since = isValidTime(task.assignedAt) ? task.assignedAt : task.createdAt;
  const total = end !== null ? Math.max(1, end - Math.min(since, now)) : 1;
  const left = end !== null ? Math.max(0, end - now) : 0;
  const v = availabilityVisual(room?.availability?.status);

  async function act(a: TaskAction) {
    setBusy(a);
    await onAction(a);
    setBusy(null);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-[1200px] shrink-0 items-center gap-2 px-3 pb-1.5 pt-3.5 @2xl:px-6 @2xl:pt-6">
        <button
          type="button"
          aria-label="Görevlere dön"
          onClick={onBack}
          className="flex size-11 items-center justify-center rounded-tile hover:bg-white"
        >
          <ChevronLeft aria-hidden="true" className="size-[22px]" />
        </button>
        <span className="font-display text-[19px] font-bold @2xl:text-2xl">Görev</span>
        <span className="ml-auto mr-1.5 text-[13px] text-subtle @2xl:text-sm">{fmtHHMM(now)}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        {/* Dar: kart, not, büyük butonlar alta. Geniş (≥ 896 px): solda kart, sağda 2×2 büyük butonlar */}
        <div className="mx-auto flex w-full max-w-[1200px] flex-[1_0_auto] flex-col gap-3.5 px-4 pb-5 pt-1.5 @2xl:px-8 @2xl:pb-10 @4xl:grid @4xl:grid-cols-[minmax(0,1fr)_minmax(360px,440px)] @4xl:items-start @4xl:gap-8 @4xl:pt-3">
          <div className="flex min-w-0 flex-col gap-3.5">
            <div className="flex flex-col items-center gap-2 rounded-card-lg border border-line bg-white px-[18px] py-5 @2xl:px-8 @2xl:py-8">
              <span className="max-w-full font-display text-[72px] font-bold leading-[76px] tracking-[-1.5px] [overflow-wrap:anywhere] @2xl:text-[88px] @2xl:leading-[92px]">
                {code}
              </span>
              <span className="text-center text-[15px] text-subtle">
                {room ? ROOM_TYPE_LABEL[room.type] : "Oda"}
                {room ? ` · Kat ${room.floor}` : ""}
              </span>
              {inProgress ? (
                <StatusPill v="active" large className="mt-1 max-w-full whitespace-normal text-center">
                  Temizleniyor{isValidTime(task.startedAt) ? ` · ${sfx(fmtHHMM(task.startedAt), "abl")} beri` : ""}
                </StatusPill>
              ) : (
                <StatusPill v={v} large className="mt-1 max-w-full whitespace-normal text-center">
                  {v === "ok"
                    ? `Temizlenebilir${end !== null ? ` · ${untilTR(fmtHHMM(end))}` : ""}`
                    : (room?.availability?.publicLabel ?? "Durum bilinmiyor")}
                </StatusPill>
              )}
              {end !== null && (
                <div className="mt-2.5 flex w-full flex-col gap-1.5">
                  <div className="flex justify-between text-[13px] text-subtle">
                    <span>Pencere</span>
                    <span className="font-semibold text-ink">{fmtDur(left)} kaldı</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-lg bg-skip-bg">
                    <div className={cn("h-full rounded-lg", VISUAL.ok.dot)} style={{ width: `${Math.min(100, (100 * left) / total)}%` }} />
                  </div>
                </div>
              )}
              {task.instructions && (
                <div
                  className={cn(
                    "mt-2 flex w-full items-start gap-2 rounded-tile px-3 py-2.5 text-[15px] font-semibold",
                    VISUAL.unknown.pill,
                  )}
                >
                  <MessageSquare aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{task.instructions}</span>
                </div>
              )}
            </div>
            <p className="flex items-center gap-2 px-1 text-[13px] text-subtle">
              <Lock aria-hidden="true" className="size-4 shrink-0" /> Hocanın nerede olduğu gösterilmez, yalnızca izin.
            </p>
          </div>
          <div className="flex-1 @4xl:hidden" />
          <div className="grid grid-cols-2 gap-2.5 @4xl:gap-3">
            {BIG.map(({ action, label, icon: Icon, cls }) => (
              <button
                key={action}
                type="button"
                disabled={busy !== null || (action === "start" && inProgress)}
                onClick={() => act(action)}
                className={cn(
                  "flex h-[120px] flex-col items-center justify-center gap-2.5 rounded-[20px] text-[19px] font-bold transition-opacity enabled:hover:opacity-90 disabled:opacity-40 @4xl:h-[148px]",
                  cls,
                )}
              >
                {busy === action ? (
                  <Loader2 aria-hidden="true" className="size-8 animate-spin" />
                ) : (
                  <Icon aria-hidden="true" className="size-8" />
                )}
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
