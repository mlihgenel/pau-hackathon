// Bellek içi tek durum (globalThis singleton: HMR ve farklı route modülleri aynı nesneyi görür).
// Bu dosya emit() ÇAĞIRMAZ; olaylar route'larda yayılır.
import type { AppState, Notification, RoomFlag } from "./types";
import { createInitialState } from "./seed";

const g = globalThis as unknown as { __kapikolu?: AppState; __kapikoluGen?: number };

export function getState(): AppState {
  if (!g.__kapikolu) {
    const s = createInitialState();
    s.agent.generation = g.__kapikoluGen ?? 0;
    g.__kapikolu = s;
  }
  return g.__kapikolu;
}

/** Durumu seed'den yeniden kurar. Nesil sayacı artar: çalışan ajan, nesil değiştiyse sonucunu yazmamalı. */
export function resetState(): AppState {
  const old = g.__kapikolu;
  if (old?.agent.timer) clearTimeout(old.agent.timer);
  const gen = Math.max(g.__kapikoluGen ?? 0, old?.agent.generation ?? 0) + 1;
  g.__kapikoluGen = gen;
  const s = createInitialState();
  s.agent.generation = gen;
  g.__kapikolu = s;
  return s;
}

/** Geçerli durum nesli (her resetState() ile +1). Ajan çalıştırması başında okunur, yazmadan önce karşılaştırılır. */
export function currentGeneration(): number {
  return g.__kapikolu?.agent.generation ?? g.__kapikoluGen ?? 0;
}

export function nextId(s: AppState, prefix: string): string {
  return `${prefix}-${++s.seq}`;
}

export function addNotification(
  s: AppState,
  userId: string,
  text: string,
  extra?: { kind?: Notification["kind"]; payload?: unknown },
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
