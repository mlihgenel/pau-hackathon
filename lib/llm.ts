// Claude API istemcisi ve ortak ayarlar. Yalnızca sunucuda import edilir.
import Anthropic from "@anthropic-ai/sdk";

export const MODEL = process.env.LLM_MODEL ?? "claude-opus-5-5";

/** Pozitif sayı ortam değişkeni; boş, NaN ya da ≤0 ise varsayılan. */
function msEnv(name: string, def: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return def;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : def;
}

/** Ayrıştırma ve özet çağrılarının süre sınırı. */
export const LLM_TIMEOUT_MS = msEnv("LLM_TIMEOUT_MS", 25_000);
/** Koordinatör ajanının (tüm araç döngüsü dahil) süre sınırı. */
export const AGENT_TIMEOUT_MS = msEnv("AGENT_TIMEOUT_MS", 45_000);

const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];
const rawEffort = (process.env.AGENT_EFFORT ?? "").trim().toLowerCase();
export const AGENT_EFFORT: Effort = (EFFORTS as readonly string[]).includes(rawEffort) ? (rawEffort as Effort) : "medium";

/** API anahtarı: ANTHROPIC_API_KEY ya da (.env'deki) CLAUDE_API_KEY. */
export const apiKey = (): string | undefined =>
  process.env.ANTHROPIC_API_KEY?.trim() || process.env.CLAUDE_API_KEY?.trim() || undefined;

type FallbackParams = { betas: ["server-side-fallback-2026-07-01"]; fallbacks: "default" } | Record<string, never>;
/** Her çağrıya eklenir: refusal durumunda sunucu tarafında yedek modelle tekrar dener.
 *  Haiku modellerinde sunucu taraflı fallback yok, bu yüzden orada boş döner. */
export const fallbackParams = (): FallbackParams =>
  /haiku/i.test(MODEL) ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" };

const g = globalThis as unknown as { __anthropic?: Anthropic };
// İstemci zaman aşımı en uzun çağrıyı kapsar; her çağrının kendi süre sınırı AbortSignal ile uygulanır.
export const llm = (): Anthropic =>
  (g.__anthropic ??= new Anthropic({ apiKey: apiKey(), timeout: Math.max(LLM_TIMEOUT_MS, AGENT_TIMEOUT_MS), maxRetries: 1 }));

export const llmConfigured = (): boolean => Boolean(apiKey());

/** SDK'nın yapılandırılmış çıktıyı çözemediği durum (kesik / şema dışı yanıt): bir "anlayamadım" durumudur, servis hatası değil. */
export function isParseFailure(e: unknown): boolean {
  return e instanceof Anthropic.AnthropicError && !(e instanceof Anthropic.APIError) && /^Failed to parse/i.test(e.message);
}

/** Servisin kullanılamadığını gösteren hatalar (anahtar, yetki, ağ, zaman aşımı, hız sınırı, 5xx). */
export function isUnavailableError(e: unknown): boolean {
  return (
    e instanceof Anthropic.AuthenticationError ||
    e instanceof Anthropic.PermissionDeniedError ||
    e instanceof Anthropic.APIConnectionError || // APIConnectionTimeoutError dahil
    e instanceof Anthropic.APIUserAbortError ||
    e instanceof Anthropic.RateLimitError ||
    e instanceof Anthropic.RequestTimeoutError ||
    e instanceof Anthropic.InternalServerError ||
    (e instanceof Error && e.name === "AbortError")
  );
}

/** Hataları kısa, günlükte okunur Türkçe bir metne çevirir. */
export function describeLlmError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "API anahtarı geçersiz (401)";
  if (e instanceof Anthropic.RateLimitError) return "Hız sınırı aşıldı (429)";
  if (e instanceof Anthropic.APIUserAbortError) return "Zaman aşımı";
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "Bağlantı zaman aşımı";
  if (e instanceof Anthropic.APIConnectionError) return "Bağlantı hatası";
  if (e instanceof Anthropic.APIError) return `API hatası (${e.status ?? "?"}): ${String(e.message).slice(0, 160)}`;
  if (isParseFailure(e)) return "Yapılandırılmış çıktı çözülemedi";
  if (e instanceof Error) {
    if (e.name === "AbortError") return "Zaman aşımı";
    return e.message.slice(0, 200);
  }
  return String(e).slice(0, 200);
}
