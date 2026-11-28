// Canlı: Claude istemcisi, anahtar algılama, Haiku uyumluluğu ve hata sınıflandırması.
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { describeLlmError, fallbackParams, isUnavailableError, llm, llmConfigured, MODEL } from "../../llm";
import { HAS_KEY } from "./helpers";

describe.skipIf(!HAS_KEY)("llm (canlı)", () => {
  it("anahtar algılanır ve model Haiku'dur", () => {
    expect(llmConfigured()).toBe(true);
    expect(MODEL).toMatch(/haiku/i);
    expect(MODEL).toBe(process.env.LLM_MODEL);
  });

  it("Haiku için sunucu taraflı fallback parametresi gönderilmez", () => {
    expect(fallbackParams()).toEqual({});
  });

  it("llm() ile en küçük çağrı başarılı olur (uygulamanın kullandığı parametrelerle)", async () => {
    const res = await llm().beta.messages.create({
      model: MODEL,
      max_tokens: 64,
      ...fallbackParams(),
      output_config: { effort: "low" },
      messages: [{ role: "user", content: "Sadece 'tamam' yaz." }],
    });
    expect(res.type).toBe("message");
    expect(res.model).toMatch(/haiku/i);
    const text = res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("");
    expect(res.stop_reason === "end_turn" || res.stop_reason === "max_tokens").toBe(true);
    expect(text.length).toBeGreaterThan(0);
  });

  it("geçersiz anahtar: hata 'kullanılamıyor' sayılır ve 401 metniyle anlatılır", async () => {
    const bad = new Anthropic({ apiKey: "sk-ant-invalid", maxRetries: 0, timeout: 20_000 });
    let err: unknown = null;
    try {
      await bad.messages.create({ model: MODEL, max_tokens: 8, messages: [{ role: "user", content: "x" }] });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Anthropic.AuthenticationError);
    expect(isUnavailableError(err)).toBe(true);
    expect(describeLlmError(err)).toBe("API anahtarı geçersiz (401)");
  });
});
