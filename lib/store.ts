// Bellek içi tek durum (globalThis singleton: HMR ve farklı route modülleri aynı nesneyi görür).
// Bu dosya emit() ÇAĞIRMAZ; olaylar route'larda yayılır.
import type { AppState, Notification, RoomFlag } from "./types";
import { createInitialState } from "./seed";

const g = globalThis as unknown as { __kapikolu?: AppState };

export function getState(): AppState {
  return (g.__kapikolu ??= createInitialState());
}

export function resetState(): AppState {
  const old = g.__kapikolu;
  if (old?.agent.timer) clearTimeout(old.agent.timer);
  g.__kapikolu = createInitialState();
  return g.__kapikolu;
}

export function nextId(s: AppState, prefix: string): string {
  return `${prefix}-${++s.seq}`;
}

export function addNotification(
  s: AppState,
  userId: string,
  text: string,
  extra?: { kind?: "suggest_slot"; payload?: unknown },
): Notification {
  const n: Notification = { id: nextId(s, "n"), userId, text, ts: s.simNow };
  if (extra?.kind) n.kind = extra.kind;
  if (extra?.payload !== undefined) n.payload = extra.payload;
  s.notifications.push(n);
  return n;
}

export function addFlag(
  s: AppState,
  f: { roomId: string; kind: RoomFlag["kind"]; until: number; reason: string; by: string },
): RoomFlag {
  const flag: RoomFlag = { id: nextId(s, "f"), roomId: f.roomId, kind: f.kind, until: f.until, reason: f.reason, by: f.by };
  s.flags.push(flag);
  return flag;
}
