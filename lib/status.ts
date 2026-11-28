// Durum → görsel eşlemesi: TEK kaynak (design/SCREENS.md "Durum → görsel eşlemesi").
// Bileşenler renk sınıfı yazmaz; buradan alır.
import { isValidTime, shortName, untilTR, userName } from "@/lib/client";
import { dayIndex, fmtHHMM } from "@/lib/time";
import type { AgentLog, Availability, ManualStatus, RoomView, Snapshot, TaskType } from "@/lib/types";

export type Visual = "ok" | "dnd" | "skip" | "unknown" | "active" | "clean";

export interface VisualStyle {
  label: string;
  /** Nokta / çubuk / lejant karesi */
  dot: string;
  /** Renkli metin */
  fg: string;
  /** Açık zemin (rozet, kart) */
  bg: string;
  /** Oda kutusu: zemin + metin (+ çerçeve) */
  tile: string;
  /** Rozet: zemin + metin */
  pill: string;
  /** Dolu ana buton (yalnızca ok/dnd/skip/active) */
  solid: string;
  /** 3+ gün gecikmede eklenen 2 px koyu çerçeve rengi */
  ring: string;
}

export const VISUAL: Record<Visual, VisualStyle> = {
  ok: {
    label: "Temizlenebilir",
    dot: "bg-ok-dot",
    fg: "text-ok-fg",
    bg: "bg-ok-bg",
    tile: "bg-ok-bg text-ok-fg",
    pill: "bg-ok-bg text-ok-fg",
    solid: "bg-ok-fg text-white",
    ring: "border-ok-dot",
  },
  dnd: {
    label: "Rahatsız Etmeyin",
    dot: "bg-dnd-dot",
    fg: "text-dnd-fg",
    bg: "bg-dnd-bg",
    tile: "bg-dnd-bg text-dnd-fg",
    pill: "bg-dnd-bg text-dnd-fg",
    solid: "bg-dnd-fg text-white",
    ring: "border-dnd-dot",
  },
  skip: {
    label: "Bugün Gerek Yok",
    dot: "bg-skip-dot",
    fg: "text-skip-fg",
    bg: "bg-skip-bg",
    tile: "bg-skip-bg text-skip-fg",
    pill: "bg-skip-bg text-skip-fg",
    solid: "bg-skip-fg text-white",
    ring: "border-skip-dot",
  },
  unknown: {
    label: "Belirtilmedi",
    dot: "bg-unknown-dot",
    fg: "text-unknown-fg",
    bg: "bg-unknown-bg",
    tile: "bg-unknown-bg text-unknown-fg",
    pill: "bg-unknown-bg text-unknown-fg",
    solid: "bg-unknown-fg text-white",
    ring: "border-unknown-dot",
  },
  active: {
    label: "Atandı / temizleniyor",
    dot: "bg-active-dot",
    fg: "text-active-fg",
    bg: "bg-active-bg",
    tile: "bg-active-bg text-active-fg",
    pill: "bg-active-bg text-active-fg",
    solid: "bg-active-fg text-white",
    ring: "border-active-dot",
  },
  clean: {
    label: "Temiz",
    dot: "bg-white border-[1.5px] border-ok-fg",
    fg: "text-ok-fg",
    bg: "bg-white",
    tile: "bg-white text-ink border-[1.5px] border-ok-fg",
    pill: "bg-white text-ok-fg border border-ok-fg",
    solid: "bg-ok-fg text-white",
    ring: "border-ok-fg",
  },
};

// ---------------------------------------------------------------- Oda

const today = (snap: Snapshot) => dayIndex(snap.simNow);

export function isOverdue(room: RoomView): boolean {
  return room.type === "office" && (room.daysSinceClean ?? 0) >= 3;
}

function cleanedToday(room: RoomView, snap: Snapshot): boolean {
  return room.cleanState === "CLEAN" || (isValidTime(room.lastCleanedAt) && dayIndex(room.lastCleanedAt) === today(snap));
}

export function availabilityVisual(a: Availability | undefined): Visual {
  switch (a) {
    case "AVAILABLE":
      return "ok";
    case "NOT_NOW":
      return "dnd";
    case "SKIP":
      return "skip";
    default:
      return "unknown";
  }
}

/** Öncelik: aktif görev → bugün temiz → şimdi değil → atla → uygun → bilinmiyor */
export function roomVisual(room: RoomView, snap: Snapshot): Visual {
  const t = room.activeTask;
  if ((t && (t.status === "assigned" || t.status === "in_progress")) || room.cleanState === "ASSIGNED" || room.cleanState === "CLEANING")
    return "active";
  if (cleanedToday(room, snap)) return "clean";
  if (room.cleanState === "SKIPPED") return "skip";
  return availabilityVisual(room.availability?.status);
}

export type Audience = "admin" | "staff";

/**
 * Oda kutusundaki kısa etiket (1-2 satır). Personel görünümünde iç gerekçe (reason)
 * ve hoca bilgisi ASLA kullanılmaz; yalnızca durum, pencere ve personel adları.
 */
export function roomTileLabel(
  room: RoomView,
  snap: Snapshot,
  audience: Audience,
  selfStaffId?: string,
): { lines: string[]; badge: string | null; check: boolean } {
  const v = roomVisual(room, snap);
  const av = room.availability;
  const task = room.activeTask;
  const staffId = task?.staffId ?? null;
  const staff = room.staffName ? shortName(room.staffName) : staffId ? shortName(userName(snap, staffId)) : null;
  const until = isValidTime(av?.windowEnd) ? untilTR(fmtHHMM(av.windowEnd)) : null;
  const overdue = isOverdue(room) && v !== "clean" && v !== "active";
  const isClass = room.type === "classroom";

  switch (v) {
    case "active": {
      const self = selfStaffId && staffId === selfStaffId;
      const who = self ? "sen" : staff ?? "";
      if (task?.status === "in_progress" || room.cleanState === "CLEANING")
        return { lines: [self ? "Temizliyorsun" : `${who} temizliyor`], badge: staff ? staff[0] : null, check: false };
      return { lines: ["Atandı", who].filter(Boolean), badge: staff ? staff[0] : null, check: false };
    }
    case "clean": {
      const by = room.lastCleanedBy ? shortName(userName(snap, room.lastCleanedBy)) : null;
      if (!isValidTime(room.lastCleanedAt)) return { lines: ["Temiz"], badge: null, check: true };
      const ago = today(snap) - dayIndex(room.lastCleanedAt);
      if (ago > 0) return { lines: [ago === 1 ? "Temiz · dün" : `Temiz · ${ago} gün önce`], badge: null, check: true };
      return { lines: [`Temiz ${fmtHHMM(room.lastCleanedAt)}`, ...(by ? [by] : [])], badge: null, check: true };
    }
    case "dnd": {
      if (overdue) return { lines: [`${room.daysSinceClean} gündür yapılamadı`], badge: null, check: false };
      if (audience === "admin" && av?.reason) return { lines: [shorten(av.reason, 34)], badge: null, check: false };
      const pub = av?.publicLabel && av.publicLabel !== "Şu an uygun değil" ? av.publicLabel.replace(/:\s*/, " · ") : null;
      return { lines: pub ? [pub] : ["Şimdi değil"], badge: null, check: false };
    }
    case "skip":
      return { lines: ["Bugün gerek yok"], badge: null, check: false };
    case "ok": {
      if (overdue) return { lines: [`${room.daysSinceClean} gündür yapılamadı`, ...(until ? [until] : [])], badge: null, check: false };
      return { lines: [isClass ? "Boş" : "Uygun", ...(until ? [until] : [])], badge: null, check: false };
    }
    default: {
      if (overdue) return { lines: [`${room.daysSinceClean} gündür yapılamadı`], badge: null, check: false };
      const shared = snap.users.filter((u) => u.role === "academic" && u.roomIds.includes(room.id)).length > 1;
      const extra = shared ? "ortak oda" : "önce kapıyı çalın";
      return { lines: ["Bilinmiyor", extra], badge: null, check: false };
    }
  }
}

function shorten(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/** Lejant sırası */
export const LEGEND: { v: Visual; label: string }[] = [
  { v: "ok", label: "Uygun" },
  { v: "dnd", label: "Şimdi değil" },
  { v: "skip", label: "Atla" },
  { v: "unknown", label: "Bilinmiyor" },
  { v: "active", label: "Atandı / temizleniyor" },
  { v: "clean", label: "Temiz" },
];

// ---------------------------------------------------------------- Akademisyen

export const manualVisual = (s: ManualStatus | null | undefined): Visual =>
  s === "CLEAN_OK" ? "ok" : s === "DND" ? "dnd" : s === "SKIP" ? "skip" : "unknown";

export const MANUAL_LABEL: Record<ManualStatus, string> = {
  CLEAN_OK: "Temizlenebilir",
  DND: "Rahatsız Etmeyin",
  SKIP: "Bugün Gerek Yok",
};

// ---------------------------------------------------------------- Görev

export const TASK_TYPE_LABEL: Record<TaskType, string> = { light: "Hızlı", normal: "Normal", deep: "Derin" };
export const ROOM_TYPE_LABEL = { office: "Ofis", classroom: "Sınıf" } as const;

// ---------------------------------------------------------------- Ajan günlüğü

export const MODE_BADGE: Record<AgentLog["mode"], { label: string; cls: string }> = {
  llm: { label: "llm", cls: "bg-active-bg text-active-fg" },
  single: { label: "tek çağrı", cls: "bg-ai-tint text-ai-text border border-ai-border" },
  fallback: { label: "fallback", cls: "bg-skip-bg text-skip-fg" },
  none: { label: "karar yok", cls: "bg-ground text-subtle" },
};
