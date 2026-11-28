// Olay → ajan köprüsü. Debounce (art arda gelen olaylar tek çalıştırmada birleşir) + tek uçuş (aynı anda tek ajan).
import type { AgentEvent, AppState } from "./types";
import { getState, persistSoon } from "./store";
import { runCoordinator } from "./agent";

export const DEBOUNCE_MS = 1200;

// Çalışan ajanın sözü, DURUM NESNESİNE bağlı tutulur (WeakMap; HMR'a dayanıklı olsun diye globalThis'te).
// Böylece sıfırlamadan önce başlamış bayat bir çalıştırmanın finally'si yeni durumun kaydını silemez.
const g = globalThis as unknown as { __kapikoluRuns?: WeakMap<AppState, Promise<void>> };
const runs = (g.__kapikoluRuns ??= new WeakMap<AppState, Promise<void>>());

export function emit(e: AgentEvent): void {
  const s = getState();
  s.agent.pending.push(e);
  persistSoon(); // olayı doğuran mutasyon (route'ta) diske yazılsın
  if (s.agent.timer) clearTimeout(s.agent.timer);
  s.agent.timer = setTimeout(() => {
    if (getState() !== s) return; // durum sıfırlandı; eski zamanlayıcı yeni durumu tetiklemez
    s.agent.timer = null;
    void flush();
  }, DEBOUNCE_MS);
}

function flush(): Promise<void> {
  const s = getState();
  if (s.agent.running) return runs.get(s) ?? Promise.resolve(); // bitince tekrar flush edilir
  const events = s.agent.pending.splice(0);
  if (!events.length) return Promise.resolve();
  s.agent.running = true;
  // eslint-disable-next-line prefer-const -- promise finally içinde kendisine referans veriyor
  let run!: Promise<void>; run = (async () => {
    try {
      await runCoordinator(events);
    } catch (e) {
      console.error("[agent]", e);
    } finally {
      s.agent.running = false;
      s.agent.lastRunAt = s.simNow;
      if (runs.get(s) === run) runs.delete(s);
      persistSoon(); // ajanın atamaları/günlüğü
      // Yalnızca hâlâ güncel olan durum için devam et (resetState sırasında durum nesnesi değişmiş olabilir).
      const cur = getState();
      if (cur === s ? s.agent.pending.length > 0 : cur.agent.pending.length > 0 && !cur.agent.running && !cur.agent.timer)
        void flush();
    }
  })();
  runs.set(s, run);
  return run;
}

/** Bekleyen olayları hemen işler ve güncel durumun ajanının bitmesini bekler (betikler ve testler için). */
export async function flushNow(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    const s = getState();
    if (s.agent.timer) {
      clearTimeout(s.agent.timer);
      s.agent.timer = null;
    }
    const inflight = runs.get(s);
    if (inflight) await inflight;
    if (getState() !== s) continue; // beklerken sıfırlandı; yeni durumla tekrar dene
    if (!s.agent.pending.length) return;
    await flush();
  }
}
