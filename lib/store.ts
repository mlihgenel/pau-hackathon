// Bellek içi tek durum (globalThis singleton: HMR ve farklı route modülleri aynı nesneyi görür).
// Bu dosya emit() ÇAĞIRMAZ; olaylar route'larda yayılır.
// Kalıcılık: durum SQLite'a (lib/db) yazılır; ilk getState() kayıtlı durumu yükler. Vitest altında ve
// KAPIKOLU_DB=off iken kapalıdır (testler configurePersistence ile açıkça açabilir).
import type { AppState, Notification, RoomFlag } from "./types";
import { createInitialState } from "./seed";
import { loadState, openDb, saveState, type Db } from "./db";

interface PersistState {
  db: Db | null; dbPath: string | null; timer: ReturnType<typeof setTimeout> | null;
  override: { enabled?: boolean; path?: string } | null; exitHook: boolean;
}
const g = globalThis as unknown as { __kapikolu?: AppState; __kapikoluGen?: number; __kapikoluDb?: PersistState };
const P = (g.__kapikoluDb ??= { db: null, dbPath: null, timer: null, override: null, exitHook: false });

export const PERSIST_DEBOUNCE_MS = 300;

/** Kalıcılık açık mı? Önce configurePersistence, sonra ortam: VITEST ya da KAPIKOLU_DB=off → kapalı. */
export function persistenceEnabled(): boolean {
  if (P.override?.enabled !== undefined) return P.override.enabled;
  return !process.env.VITEST && process.env.KAPIKOLU_DB !== "off";
}

/** Testler/betikler için: kalıcılığı aç/kapat ve DB yolunu belirle. Açık bağlantı kapatılır; null = varsayılana dön. */
export function configurePersistence(opts: { enabled?: boolean; path?: string } | null): void {
  if (P.timer) clearTimeout(P.timer);
  P.timer = null;
  closeDb();
  P.override = opts;
}

/** Tekil DB bağlantısı (globalThis'te; HMR'da yeniden açılmaz). Kalıcılık kapalıysa null. */
export function getDb(): Db | null {
  if (!persistenceEnabled()) return null;
  const path = P.override?.path ?? process.env.DB_PATH ?? undefined;
  if (P.db && P.dbPath === (path ?? null)) return P.db;
  closeDb();
  P.db = openDb(path);
  P.dbPath = path ?? null;
  return P.db;
}

export function closeDb(): void {
  try {
    P.db?.close();
  } catch {
    /* zaten kapalı */
  }
  P.db = null;
  P.dbPath = null;
}

/** Güncel durumu hemen yazar. Hata yutulur (uygulama bellek içi çalışmaya devam eder). */
export function persistNow(): boolean {
  if (P.timer) clearTimeout(P.timer);
  P.timer = null;
  if (!g.__kapikolu) return false;
  try {
    const db = getDb();
    if (!db) return false;
    saveState(db, g.__kapikolu);
    return true;
  } catch (e) {
    console.error("[db] kaydedilemedi:", e);
    return false;
  }
}

/** Debounce'lu kayıt (art arda mutasyonlar tek yazmada birleşir). Kalıcılık kapalıysa hiçbir şey yapmaz. */
export function persistSoon(): void {
  if (!persistenceEnabled()) return;
  if (P.timer) clearTimeout(P.timer);
  P.timer = setTimeout(() => {
    P.timer = null;
    persistNow();
  }, PERSIST_DEBOUNCE_MS);
  P.timer.unref?.(); // betikler beklemeden çıkabilsin; bekleyen kayıt beforeExit'te yazılır
  if (!P.exitHook) {
    P.exitHook = true;
    process.once("beforeExit", () => {
      if (P.timer) persistNow();
    });
  }
}

/** Kayıtlı durumu yükler; yoksa (ya da okunamazsa) seed'den kurup kaydeder. */
function loadOrCreate(): { s: AppState; fresh: boolean } {
  if (persistenceEnabled()) {
    try {
      const db = getDb();
      const loaded = db ? loadState(db) : null;
      if (loaded) return { s: loaded, fresh: false };
    } catch (e) {
      console.error("[db] kayıtlı durum okunamadı, seed kullanılıyor:", e);
    }
  }
  return { s: createInitialState(), fresh: true };
}

export function getState(): AppState {
  if (!g.__kapikolu) {
    const { s, fresh } = loadOrCreate();
    s.agent.generation = g.__kapikoluGen ?? 0;
    g.__kapikolu = s;
    if (fresh) persistNow(); // ilk açılış: seed durumu da kaydedilsin (kapalıysa no-op)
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
  persistNow();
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
