"use client";
import { ArrowRight, Clock } from "lucide-react";
import { AgentLog, AgentLogHeader } from "@/components/AgentLog";
import { FloorGrid } from "@/components/FloorGrid";
import { KpiCard, Legend, Logo, SectionLabel } from "@/components/Primitives";
import { StaffLoad } from "@/components/StaffLoad";
import { SummaryButton, SummaryCard, useSummary } from "@/components/SummaryCard";
import { roomCode, usersByRole } from "@/lib/client";
import { dayIndex, fmtHHMM, weekdayName } from "@/lib/time";
import type { Metrics, Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

/** coveragePct 0-100 beklenir; 0-1 gelirse yüzdeye çevrilir. */
function coverageOf(m: Metrics): number {
  const v = m.coveragePct;
  if (v > 0 && v <= 1 && m.needToday > 0 && Math.abs(v - m.cleanedToday / m.needToday) < 0.005) return Math.round(v * 100);
  return Math.round(v);
}

function useKpis(snap: Snapshot) {
  const m = snap.metrics;
  const today = dayIndex(snap.simNow);
  const running = snap.tasks.filter((t) => t.status === "in_progress").length;
  const queued = snap.tasks.filter((t) => t.status === "assigned").length;
  const notNow = snap.rooms.filter((r) => r.availability?.status === "NOT_NOW").length;
  const wasted = snap.tasks
    .filter((t) => (t.status === "occupied" || t.status === "blocked") && dayIndex(t.doneAt ?? t.startedAt ?? t.assignedAt ?? t.createdAt) === today)
    .sort((a, b) => (b.doneAt ?? b.createdAt) - (a.doneAt ?? a.createdAt))[0];
  const overdue = snap.rooms.filter((r) => r.type === "office" && (r.daysSinceClean ?? 0) >= 3).map((r) => r.code);
  return { m, cov: coverageOf(m), running, queued, notNow, wasted, overdue };
}

const FLOW = ["Olay", "Algıla (kod)", "Karar ver (LLM)", "Doğrula (kod)", "Uygula + günlüğe yaz"];

function FlowStrip() {
  return (
    <div className="flex flex-col gap-2 border-t border-line-soft pt-3.5">
      <span className="text-xs font-bold uppercase tracking-[0.8px] text-subtle">Akış: Olay → Ajan → Ekran</span>
      <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
        {FLOW.map((f, i) => (
          <span key={f} className="flex items-center gap-2">
            <span className={cn("rounded-lg px-2.5 py-1.5", i === 2 ? "bg-ink text-white" : "bg-ground")}>{f}</span>
            {i < FLOW.length - 1 && <ArrowRight aria-hidden="true" className="size-4 text-subtle" />}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Yönetici bildirimleri (feedback, info, room_cleaned …): düz liste, bugün, yeniden eskiye */
function AdminNotifs({ snap, limit = 5, className }: { snap: Snapshot; limit?: number; className?: string }) {
  const admins = new Set(usersByRole(snap, "admin").map((u) => u.id));
  const today = dayIndex(snap.simNow);
  const list = (snap.notifications ?? [])
    .filter((n) => admins.has(n.userId) && dayIndex(n.ts) === today)
    .sort((a, b) => b.ts - a.ts)
    .slice(0, limit);
  if (list.length === 0) return null;
  return (
    <section className={cn("flex flex-col gap-2", className)}>
      <SectionLabel>Bildirimler</SectionLabel>
      <ul className="flex flex-col gap-1">
        {list.map((n) => (
          <li key={n.id} className="flex items-start gap-2 text-sm">
            <span className="w-11 shrink-0 font-display font-semibold tabular-nums text-subtle">{fmtHHMM(n.ts)}</span>
            <span className={cn("min-w-0", n.kind === "feedback" && "text-dnd-fg")}>{n.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** problem.txt: "hangi saatlerde hangi sınıf boş" → bugünün boş pencereleri (yalnızca tam panel) */
function ClassroomWindows({ snap, className }: { snap: Snapshot; className?: string }) {
  const rows = snap.classroomWindows ?? [];
  if (rows.length === 0) return null;
  return (
    <section className={cn("flex flex-col gap-3 rounded-2xl border border-line bg-white p-5", className)}>
      <h2 className="font-display text-lg font-bold">Sınıfların bugünkü boş pencereleri</h2>
      <ul className="flex flex-col gap-1.5 text-sm">
        {rows.map((r) => (
          <li key={r.roomId} className="flex gap-3">
            <span className="w-14 shrink-0 font-display font-bold">{r.code}</span>
            <span className="min-w-0 tabular-nums text-subtle-strong">
              {r.windows.length
                ? r.windows.map((w) => `${fmtHHMM(w.start)}–${fmtHHMM(w.end)}`).join(" · ")
                : "Boş pencere yok"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** /demo içindeki sıkıştırılmış yönetici görünümü */
export function AdminPanelCompact({ snap }: { snap: Snapshot }) {
  const k = useKpis(snap);
  const summary = useSummary(snap.simNow);
  return (
    <div className="flex h-[860px] min-w-0 flex-col gap-4 rounded-[20px] bg-white p-5">
      <div className="grid grid-cols-4 gap-2.5">
        <KpiCard compact label="Kapsama" value={`%${k.cov}`} />
        <KpiCard compact label="Sürüyor" value={k.running} />
        <KpiCard compact label="Boşa ziyaret" value={k.m.occupiedToday} />
        <KpiCard compact label="Geciken (3+ gün)" value={k.m.overdueOffices} valueClass={k.m.overdueOffices ? "text-dnd-fg" : undefined} />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-5">
        <div className="flex min-h-0 flex-col gap-3">
          <AgentLogHeader small live="2 sn'de bir güncellenir" />
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <AgentLog snap={snap} boxed />
          </div>
        </div>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Canlı kat planı</h2>
            </div>
            <Legend className="text-[11px]" />
            <FloorGrid snap={snap} audience="admin" minTile={78} size="mini" />
          </section>
          <AdminNotifs snap={snap} limit={3} />
          <SummaryCard s={summary} showButton className="p-4" />
        </div>
      </div>
      <FlowStrip />
    </div>
  );
}

/** /yonetici tam sayfa paneli */
export function AdminPanel({ snap }: { snap: Snapshot }) {
  const k = useKpis(snap);
  const summary = useSummary(snap.simNow);
  return (
    <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex items-center gap-2.5">
          <Logo size={28} />
          <span className="font-display text-[22px] font-bold">KapıKolu</span>
        </div>
        <span className="text-[15px] text-subtle">Yönetici paneli · canlı görünüm</span>
        <div className="flex-1" />
        <span className="flex h-11 items-center gap-2 rounded-[10px] border border-line bg-white px-3 text-sm font-semibold">
          <Clock aria-hidden="true" className="size-[18px]" />
          {weekdayName(snap.simNow, true)} · {fmtHHMM(snap.simNow)}
        </span>
        <SummaryButton s={summary} />
      </header>

      <section aria-label="Göstergeler" className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
        <KpiCard
          label="Kapsama (bugün)"
          value={`%${k.cov}`}
          bar={k.cov}
          sub={`${k.m.needToday} alandan ${k.m.cleanedToday} tanesi temiz`}
        />
        <KpiCard label="Sürüyor / sırada" value={`${k.running} / ${k.queued}`} sub={`${k.notNow} oda şu an uygun değil`} />
        <KpiCard
          label="Boşa giden ziyaret"
          value={k.m.occupiedToday}
          sub={
            k.wasted
              ? `${roomCode(snap, k.wasted.roomId)} · ${k.wasted.status === "occupied" ? "\"Odada\" bildirildi" : "\"Giremedim\" bildirildi"}, ajan yeniden planladı`
              : "Bugün boşa giden ziyaret yok"
          }
        />
        <KpiCard
          label="Geciken (3+ gün)"
          value={k.m.overdueOffices}
          valueClass={k.m.overdueOffices ? "text-dnd-fg" : undefined}
          sub={k.overdue.length ? k.overdue.join(", ") : "Geciken oda yok"}
        />
      </section>

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
          <section className="flex flex-col gap-4 rounded-2xl border border-line bg-white p-5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <h2 className="font-display text-xl font-bold">Canlı kat planı</h2>
              <div className="flex-1" />
              <Legend />
            </div>
            <FloorGrid snap={snap} audience="admin" />
          </section>
          <div className="flex flex-wrap gap-5">
            <SummaryCard s={summary} className="flex-[3_1_360px]" />
            <StaffLoad snap={snap} className="flex-[2_1_260px]" />
          </div>
          <ClassroomWindows snap={snap} />
        </div>
        <section className="flex min-w-0 flex-[1_1_380px] flex-col gap-1 rounded-2xl border border-line bg-white p-5">
          <AdminNotifs snap={snap} className="mb-3" />
          <div className="mb-2">
            <AgentLogHeader />
          </div>
          <AgentLog snap={snap} />
        </section>
      </div>
    </div>
  );
}
