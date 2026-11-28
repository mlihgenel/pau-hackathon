// Canlı Claude API testlerinin ortam kurulumu. lib/llm.ts MODEL'i import anında okuduğu için
// bu dosya test dosyaları lib kodunu import etmeden ÖNCE çalışır (vitest setupFiles).
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(process.cwd(), ".env");
if (existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath);
  } catch {
    // .env okunamadı: anahtar yoksa testler aşağıdaki bayrakla atlanır.
  }
}

process.env.LLM_MODEL ??= "claude-haiku-5-5";

const hasKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim() || process.env.CLAUDE_API_KEY?.trim());
(globalThis as unknown as { __aiTestsHaveKey?: boolean }).__aiTestsHaveKey = hasKey;
if (!hasKey) console.warn("[test:ai] ANTHROPIC_API_KEY / CLAUDE_API_KEY yok; canlı AI testleri atlanıyor.");

// API çağrı sayacı: fetch'i sarar, yalnızca api.anthropic.com isteklerini sayar (anahtar/başlık loglanmaz).
import { afterAll } from "vitest";
const g = globalThis as unknown as { __aiFetchWrapped?: boolean; __aiCalls?: number };
if (!g.__aiFetchWrapped && typeof globalThis.fetch === "function") {
  const orig = globalThis.fetch.bind(globalThis);
  g.__aiCalls = 0;
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("anthropic.com")) g.__aiCalls = (g.__aiCalls ?? 0) + 1;
    return orig(input, init);
  }) as typeof fetch;
  g.__aiFetchWrapped = true;
}
afterAll(() => {
  console.log(`[test:ai] bu dosyada API isteği: ${g.__aiCalls ?? 0} (model: ${process.env.LLM_MODEL})`);
  g.__aiCalls = 0;
});
