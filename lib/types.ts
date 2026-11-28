export type SimTime = number; // dakika; 0 = demo günü (2026-12-02) 00:00. Geçmiş için negatif.

export type RoomType = "office" | "classroom";
export interface Room {
  id: string; code: string; type: RoomType; floor: 1 | 2; x: number; y: number;
  lastCleanedAt: SimTime | null; lastCleanedBy: string | null;
}

export type Role = "academic" | "staff" | "admin";
export interface User {
  id: string; name: string; role: Role; roomIds: string[]; floor?: 1 | 2;
  /** Hoca derste/yokken ofise girilmesine izin verdi mi? (opt-in). false/undefined → ders saatinde UNKNOWN */
  entryWhenAway?: boolean;
}

export type ManualStatus = "DND" | "CLEAN_OK" | "SKIP";
export interface StatusOverride {
  id: string; userId: string; status: ManualStatus;
  from: SimTime; until: SimTime; source: "button" | "nl" | "qr"; createdAt: SimTime;
}
export interface StaffNote {           // hocadan personele not → görev talimatı
  id: string; userId: string; roomId: string; text: string;
  from: SimTime; until: SimTime; taskType: TaskType | null; urgent: boolean;
}
export interface Rule { userId: string; weekday: number; start: string; end: string; status: "DND" } // weekday 1=Pzt..7=Paz
export interface Lecture { id: string; course: string; userId: string; roomId: string; weekday: number; start: string; end: string }

export interface RoomFlag {            // odaya bağlı geçici engel
  id: string; roomId: string; kind: "occupied" | "blocked" | "deferred";
  until: SimTime; reason: string; by: string;
}

export type Availability = "AVAILABLE" | "NOT_NOW" | "SKIP" | "UNKNOWN";
export interface RoomAvailability {
  roomId: string; status: Availability;
  windowEnd: SimTime | null;           // AVAILABLE ise pencerenin bitişi
  reason: string;                      // iç gerekçe: "Derste (MAT101)". SADECE yönetici/ajan görür
  publicLabel: string;                 // personel: "11:30'a kadar uygun" / "Şu an uygun değil"
  notes: string[]; urgent: boolean; taskTypeHint: TaskType | null;
}

export type TaskType = "light" | "normal" | "deep";   // 10 / 20 / 35 dk
export type TaskStatus = "planned" | "assigned" | "in_progress" | "done" | "occupied" | "blocked" | "cancelled";
export interface Task {
  id: string; roomId: string; staffId: string | null; status: TaskStatus;
  priority: number; taskType: TaskType; instructions: string; reason: string;
  windowEnd: SimTime | null; scheduledFor: SimTime | null;
  createdBy: "agent" | "fallback" | "single" | "manual" | "system";
  createdAt: SimTime; assignedAt: SimTime | null; startedAt: SimTime | null; doneAt: SimTime | null; simulated?: boolean;
}

export type CleanState = "CLEAN" | "DIRTY" | "ASSIGNED" | "CLEANING" | "SKIPPED";

export interface AgentEvent {
  type: "status_changed" | "task_started" | "task_done" | "task_occupied" | "task_blocked"
      | "clock" | "morning_plan" | "tick" | "manual" | "reset" | "feedback";
  at: SimTime; text: string;           // Türkçe, günlükte "tetikleyici" olarak görünür
}
export interface AgentAction { tool: string; input: unknown; ok: boolean; result: string }
export interface AgentLog {
  id: string; ts: SimTime; trigger: string; mode: "llm" | "single" | "fallback" | "none"; // none = karar gerekmedi
  actions: AgentAction[]; rejected: AgentAction[]; systemActions: string[];
  summary: string; durationMs: number; error: string | null;
}
export interface Notification { id: string; userId: string; text: string; ts: SimTime; kind?: "suggest_slot" | "room_cleaned" | "feedback" | "info"; payload?: unknown }

export interface Feedback {           // hocanın temizlik sonrası 👍/👎 geri bildirimi → "Bitti" doğrulaması
  id: string; userId: string; roomId: string; taskId: string | null; positive: boolean; comment: string | null; ts: SimTime;
}

export interface Settings { llmEnabled: boolean; agentMode: "tools" | "single"; autoCompleteOnJump: boolean }

export interface AppState {
  simNow: SimTime; seq: number;
  rooms: Room[]; users: User[]; rules: Rule[]; lectures: Lecture[];
  overrides: StatusOverride[]; notes: StaffNote[]; flags: RoomFlag[];
  tasks: Task[]; agentLogs: AgentLog[]; notifications: Notification[]; feedback: Feedback[];
  settings: Settings;
  agent: { running: boolean; pending: AgentEvent[]; timer: ReturnType<typeof setTimeout> | null; lastRunAt: SimTime | null; generation: number };
}

export interface RoomView extends Room { availability: RoomAvailability; cleanState: CleanState; activeTask: Task | null; staffName: string | null; daysSinceClean: number | null }
export interface Metrics { coveragePct: number; cleanedToday: number; needToday: number; occupiedToday: number; overdueOffices: number; agentRuns: number; llmRuns: number; fallbackRuns: number; rejectedTotal: number; feedbackPositive: number; feedbackNegative: number }
export interface Snapshot {
  simNow: SimTime; rooms: RoomView[]; users: User[]; tasks: Task[]; lectures: Lecture[];
  notes: StaffNote[]; overrides: StatusOverride[]; rules: Rule[]; feedback: Feedback[];
  classroomWindows: { roomId: string; code: string; windows: { start: SimTime; end: SimTime }[] }[]; // bugün en az 15 dk boş pencereler
  agentLogs: AgentLog[];               // son 30, yeniden eskiye
  notifications: Notification[]; settings: Settings; agentRunning: boolean; metrics: Metrics;
  team: { staffId: string; name: string; roomCode: string | null; status: "idle" | "assigned" | "in_progress" }[];
}
