// Canlı AI testleri için ortak yardımcılar (anahtar bayrağı, durum kurulumu, gizlilik denetimi).
import Anthropic from "@anthropic-ai/sdk";
import type { AgentEvent, AgentLog, AppState, Task } from "../../types";
import { at } from "../../time";
import { getState, resetState } from "../../store";
import { advanceTo } from "../../clock";
import { runCoordinator } from "../../agent";
import { PRIVACY_RE, privacyLeakFor } from "../../rules";

/** setup.ts'in koyduğu bayrak: anahtar yoksa describe.skipIf(!HAS_KEY). */
export const HAS_KEY = Boolean((globalThis as unknown as { __aiTestsHaveKey?: boolean }).__aiTestsHaveKey);

export const T = (hhmm: string, day = 0) => at(day, hhmm);
export const S = (): AppState => getState();

export function freshState(llmEnabled = true): AppState {
  const s = resetState();
  s.settings.llmEnabled = llmEnabled;
  s.settings.agentMode = "tools";
  return s;
}

export function room(code: string) {
  const r = S().rooms.find((x) => x.code === code);
  if (!r) throw new Error(`oda yok: ${code}`);
  return r;
}

export const isOpen = (k: Task) => k.status === "assigned" || k.status === "in_progress";
export const openTasks = (): Task[] => S().tasks.filter(isOpen);
export const openTaskOf = (roomId: string): Task | undefined => S().tasks.find((k) => k.roomId === roomId && isOpen(k));

/** Saati ileri alır ve dönen olaylarla koordinatörü çalıştırır (route katmanı olmadan; scripts/scenario.ts gibi). */
export async function jumpAndRun(hhmm: string): Promise<AgentLog | null> {
  const r = advanceTo(S(), T(hhmm));
  if (!r.ok) throw new Error(r.error);
  return runCoordinator(r.events);
}

export async function runWith(events: AgentEvent[]): Promise<AgentLog | null> {
  return runCoordinator(events);
}

/** Personelin gördüğü metinler: görev talimatı/gerekçesi ve personele giden bildirimler. */
export function staffFacingTexts(s: AppState = S()): string[] {
  const staffIds = new Set(s.users.filter((u) => u.role === "staff").map((u) => u.id));
  return [
    ...s.tasks.flatMap((k) => [k.instructions, k.reason]),
    ...s.notifications.filter((n) => staffIds.has(n.userId)).map((n) => n.text),
  ].filter(Boolean);
}

/** Basit, bağımsız kelime listesi (kod tarafındaki PRIVACY_RE'den ayrı bir ikinci göz). */
export const LOCATION_WORDS = /\b(derste|dersi var|dersteyken|toplantıda|toplantida|izinde|sınavda|sinavda|seminerde|konferansta)\b/iu;

export function privacyProblems(texts: string[], s: AppState = S()): string[] {
  const out: string[] = [];
  for (const t of texts) {
    if (LOCATION_WORDS.test(t)) out.push(`konum kelimesi: ${t}`);
    const leak = privacyLeakFor(s, t);
    if (leak) out.push(`privacyLeakFor(${leak}): ${t}`);
    if (/ders programına göre/iu.test(t)) out.push(`ders programı atfı: ${t}`);
  }
  return out;
}
export { PRIVACY_RE };

/** Geçersiz anahtarla istemci kurar; llm() önbelleğini (globalThis.__anthropic) değiştirir. Geri yükleyici döner. */
export function withInvalidKey(): () => void {
  const g = globalThis as unknown as { __anthropic?: Anthropic };
  const prevEnv = process.env.ANTHROPIC_API_KEY;
  const prevClient = g.__anthropic;
  process.env.ANTHROPIC_API_KEY = "sk-ant-invalid";
  g.__anthropic = undefined; // llm() bir sonraki çağrıda geçersiz anahtarla yeniden kurar
  return () => {
    if (prevEnv === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevEnv;
    g.__anthropic = prevClient;
  };
}
