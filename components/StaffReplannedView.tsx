"use client";
import { ArrowRight, Check, Info, Sparkles } from "lucide-react";
import { SectionLabel, StatusPill } from "@/components/Primitives";
import { TaskRow, myOpenTasks, taskMeta, taskWindow } from "@/components/StaffTasksView";
import { isValidTime, roomById, roomCode, sfx, shortName } from "@/lib/client";
import { ROOM_TYPE_LABEL, availabilityVisual } from "@/lib/status";
import { TASK_MIN, dayIndex, fmtHHMM, weekdayName } from "@/lib/time";
import type { AgentLog, Snapshot, User } from "@/lib/types";

export interface Replan {
  roomId: string;
  kind: "occupied" | "blocked";
  /** Basış anındaki açık görev ve günlük kimlikleri: "yeni" olanı ayırt etmek için */
  taskIds: string[];
  logIds: string[];
}

const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;

/**
 * Odanın yeniden sıraya gireceği saat ("13:00"), yalnızca veriden: önce ajanın bu oda için
 * BAŞARILI defer kararı, yoksa oda için bugüne planlanmış görev. Bilinmiyorsa null (saat yazılmaz).
 */
function retryAt(snap: Snapshot, logs: AgentLog[], roomId: string, code: string): string | null {
  for (const l of logs)
    for (const a of l.actions) {
      if (!a.ok || a.tool !== "defer" || !a.input || typeof a.input !== "object") continue;
      const i = a.input as Record<string, unknown>;
      const r = i.room_id ?? i.roomId;
      if ((r === roomId || r === code) && typeof i.until === "string" && HHMM.test(i.until)) return i.until;
    }
  const planned = snap.tasks
    .filter((t) => t.roomId === roomId && t.status === "planned" && isValidTime(t.scheduledFor) && t.scheduledFor > snap.simNow)
    .filter((t) => dayIndex(t.scheduledFor!) === dayIndex(snap.simNow))
    .sort((a, b) => a.scheduledFor! - b.scheduledFor!)[0];
  return planned ? fmtHHMM(planned.scheduledFor!) : null;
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
  // Personel snapshot'ı günlükleri ayıklamış olabilir: o durumda yalnızca agentRunning'e bakılır.
  const logsVisible = Array.isArray(snap.agentLogs);
  const newLogs = (snap.agentLogs ?? []).filter((l) => !replan.logIds.includes(l.id));
  const open = myOpenTasks(snap, me.id);
  const fresh = open.find((t) => !replan.taskIds.includes(t.id) && t.roomId !== replan.roomId);
  const room = fresh ? roomById(snap, fresh.roomId) : undefined;
  const waiting = !fresh && (snap.agentRunning || (logsVisible && newLogs.length === 0)) && !timedOut;
  const llm = newLogs[0]?.mode === "llm";
  const until = retryAt(snap, newLogs, replan.roomId, code);
  const later = open.filter((t) => t.id !== fresh?.id);

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <span className="font-display text-2xl font-bold @2xl:text-[28px] @2xl:leading-9">Görevlerim</span>
        <span className="shrink-0 text-[13px] text-subtle @2xl:text-sm">
          {weekdayName(snap.simNow, true)} {fmtHHMM(snap.simNow)}
        </span>
      </div>

      {/* Dar: tek sütun. Geniş (≥ 896 px): solda ajan kartı, sağda SONRA listesi */}
      <div className="grid grid-cols-1 gap-2.5 @4xl:grid-cols-[minmax(0,1.45fr)_minmax(300px,1fr)] @4xl:items-start @4xl:gap-8">
        <section className="flex min-w-0 flex-col gap-2.5 @2xl:gap-3">
          <div role="status" className="flex gap-2.5 rounded-btn border border-line bg-white px-3.5 py-3">
            <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-ok-fg" strokeWidth={2.5} />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[15px] font-semibold">Teşekkürler {shortName(me.name)}</span>
              <span className="text-[13px] leading-[19px] text-subtle">
                {replan.kind === "occupied" ? `${code} sonraya alındı.` : `${code} için "giremedim" kaydedildi.`}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="font-display text-[44px] font-bold leading-[48px]">{room.code}</span>
                  <span className="text-sm text-on-ink-soft">{ROOM_TYPE_LABEL[room.type]}</span>
                </div>
                {taskWindow(fresh) && <StatusPill v="ok">{taskWindow(fresh)}</StatusPill>}
              </div>
              <p className="text-sm leading-[21px] text-on-ink-body [overflow-wrap:anywhere]">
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
        </section>

        <aside className="flex min-w-0 flex-col gap-2.5 @2xl:gap-3">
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
              right={until ? `${until} sonrası` : ""}
            />
          </div>
        </aside>
      </div>

      <div className="flex-1 @2xl:hidden" />
      <p className="flex items-center gap-2 text-xs leading-[18px] text-subtle @2xl:mt-2">
        <Info aria-hidden="true" className="size-4 shrink-0" />
        {until ? `Kaydedildi; oda ${sfx(until, "abl")} sonra yeniden sıraya girer.` : "Kaydedildi; oda uygun olunca yeniden sıraya girer."}
      </p>
    </>
  );
}
