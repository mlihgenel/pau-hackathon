"use client";
import { Avatar } from "@/components/Primitives";
import { shortName } from "@/lib/client";
import { VISUAL } from "@/lib/status";
import type { Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

type Member = Snapshot["team"][number];

export function teamText(m: Member): string {
  const n = shortName(m.name);
  if (m.status === "in_progress") return m.roomCode ? `${n} · ${m.roomCode} temizliyor` : `${n} · temizliyor`;
  if (m.status === "assigned") return m.roomCode ? `${n} · ${m.roomCode}` : `${n} · görevde`;
  return `${n} · boşta`;
}

/** ARKADAŞLAR: diğer personelin anlık durumu (aynı odaya iki kişi gitmesin) */
export function TeamStrip({ snap, selfId }: { snap: Snapshot; selfId?: string }) {
  const others = (snap.team ?? []).filter((m) => m.staffId !== selfId);
  if (others.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {others.map((m) => (
        <span
          key={m.staffId}
          className={cn(
            "flex min-w-0 max-w-full items-center gap-2 rounded-full py-2 pl-2 pr-3 text-[13px] font-semibold",
            m.status === "idle" ? VISUAL.skip.pill : VISUAL.active.pill,
            m.status === "in_progress" && "ring-1 ring-active-dot",
          )}
        >
          <Avatar text={shortName(m.name)[0] ?? "?"} className={m.status === "idle" ? "bg-skip-fg" : undefined} />
          <span className="min-w-0 truncate">{teamText(m)}</span>
        </span>
      ))}
    </div>
  );
}
