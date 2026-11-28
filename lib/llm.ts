// Claude API istemcisi ve ortak ayarlar. Yalnızca sunucuda import edilir.
import Anthropic from "@anthropic-ai/sdk";

export const MODEL = process.env.LLM_MODEL ?? "claude-opus-5-5";
export const LLM_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS ?? 25_000);
export const AGENT_EFFORT = (process.env.AGENT_EFFORT ?? "medium") as "low" | "medium" | "high";

/** Her çağrıya eklenir: refusal durumunda sunucu tarafında yedek modelle tekrar dener. */
export const fallbackParams = (): { betas: ["server-side-fallback-2026-07-01"]; fallbacks: "default" } => ({
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
});

const g = globalThis as unknown as { __anthropic?: Anthropic };
export const llm = (): Anthropic =>
  (g.__anthropic ??= new Anthropic({ timeout: LLM_TIMEOUT_MS, maxRetries: 1 }));

export const llmConfigured = (): boolean => Boolean(process.env.ANTHROPIC_API_KEY);

/** Hataları kısa, günlükte okunur Türkçe bir metne çevirir. */
export function describeLlmError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "API anahtarı geçersiz (401)";
  if (e instanceof Anthropic.RateLimitError) return "Hız sınırı aşıldı (429)";
  if (e instanceof Anthropic.APIUserAbortError) return "Zaman aşımı";
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "Bağlantı zaman aşımı";
  if (e instanceof Anthropic.APIConnectionError) return "Bağlantı hatası";
  if (e instanceof Anthropic.APIError) return `API hatası (${e.status ?? "?"}): ${String(e.message).slice(0, 160)}`;
  if (e instanceof Error) {
    if (e.name === "AbortError") return "Zaman aşımı";
    return e.message.slice(0, 200);
  }
  return String(e).slice(0, 200);
}
