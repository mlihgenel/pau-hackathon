// Olay → ajan köprüsü. Debounce (art arda gelen olaylar tek çalıştırmada birleşir) + tek uçuş (aynı anda tek ajan).
import type { AgentEvent } from "./types";
import { getState } from "./store";
import { runCoordinator } from "./agent";

export const DEBOUNCE_MS = 1200;

// Çalışan ajanın sözü (flushNow bekleyebilsin diye). globalThis: HMR'a dayanıklı.
const g = globalThis as unknown as { __kapikoluRun?: Promise<void> | null };

export function emit(e: AgentEvent): void {
  const s = getState();
  s.agent.pending.push(e);
  if (s.agent.timer) clearTimeout(s.agent.timer);
  s.agent.timer = setTimeout(() => {
    getState().agent.timer = null;
    void flush();
  }, DEBOUNCE_MS);
}

function flush(): Promise<void> {
  const s = getState();
  if (s.agent.running) return g.__kapikoluRun ?? Promise.resolve(); // bitince tekrar flush edilir
  const events = s.agent.pending.splice(0);
  if (!events.length) return Promise.resolve();
  s.agent.running = true;
  const run = (async () => {
    try {
      await runCoordinator(events);
    } catch (e) {
      console.error("[agent]", e);
    } finally {
      s.agent.running = false;
      s.agent.lastRunAt = s.simNow;
      g.__kapikoluRun = null;
      const cur = getState(); // resetState() sırasında durum nesnesi değişmiş olabilir
      if (cur.agent.pending.length) void flush();
    }
  })();
  g.__kapikoluRun = run;
  return run;
}

/** Bekleyen olayları hemen işler ve ajanın bitmesini bekler (betikler ve testler için). */
export async function flushNow(): Promise<void> {
  const s = getState();
  if (s.agent.timer) {
    clearTimeout(s.agent.timer);
    s.agent.timer = null;
  }
  for (let i = 0; i < 10; i++) {
    if (g.__kapikoluRun) await g.__kapikoluRun;
    if (!getState().agent.pending.length) return;
    await flush();
  }
}
