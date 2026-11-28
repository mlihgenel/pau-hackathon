"use client";
import { Check } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isValidTime, untilTR } from "@/lib/client";
import { VISUAL, isOverdue, roomTileLabel, roomVisual, type Audience } from "@/lib/status";
import { fmtHHMM } from "@/lib/time";
import type { RoomView, Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

export function RoomTile({
  room,
  snap,
  audience,
  selfStaffId,
  size = "admin",
}: {
  room: RoomView;
  snap: Snapshot;
  audience: Audience;
  selfStaffId?: string;
  /** admin: 64 px · phone: 84 px · mini: 52 px */
  size?: "admin" | "phone" | "mini";
}) {
  const v = roomVisual(room, snap);
  const { lines, badge, check } = roomTileLabel(room, snap, audience, selfStaffId);
  const mine = v === "active" && selfStaffId && room.activeTask?.staffId === selfStaffId;
  const overdue = isOverdue(room) && v !== "clean" && v !== "active";
  const av = room.availability;

  const tile = (
    <div
      className={cn(
        "flex flex-col justify-between overflow-hidden",
        size === "phone" ? "h-[84px] rounded-btn p-2.5" : size === "mini" ? "h-12 rounded-[10px] px-2 py-1.5" : "h-16 rounded-tile px-2.5 py-2",
        VISUAL[v].tile,
        (mine || overdue) && cn("border-2", VISUAL[v].ring),
        v === "active" && room.activeTask?.status === "in_progress" && "animate-pulse",
      )}
    >
      <span className="flex items-center justify-between gap-1">
        <span className={cn("font-display font-bold leading-none", size === "mini" ? "text-[13px]" : size === "phone" ? "text-base" : "text-[15px]")}>
          {room.code}
        </span>
        {check && <Check aria-label="Temiz" className="size-4 shrink-0 text-ok-fg" strokeWidth={3} />}
        {badge && size !== "mini" && (
          <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-active-fg text-[10px] font-bold text-white">
            {badge}
          </span>
        )}
      </span>
      <span
        className={cn(
          "font-semibold",
          size === "mini" ? "truncate" : "line-clamp-2",
          size === "mini" ? "text-[10px] leading-3" : "text-[11px] leading-[14px]",
          v === "clean" && VISUAL.clean.fg,
          overdue && "font-bold",
        )}
      >
        {size === "phone" ? lines.map((l, i) => <span key={i} className="block truncate">{l}</span>) : lines.join(" · ")}
      </span>
    </div>
  );

  return (
    <Tooltip>
      <TooltipTrigger render={<div className="cursor-default" />}>{tile}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-64 flex-col items-start gap-0.5 text-left">
        <div className="font-semibold">
          {room.code} · {room.type === "office" ? "Ofis" : "Sınıf"} · Kat {room.floor}
        </div>
        <div>{av?.publicLabel}</div>
        {audience === "admin" && av?.reason && <div className="opacity-80">Gerekçe: {av.reason}</div>}
        {isValidTime(av?.windowEnd) && <div className="opacity-80">Pencere: {untilTR(fmtHHMM(av.windowEnd))}</div>}
        {audience === "admin" && av?.notes?.length ? <div className="opacity-80">Not: {av.notes.join(" · ")}</div> : null}
        {room.daysSinceClean ? <div className="opacity-80">{room.daysSinceClean} gündür temizlenmedi</div> : null}
      </TooltipContent>
    </Tooltip>
  );
}
