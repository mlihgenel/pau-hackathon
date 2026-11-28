"use client";
import { Check } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isValidTime, untilTR } from "@/lib/client";
import { VISUAL, isOverdue, roomTileLabel, roomVisual, type Audience } from "@/lib/status";
import { fmtHHMM } from "@/lib/time";
import type { RoomView, Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Yalnızca karo görünümü için kısa ifadeler (anlam lib/status.ts'te; tam metin ipucunda kalır) */
const TILE_SHORT: Record<string, string> = {
  "önce kapıyı çalın": "kapıyı çalın",
};

/** Karoda en çok 2 satır: uzun tek satır " · " yerinden ikiye bölünür, bilinen uzun ifadeler kısaltılır. */
function tileLines(lines: string[]): string[] {
  const out = lines.map((l) => TILE_SHORT[l] ?? l);
  if (out.length === 1 && out[0].length > 13) {
    const i = out[0].indexOf(" · ");
    if (i > 0) return [out[0].slice(0, i), out[0].slice(i + 3)];
  }
  return out.slice(0, 2);
}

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
  /** admin: 64 px · phone: 84 px · mini: 56 px (admin/mini: en çok 2 satır, uzunu ipucunda) */
  size?: "admin" | "phone" | "mini";
}) {
  const v = roomVisual(room, snap);
  const { lines, badge, check } = roomTileLabel(room, snap, audience, selfStaffId);
  const mine = v === "active" && selfStaffId && room.activeTask?.staffId === selfStaffId;
  const overdue = isOverdue(room) && v !== "clean" && v !== "active";
  const av = room.availability;

  const shown = size === "phone" ? lines : tileLines(lines);

  const tile = (
    <div
      className={cn(
        "flex flex-col justify-between overflow-hidden",
        size === "phone" ? "h-[84px] rounded-btn p-2.5" : size === "mini" ? "h-14 rounded-[10px] px-2 py-[7px]" : "h-16 rounded-tile px-2.5 py-2",
        VISUAL[v].tile,
        (mine || overdue) && cn("border-2", VISUAL[v].ring),
        v === "active" && room.activeTask?.status === "in_progress" && "animate-pulse",
      )}
    >
      <span className="flex shrink-0 items-center justify-between gap-1">
        <span className={cn("whitespace-nowrap font-display font-bold leading-none", size === "mini" ? "text-[13px]" : size === "phone" ? "text-base" : "text-[15px]")}>
          {room.code}
        </span>
        {check && <Check aria-label="Temiz" className={cn("shrink-0 text-ok-fg", size === "mini" ? "size-3.5" : "size-4")} strokeWidth={3} />}
        {badge && size !== "mini" && (
          <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-active-fg text-[10px] font-bold text-white">
            {badge}
          </span>
        )}
      </span>
      <span
        className={cn(
          "block min-w-0 shrink-0 font-semibold",
          size === "mini" ? "text-[10px] leading-3" : "text-[11px] leading-[14px]",
          v === "clean" && VISUAL.clean.fg,
          overdue && "font-bold",
        )}
      >
        {size === "phone" || shown.length > 1 ? (
          shown.map((l, i) => (
            <span key={i} className="block truncate">
              {l}
            </span>
          ))
        ) : (
          <span className="line-clamp-2 break-words">{shown[0]}</span>
        )}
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
        {size !== "phone" && lines.join(" · ") !== av?.publicLabel && <div>{lines.join(" · ")}</div>}
        <div>{av?.publicLabel}</div>
        {audience === "admin" && av?.reason && <div className="opacity-80">Gerekçe: {av.reason}</div>}
        {isValidTime(av?.windowEnd) && <div className="opacity-80">Pencere: {untilTR(fmtHHMM(av.windowEnd))}</div>}
        {audience === "admin" && av?.notes?.length ? <div className="opacity-80">Not: {av.notes.join(" · ")}</div> : null}
        {room.daysSinceClean ? <div className="opacity-80">{room.daysSinceClean} gündür temizlenmedi</div> : null}
      </TooltipContent>
    </Tooltip>
  );
}
