"use client";
import { Ban, Settings2, TriangleAlert } from "lucide-react";
import { roomCode, shortName, userName } from "@/lib/client";
import { MODE_BADGE } from "@/lib/status";
import { fmtHHMM } from "@/lib/time";
import type { AgentAction, AgentLog as AgentLogT, Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

const str = (v: unknown): string | undefined =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;

/** Araç çağrısını kısa imzaya çevirir: assign_task(ali, B-104, normal) */
export function formatCall(a: AgentAction, snap: Snapshot): string {
  const i = (a.input && typeof a.input === "object" ? a.input : {}) as Record<string, unknown>;
  const room = str(i.room_id) ?? str(i.roomId);
  const staff = str(i.staff_id) ?? str(i.staffId);
  const user = str(i.user_id) ?? str(i.userId);
  const taskId = str(i.task_id) ?? str(i.taskId);
  const who = (id?: string) => (id ? shortName(userName(snap, id)).toLocaleLowerCase("tr") : "?");
  let args: string[];
  switch (a.tool) {
    case "assign_task":
      args = [who(staff), roomCode(snap, room), str(i.task_type) ?? ""].filter(Boolean);
      break;
    case "cancel_task": {
      const t = snap.tasks.find((x) => x.id === taskId);
      args = [t ? roomCode(snap, t.roomId) : taskId ?? "?"];
      break;
    }
    case "notify":
      args = [who(user)];
      break;
    case "defer":
      args = [roomCode(snap, room), str(i.until) ?? "?"];
      break;
    case "flag_admin":
      args = [];
      break;
    default:
      args = Object.values(i)
        .map(str)
        .filter((x): x is string => !!x && x.length < 24);
  }
  return `${a.tool}(${args.join(", ")})`;
}

function LogEntry({ log, snap, highlight, boxed }: { log: AgentLogT; snap: Snapshot; highlight?: boolean; boxed?: boolean }) {
  const mode = MODE_BADGE[log.mode] ?? MODE_BADGE.fallback;
  return (
    <article
      className={cn(
        "flex flex-col gap-1.5",
        boxed ? "rounded-tile border px-3.5 py-3" : "border-t border-line-soft py-3.5",
        boxed && (highlight ? "border-ai-border bg-ai-tint" : "border-line"),
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-sm font-bold tabular-nums">{fmtHHMM(log.ts)}</span>
        <span className="min-w-0 flex-1 truncate text-[13px] text-subtle" title={log.trigger}>
          {log.trigger}
        </span>
        <span className="text-[11px] tabular-nums text-subtle">
          {log.durationMs >= 1000 ? `${(log.durationMs / 1000).toFixed(1)} sn` : `${log.durationMs} ms`}
        </span>
        <span className={cn("rounded-md px-2 py-0.5 text-[11px] font-bold", mode.cls)}>{mode.label}</span>
      </div>
      {log.summary && <p className="text-sm leading-[21px]">{log.summary}</p>}
      {log.actions.length > 0 && (
        <code className="break-words font-mono text-xs leading-[18px] text-subtle-strong" title={log.actions.map((a) => a.result).join("\n")}>
          {log.actions.map((a) => formatCall(a, snap)).join(" · ")}
        </code>
      )}
      {log.rejected.map((a, i) => (
        <div key={i} className="mt-1 flex items-start gap-2 rounded-[10px] bg-dnd-bg px-2.5 py-2">
          <Ban aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-dnd-fg" />
          <span className="text-[13px] leading-[19px] text-dnd-strong">
            <b>Reddedildi (kural denetimi):</b> {formatCall(a, snap)}. {a.result}
          </span>
        </div>
      ))}
      {log.systemActions.length > 0 && (
        <ul className="flex flex-col gap-0.5">
          {log.systemActions.map((s, i) => (
            <li key={i} className="flex items-start gap-1.5 text-xs text-subtle">
              <Settings2 aria-hidden="true" className="mt-px size-3.5 shrink-0" /> {s}
            </li>
          ))}
        </ul>
      )}
      {log.error && (
        <p className="flex items-start gap-1.5 text-xs font-medium text-dnd-fg">
          <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" /> {log.error}
        </p>
      )}
    </article>
  );
}

export function AgentLog({ snap, limit, boxed }: { snap: Snapshot; limit?: number; boxed?: boolean }) {
  // Sunucu yeniden eskiye veriyor (sözleşme); sıra olduğu gibi kullanılır.
  const logs = (snap.agentLogs ?? []).slice(0, limit ?? undefined);
  if (logs.length === 0) {
    return (
      <p className="rounded-tile border border-dashed border-line-strong p-4 text-center text-sm text-subtle">
        Henüz ajan çalışmadı. Saati ilerletin ya da &ldquo;Ajanı tetikle&rdquo;ye basın.
      </p>
    );
  }
  return (
    <div className={cn("flex flex-col", boxed && "gap-2.5")}>
      {logs.map((l, i) => (
        <LogEntry key={l.id} log={l} snap={snap} highlight={i === 0} boxed={boxed} />
      ))}
    </div>
  );
}

/** Başlık + "canlı" noktası */
export function AgentLogHeader({ live = "canlı", small }: { live?: string; small?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <h2 className={cn("font-display font-bold", small ? "text-lg" : "text-xl")}>Ajan Günlüğü</h2>
      <span className="ml-auto flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-ok-fg">
        <span aria-hidden="true" className="size-2 rounded-full bg-ok-dot" />
        {live}
      </span>
    </div>
  );
}
