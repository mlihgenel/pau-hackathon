"use client";
import { ArrowRight, Check, Info, Sparkles } from "lucide-react";
import { SectionLabel, StatusPill } from "@/components/Primitives";
import { TaskRow, myOpenTasks, taskMeta, taskWindow } from "@/components/StaffTasksView";
import { roomById, roomCode, shortName } from "@/lib/client";
import { ROOM_TYPE_LABEL, availabilityVisual } from "@/lib/status";
import { TASK_MIN, fmtHHMM, weekdayName } from "@/lib/time";
import type { AgentLog, Snapshot, User } from "@/lib/types";

export interface Replan {
  roomId: string;
  kind: "occupied" | "blocked";
  /** Basış anındaki açık görev ve günlük kimlikleri: "yeni" olanı ayırt etmek için */
  taskIds: string[];
  logIds: string[];
}

/** Ajanın bu oda için verdiği erteleme saati ("13:00") */
function deferUntil(logs: AgentLog[], roomId: string, code: string): string | null {
  for (const l of logs)
    for (const a of l.actions) {
      if (a.tool !== "defer" || !a.input || typeof a.input !== "object") continue;
      const i = a.input as Record<string, unknown>;
      const r = i.room_id ?? i.roomId;
      if ((r === roomId || r === code) && typeof i.until === "string") return i.until;
    }
  return null;
}

/** P3 · "Odada"/"Giremedim" sonrası ajanın yeniden planlaması */
export function StaffReplannedView({
  snap,
  me,
  replan,
  timedOut,
  onOpen,
}: {
  snap: Snapshot;
  me: User;
  replan: Replan;
  /** 30 sn geçti ve ajan yanıtı gelmediyse bekleme iskeleti kapanır */
  timedOut: boolean;
  onOpen: (taskId: string) => void;
}) {
  const code = roomCode(snap, replan.roomId);
  const newLogs = snap.agentLogs.filter((l) => !replan.logIds.includes(l.id));
  const open = myOpenTasks(snap, me.id);
  const fresh = open.find((t) => !replan.taskIds.includes(t.id) && t.roomId !== replan.roomId);
  const room = fresh ? roomById(snap, fresh.roomId) : undefined;
  const waiting = !fresh && (snap.agentRunning || newLogs.length === 0) && !timedOut;
  const llm = newLogs[0]?.mode === "llm";
  const until = deferUntil(newLogs, replan.roomId, code);
  const later = open.filter((t) => t.id !== fresh?.id);

  return (
    <>
      <div className="flex items-center justify-between">
        <span className="font-display text-2xl font-bold">Görevlerim</span>
        <span className="text-[13px] text-subtle">
          {weekdayName(snap.simNow, true)} {fmtHHMM(snap.simNow)}
        </span>
      </div>

      <div role="status" className="flex gap-2.5 rounded-btn border border-line bg-white px-3.5 py-3">
        <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-ok-fg" strokeWidth={2.5} />
        <div className="flex flex-col gap-0.5">
          <span className="text-[15px] font-semibold">Teşekkürler {shortName(me.name)}</span>
          <span className="text-[13px] leading-[19px] text-subtle">
            {replan.kind === "occupied" ? `${code} sonraya alındı.` : `${code} için "giremedim" kaydedildi.`}{" "}
            {until ? `${until} sonrasında kapı çalmadan tekrar sıraya girecek.` : "Ajan odayı uygun bir zamanda tekrar sıraya alacak."}
          </span>
        </div>
      </div>

      {waiting ? (
        <div className="flex flex-col gap-3 rounded-card-lg bg-ink p-[18px] text-white" aria-busy="true">
          <div className="flex items-center gap-2 text-xs font-bold tracking-[0.8px] text-ai-label">
            <Sparkles aria-hidden="true" className="size-4 animate-pulse" /> AJAN YENİDEN PLANLIYOR…
          </div>
          <div className="h-12 w-32 animate-pulse rounded-lg bg-ink-raised" />
          <div className="h-10 animate-pulse rounded-lg bg-ink-raised" />
          <div className="h-14 animate-pulse rounded-btn bg-ink-raised" />
        </div>
      ) : fresh && room ? (
        <div className="flex flex-col gap-3 rounded-card-lg bg-ink p-[18px] text-white">
          <div className="flex items-center gap-2 text-xs font-bold tracking-[0.8px] text-ai-label">
            {llm && <Sparkles aria-hidden="true" className="size-4" />}
            {llm ? "AJAN YENİ GÖREV VERDİ" : "PLAN GÜNCELLENDİ"}
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="font-display text-[44px] font-bold leading-[48px]">{room.code}</span>
              <span className="text-sm text-on-ink-soft">{ROOM_TYPE_LABEL[room.type]}</span>
            </div>
            {taskWindow(fresh) && <StatusPill v="ok">{taskWindow(fresh)}</StatusPill>}
          </div>
          <p className="text-sm leading-[21px] text-on-ink-body">
            {fresh.reason || `Görev ~${TASK_MIN[fresh.taskType]} dk.`}
            {fresh.instructions ? ` Talimat: ${fresh.instructions}` : ""}
          </p>
          <button
            type="button"
            onClick={() => onOpen(fresh.id)}
            className="flex h-14 items-center justify-center gap-2 rounded-btn bg-white text-[17px] font-bold text-ink"
          >
            Göreve git <ArrowRight aria-hidden="true" className="size-5" />
          </button>
        </div>
      ) : (
        <div className="rounded-card-lg border border-dashed border-line-strong bg-white p-5 text-center text-sm leading-5 text-subtle">
          Şu an uygun oda yok. Ajan yeni bir pencere açılınca haber verecek.
        </div>
      )}

      <SectionLabel className="mt-1">Sonra</SectionLabel>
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
        <TaskRow
          code={code}
          dot="dnd"
          meta={`${ROOM_TYPE_LABEL[roomById(snap, replan.roomId)?.type ?? "office"]} · ertelendi`}
          right={until ? `${until} sonrası` : "sonra"}
        />
      </div>

      <div className="flex-1" />
      <p className="flex items-center gap-2 text-xs leading-[18px] text-subtle">
        <Info aria-hidden="true" className="size-4 shrink-0" />
        {replan.kind === "occupied" ? "\"Odada\"" : "\"Giremedim\""} bildirimin müsaitlik tahminine veri olarak eklendi.
      </p>
    </>
  );
}
