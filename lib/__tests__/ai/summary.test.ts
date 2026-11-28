// Canlı: yönetici günlük özeti (generateSummary). Sayılar koddan gelir; LLM yalnızca metne döker.
import { beforeAll, describe, expect, it } from "vitest";
import { advanceTo } from "../../clock";
import { runCoordinator } from "../../agent";
import { transition } from "../../tasks";
import { computeMetrics } from "../../snapshot";
import { generateSummary, templateSummary, verifyNumbers, type SummaryResponse } from "../../summary";
import { freshState, HAS_KEY, LOCATION_WORDS, openTasks, S, T, withInvalidKey } from "./helpers";

const EMOJI = /\p{Extended_Pictographic}/u;
const TR_CHARS = /[çğıöşüÇĞİÖŞÜ]/;

/** Kısa bir simüle gün: greedy (API yok, deterministik) 09:00 → 10:50 → bir "odada" → 11:30. */
async function simulateDay() {
  freshState(false);
  for (const hhmm of ["09:00", "10:50"]) {
    const r = advanceTo(S(), T(hhmm));
    if (!r.ok) throw new Error(r.error);
    await runCoordinator(r.events);
  }
  const k = openTasks().find((x) => x.status === "assigned");
  if (k) {
    const tr = transition(S(), k.id, "occupied", k.staffId!, S().simNow);
    if (tr.ok && tr.event) await runCoordinator([tr.event]);
  }
  const r = advanceTo(S(), T("11:30"));
  if (!r.ok) throw new Error(r.error);
  await runCoordinator(r.events);
}

const allText = (r: SummaryResponse) => [r.summary.baslik, r.summary.ozet, ...r.summary.oneriler].join(" ");

describe.skipIf(!HAS_KEY)("generateSummary (canlı, Haiku)", () => {
  let res: SummaryResponse;
  beforeAll(async () => {
    await simulateDay();
    S().settings.llmEnabled = true;
    res = await generateSummary(S());
    console.log(`  [summary] mod=${res.mode} verified=${res.verified} err=${res.error ?? "-"}`);
    console.log(`  metrikler: ${JSON.stringify(res.metrics)}`);
    console.log(`  ${res.summary.baslik}\n  ${res.summary.ozet}\n  Öneriler: ${res.summary.oneriler.join(" / ")}`);
  });

  it("simüle günde gerçek bir ilerleme var (testin anlamlı olması için)", () => {
    const m = computeMetrics(S());
    expect(m.cleanedToday).toBeGreaterThanOrEqual(1);
    expect(m.occupiedToday).toBeGreaterThanOrEqual(1);
    expect(res.metrics).toEqual(m);
  });

  it("LLM modunda boş olmayan, Türkçe, tek paragraf özet üretir", () => {
    expect(res.mode).toBe("llm");
    expect(res.error ?? null).toBeNull();
    expect(res.summary.baslik.trim().length).toBeGreaterThan(0);
    expect(res.summary.baslik.split(/\s+/).length).toBeLessThanOrEqual(12);
    expect(res.summary.ozet.trim().length).toBeGreaterThan(40);
    expect(res.summary.ozet).not.toMatch(/\n/);
    expect(TR_CHARS.test(res.summary.ozet), "Türkçe karakter beklenir (ASCII'ye düşmüş metin olmamalı)").toBe(true);
    expect(res.summary.oneriler.length).toBeGreaterThanOrEqual(1);
    expect(res.summary.oneriler.length).toBeLessThanOrEqual(3);
    for (const o of res.summary.oneriler) expect(o).not.toMatch(/^Öneri:/i);
  });

  it("sayılar metriklerle tutarlı: metindeki her sayı veriden gelir ve temizlenen sayısı ya da kapsama yüzdesi geçer", () => {
    expect(res.verified, "verifyNumbers: metinde veride olmayan sayı var").toBe(true);
    const nums = (allText(res).match(/\d+/g) ?? []).map(Number);
    const m = res.metrics;
    expect(nums.includes(m.cleanedToday) || nums.includes(m.coveragePct),
      `özette temizlenen (${m.cleanedToday}) ya da kapsama (%${m.coveragePct}) geçmeli: ${allText(res)}`).toBe(true);
  });

  it("gizlilik ve üslup: hoca adı, konum ifadesi ve emoji yok", () => {
    const text = allText(res);
    expect(EMOJI.test(text)).toBe(false);
    expect(LOCATION_WORDS.test(text), `konum ifadesi: ${text}`).toBe(false);
    for (const u of S().users.filter((x) => x.role === "academic")) {
      const surname = u.name.split(/\s+/).pop()!;
      expect(text.includes(u.name) || text.includes(surname), `hoca adı: ${u.name}`).toBe(false);
    }
  });

  it("verifyNumbers uydurma sayıyı yakalar (birim, API yok)", () => {
    expect(verifyNumbers(["Bugün 987 oda temizlendi."], { a: 1 })).toBe(false);
    expect(verifyNumbers(["Bugün 1 oda temizlendi."], { a: 1 })).toBe(true);
  });

  it("llmEnabled=false → şablon özet (API yok)", async () => {
    S().settings.llmEnabled = false;
    const r = await generateSummary(S());
    S().settings.llmEnabled = true;
    expect(r.mode).toBe("template");
    expect(r.verified).toBe(true);
    expect(r.summary).toEqual(templateSummary(S(), r.metrics));
    expect(r.summary.ozet).toContain(String(r.metrics.cleanedToday));
  });

  it("geçersiz anahtar → şablona düşer ve 401 hatası açıklanır", async () => {
    const restore = withInvalidKey();
    let r: SummaryResponse;
    try {
      r = await generateSummary(S());
    } finally {
      restore();
    }
    expect(r!.mode).toBe("template");
    expect(r!.error).toMatch(/401/);
    expect(r!.summary.ozet.length).toBeGreaterThan(0);
  });
});
