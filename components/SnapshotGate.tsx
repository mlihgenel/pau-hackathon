"use client";
import type { ReactNode } from "react";
import { WifiOff } from "lucide-react";
import type { Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Snapshot yoksa iskelet ya da "Sunucuya bağlanılamadı" gösterir; varsa çocukları çizer. */
export function SnapshotGate({
  snap,
  error,
  children,
  className,
}: {
  snap: Snapshot | undefined;
  error: unknown;
  children: (snap: Snapshot) => ReactNode;
  className?: string;
}) {
  if (snap) return <>{children(snap)}</>;
  if (error) {
    return (
      <div className={cn("flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-card bg-white p-6 text-center", className)}>
        <WifiOff aria-hidden="true" className="size-8 text-dnd-dot" />
        <div className="text-base font-semibold">Sunucuya bağlanılamadı</div>
        <div className="text-sm text-subtle">Her 2 saniyede bir yeniden deneniyor…</div>
      </div>
    );
  }
  return (
    <div className={cn("flex flex-col gap-3 p-4", className)} aria-busy="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-24 animate-pulse rounded-card bg-line" />
      ))}
    </div>
  );
}
