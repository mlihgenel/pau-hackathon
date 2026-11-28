"use client";
import { shortName, usersByRole } from "@/lib/client";
import { dayIndex } from "@/lib/time";
import type { Snapshot, Task } from "@/lib/types";
import { cn } from "@/lib/utils";

const PENDING: Task["status"][] = ["assigned", "in_progress"];

/** Personel yükü: bugün biten / toplam (koyu yeşil = biten, açık mavi = atanmış bekleyen) */
export function StaffLoad({ snap, className }: { snap: Snapshot; className?: string }) {
  const today = dayIndex(snap.simNow);
  const rows = usersByRole(snap, "staff").map((u) => {
    const mine = snap.tasks.filter(
      (t) =>
        t.staffId === u.id &&
        t.status !== "cancelled" &&
        t.status !== "planned" &&
        dayIndex(t.doneAt ?? t.startedAt ?? t.assignedAt ?? t.createdAt) === today,
    );
    const done = mine.filter((t) => t.status === "done").length;
    const pending = mine.filter((t) => PENDING.includes(t.status)).length;
    return { id: u.id, name: shortName(u.name), done, pending, total: mine.length };
  });
  const max = Math.max(1, ...rows.map((r) => r.total));
  return (
    <section className={cn("flex flex-col gap-3.5 rounded-2xl border border-line bg-white p-5", className)}>
      <h2 className="font-display text-lg font-bold">Personel yükü</h2>
      {rows.map((r) => (
        <div key={r.id} className="flex flex-col gap-1.5">
          <div className="flex justify-between text-sm">
            <span className="font-semibold">{r.name}</span>
            <span className="text-subtle">
              {r.done} bitti / {r.total}
            </span>
          </div>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-skip-bg">
            <div className="bg-ok-fg" style={{ width: `${(100 * r.done) / max}%` }} />
            <div className="bg-active-bar" style={{ width: `${(100 * r.pending) / max}%` }} />
          </div>
        </div>
      ))}
      <span className="text-xs text-subtle">Koyu: biten · açık: atanmış, bekleyen</span>
    </section>
  );
}
