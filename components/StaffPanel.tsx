"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { LayoutGrid, ListChecks, Mic } from "lucide-react";
import { PhoneScreen } from "@/components/PhoneFrame";
import { TabBar, type TabItem } from "@/components/Primitives";
import { StaffFloorView } from "@/components/StaffFloorView";
import { StaffReplannedView, type Replan } from "@/components/StaffReplannedView";
import { StaffTaskView, type TaskAction } from "@/components/StaffTaskView";
import { StaffTasksView, myOpenTasks, notifLine } from "@/components/StaffTasksView";
import { post, roomCode, usersByRole } from "@/lib/client";
import { fmtHHMM } from "@/lib/time";
import type { Notification, Snapshot } from "@/lib/types";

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

const TABS: TabItem<"tasks" | "floor" | "voice">[] = [
  { key: "tasks", label: "Görevler", icon: <ListChecks /> },
  { key: "floor", label: "Kat", icon: <LayoutGrid /> },
  { key: "voice", label: "Sesli komut", icon: <Mic />, disabled: true },
];

export function StaffPanel({ snap, staffId }: { snap: Snapshot; staffId?: string }) {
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

  const tabBar = (
    <TabBar
      items={TABS}
      active={effective === "floor" ? "floor" : "tasks"}
      onSelect={(k) => setView(k === "floor" ? "floor" : "tasks")}
    />
  );

  if (effective === "task" && task) {
    return <StaffTaskView snap={snap} task={task} onBack={() => setView("tasks")} onAction={onAction} />;
  }

  return (
    <PhoneScreen footer={tabBar} className="gap-2.5 pb-2.5">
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
    </PhoneScreen>
  );
}
