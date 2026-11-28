"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { LayoutGrid, ListChecks } from "lucide-react";
import { Logo, TabBar, type TabItem } from "@/components/Primitives";
import { StaffFloorView } from "@/components/StaffFloorView";
import { StaffReplannedView, type Replan } from "@/components/StaffReplannedView";
import { StaffTaskView, type TaskAction } from "@/components/StaffTaskView";
import { StaffTasksView, myOpenTasks, notifLine } from "@/components/StaffTasksView";
import { post, roomCode, usersByRole } from "@/lib/client";
import { fmtHHMM } from "@/lib/time";
import type { Notification, Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

export type StaffView = "tasks" | "task" | "replanned" | "floor";

const notifKey = (n: Notification) => `${n.id}|${n.ts}|${n.text}`;

/** Seçili personelin YENİ bildirimleri toast olarak (geçmiş bildirimler gösterilmez). */
function useStaffToasts(snap: Snapshot, staffId: string | undefined) {
  const seen = useRef<Set<string> | null>(null);
  const lastNow = useRef<number>(snap.simNow);
  useEffect(() => {
    const all = snap.notifications ?? [];
    if (seen.current === null || snap.simNow < lastNow.current) {
      // ilk yükleme ya da sıfırlama
      seen.current = new Set(all.map(notifKey));
      lastNow.current = snap.simNow;
      return;
    }
    lastNow.current = snap.simNow;
    for (const n of all) {
      const k = notifKey(n);
      if (seen.current.has(k)) continue;
      seen.current.add(k);
      if (n.userId !== staffId) continue;
      if (n.kind === "room_cleaned") toast.success(notifLine(snap, n), { duration: 6000 });
      else toast.info(n.text, { description: fmtHHMM(n.ts), duration: 6000 });
    }
  }, [snap, staffId]);
}

const TABS: TabItem<"tasks" | "floor">[] = [
  { key: "tasks", label: "Görevler", icon: <ListChecks /> },
  { key: "floor", label: "Kat", icon: <LayoutGrid /> },
];

/**
 * Personel paneli. Kök bir CSS container'dır: verilen genişliğe göre uyum sağlar.
 * < 672 px (ör. /demo telefon çerçevesi): telefon düzeni + alt menü.
 * ≥ 672 px: üst çubukta menü; ≥ 896 px: iki sütunlu web düzeni (içerik en çok 1200 px).
 * `picker` (isteğe bağlı): dar düzende en üstte şerit, geniş düzende üst çubuğun sağında.
 */
export function StaffPanel({ snap, staffId, picker }: { snap: Snapshot; staffId?: string; picker?: ReactNode }) {
  const staff = usersByRole(snap, "staff");
  const me = staff.find((u) => u.id === staffId) ?? staff[0];

  const [view, setView] = useState<StaffView>("tasks");
  const [taskId, setTaskId] = useState<string | null>(null);
  const [replan, setReplan] = useState<Replan | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [showNotifs, setShowNotifs] = useState(false);
  const [seen, setSeen] = useState<Record<string, string[]>>({});

  // Personel değişince akış başa döner
  const [prevMe, setPrevMe] = useState(me?.id);
  if (prevMe !== me?.id) {
    setPrevMe(me?.id);
    setView("tasks");
    setTaskId(null);
    setReplan(null);
    setShowNotifs(false);
  }

  useEffect(() => {
    if (!replan) return;
    const id = setTimeout(() => setTimedOut(true), 30000);
    return () => clearTimeout(id);
  }, [replan]);

  useStaffToasts(snap, me?.id);

  if (!me) return <p className="p-6 text-center text-sm text-subtle">Personel bulunamadı.</p>;

  const notifs = (snap.notifications ?? []).filter((n) => n.userId === me.id).sort((a, b) => b.ts - a.ts);
  const seenMine = seen[me.id] ?? [];
  const unread = notifs.filter((n) => !seenMine.includes(notifKey(n))).length;
  const task = taskId ? snap.tasks.find((t) => t.id === taskId) : undefined;
  const taskOpen = task && (task.status === "assigned" || task.status === "in_progress");
  const effective: StaffView = view === "task" && !taskOpen ? "tasks" : view;

  const open = (id: string) => {
    setTaskId(id);
    setView("task");
  };

  async function onAction(a: TaskAction) {
    if (!task || !me) return;
    const code = roomCode(snap, task.roomId);
    const before: Replan = {
      roomId: task.roomId,
      kind: a === "blocked" ? "blocked" : "occupied",
      taskIds: myOpenTasks(snap, me.id).map((t) => t.id),
      logIds: (snap.agentLogs ?? []).map((l) => l.id),
    };
    const r = await post(`/api/tasks/${encodeURIComponent(task.id)}`, { action: a, staffId: me.id });
    if (!r.ok) {
      toast.error(`${code}: ${r.error}`);
      return;
    }
    if (a === "start") toast.success(`${code}: temizlik başladı`);
    if (a === "done") {
      toast.success(`${code} temiz. Teşekkürler!`);
      setView("tasks");
    }
    if (a === "occupied" || a === "blocked") {
      setReplan(before);
      setTimedOut(false);
      setView("replanned");
    }
  }

  const activeTab = effective === "floor" ? "floor" : "tasks";
  const select = (k: "tasks" | "floor") => setView(k === "floor" ? "floor" : "tasks");

  let body: ReactNode;
  if (effective === "task" && task) {
    body = <StaffTaskView snap={snap} task={task} onBack={() => setView("tasks")} onAction={onAction} />;
  } else {
    body = (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <div className="mx-auto flex w-full max-w-[1200px] flex-[1_0_auto] flex-col gap-2.5 px-4 pb-2.5 pt-[18px] @2xl:gap-4 @2xl:px-8 @2xl:pb-10 @2xl:pt-8">
          {effective === "floor" ? (
            <StaffFloorView snap={snap} me={me} />
          ) : effective === "replanned" && replan ? (
            <StaffReplannedView snap={snap} me={me} replan={replan} timedOut={timedOut} onOpen={open} />
          ) : (
            <StaffTasksView
              snap={snap}
              me={me}
              notifs={notifs}
              unread={unread}
              showNotifs={showNotifs}
              onBell={() => {
                setShowNotifs((v) => !v);
                setSeen((s) => ({ ...s, [me.id]: notifs.map(notifKey) }));
              }}
              onOpen={open}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="@container h-full min-h-0">
      <div className="flex h-full min-h-0 flex-col">
        {/* Üst çubuk: dar düzende yalnızca seçici (varsa); geniş düzende logo + menü + seçici */}
        <header className={cn("shrink-0 border-b border-line bg-white pt-[env(safe-area-inset-top)]", !picker && "hidden @2xl:block")}>
          <div className="mx-auto flex w-full max-w-[1200px] items-center gap-2 p-1.5 @2xl:h-16 @2xl:gap-5 @2xl:px-8 @2xl:py-0">
            <div className="hidden shrink-0 items-center gap-2 @2xl:flex">
              <Logo size={22} />
              <span className="font-display text-lg font-bold">TEMİS</span>
              <span className="hidden text-sm text-subtle @4xl:inline">Personel</span>
            </div>
            <nav aria-label="Ana menü" className="hidden gap-1 @2xl:flex">
              {TABS.map(({ key, label, icon }) => (
                <button
                  key={key}
                  type="button"
                  aria-current={activeTab === key ? "page" : undefined}
                  onClick={() => select(key)}
                  className={cn(
                    "flex h-10 items-center gap-2 rounded-lg px-3 text-sm [&_svg]:size-[18px]",
                    activeTab === key ? "bg-ground font-semibold text-ink" : "font-medium text-subtle hover:bg-surface-subtle",
                  )}
                >
                  <span aria-hidden="true">{icon}</span>
                  {label}
                </button>
              ))}
            </nav>
            {picker && <div className="min-w-0 flex-1 @2xl:ml-auto @2xl:flex-none">{picker}</div>}
          </div>
        </header>

        {body}

        {effective !== "task" && (
          <div className="shrink-0 bg-white @2xl:hidden">
            <TabBar items={TABS} active={activeTab} onSelect={select} />
          </div>
        )}
      </div>
    </div>
  );
}
