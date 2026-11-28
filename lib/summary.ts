// (C) Yönetici günlük özeti. Sayıları kod hesaplar; LLM yalnızca metne döker. Metindeki her sayı doğrulanır.
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { AppState, Metrics } from "./types";
import { dayIndex, dayToDate, fmtDateTR, fmtHHMM } from "./time";
import { computeMetrics, OVERDUE_DAYS } from "./snapshot";
import { overdueOffices } from "./scoring";
import { describeLlmError, fallbackParams, llm, llmConfigured, LLM_TIMEOUT_MS, MODEL } from "./llm";

export const SummarySchema = z.object({
  baslik: z.string(),
  ozet: z.string(),
  oneriler: z.array(z.string()),
});
export type Summary = z.infer<typeof SummarySchema>;

export interface SummaryResponse {
  ok: true;
  summary: Summary;
  metrics: Metrics;
  mode: "llm" | "template";
  verified: boolean;
  error?: string | null;
}

const SUMMARY_SYSTEM = `Sen bir fakülte binasının temizlik koordinasyon sisteminin yönetici raporlarını yazıyorsun.
Sana günün verileri JSON olarak verilir. Türkçe, kısa ve resmi bir günlük özet yaz.
- baslik: kısa bir başlık (en fazla 8 kelime).
- ozet: TEK paragraf, 2-4 cümle. Kapsama, temizlenen alan sayısı, boşa giden ziyaretler ve geciken ofisleri anlat.
- oneriler: 1-3 kısa, uygulanabilir öneri; her biri tek cümle. "Öneri:" diye başlama, arayüz ekler.
- Yalnızca verilen sayıları kullan; sayı uydurma, hesaplama yapma, yuvarlama yapma. Veride olmayan bir sayıyı yazma.
- gecikme_esigi_gun bir eşiktir: geciken ofisler bu kadar gün YA DA DAHA UZUN süredir temizlenmemiştir. "Eşiği aşarak",
  "X günden fazla" gibi ifadeler kullanma; "X gün ya da daha uzun süredir" de.
- Akademisyenlerin adlarını ya da nerede olduklarını yazma; oda kodlarını kullanabilirsin.
- Türkçe karakterleri (ç, ğ, ı, ö, ş, ü) her zaman doğru kullan.
- Emoji kullanma.`;

function summaryFacts(s: AppState, m: Metrics) {
  const t = s.simNow;
  const day = dayIndex(t);
  const todayTasks = s.tasks.filter((k) => dayIndex(k.doneAt ?? k.assignedAt ?? k.createdAt) === day);
  const code = (roomId: string) => s.rooms.find((r) => r.id === roomId)?.code ?? roomId;
  // Personel metrikleri ekip düzeyinde (kişi adı yok).
  const staffIds = new Set(s.users.filter((u) => u.role === "staff").map((u) => u.id));
  const ekip = {
    personel_sayisi: staffIds.size,
    biten_gorev: todayTasks.filter((k) => k.staffId && staffIds.has(k.staffId) && k.status === "done").length,
    bekleyen_gorev: s.tasks.filter((k) => k.status === "assigned" || k.status === "in_progress").length,
  };
  const rejectedByCode: Record<string, number> = {};
  for (const l of s.agentLogs)
    for (const r of l.rejected) {
      const c = r.result.split(":")[0] || "DİĞER";
      rejectedByCode[c] = (rejectedByCode[c] ?? 0) + 1;
    }
  // computeMetrics ile aynı gecikme tanımı (scoring.overdueOffices); sayı her zaman metrikten gelir.
  const overdueRooms = overdueOffices(s, t).map((r) => r.code);
  return {
    tarih: fmtDateTR(t),
    tarih_iso: dayToDate(day),
    saat: fmtHHMM(t),
    gecikme_esigi_gun: OVERDUE_DAYS,
    metrikler: {
      kapsama_yuzde: m.coveragePct,
      bugun_temizlenen: m.cleanedToday,
      bugun_gereken: m.needToday,
      bosa_giden_ziyaret: m.occupiedToday,
      geciken_ofis: m.overdueOffices,
      ajan_calisma: m.agentRuns,
      llm_calisma: m.llmRuns,
      yedek_calisma: m.fallbackRuns,
      reddedilen_karar: m.rejectedTotal,
      olumlu_geri_bildirim: m.feedbackPositive ?? 0,
      olumsuz_geri_bildirim: m.feedbackNegative ?? 0,
    },
    bosa_giden_ziyaretler: todayTasks
      .filter((k) => k.status === "occupied")
      .map((k) => ({ oda: code(k.roomId), saat: k.doneAt != null ? fmtHHMM(k.doneAt) : null })),
    girilemeyen_odalar: todayTasks.filter((k) => k.status === "blocked").map((k) => code(k.roomId)),
    reddedilen_kararlar: rejectedByCode,
    geciken_ofisler: overdueRooms.length === m.overdueOffices ? overdueRooms : overdueRooms.slice(0, m.overdueOffices),
    ekip,
  };
}

const NUM_RE = /\d+(?:[.,]\d+)?/g;
const numsIn = (text: string): number[] =>
  (text.match(NUM_RE) ?? []).map((x) => Number(x.replace(",", "."))).filter((n) => Number.isFinite(n));

/** Metindeki her sayı, modele verilen verilerde (metrikler, saatler, oda kodları) geçmeli. */
export function verifyNumbers(texts: string[], facts: unknown): boolean {
  const allowed = new Set(numsIn(JSON.stringify(facts)));
  return texts.every((t) => numsIn(t).every((n) => allowed.has(n)));
}

export function templateSummary(s: AppState, m: Metrics): Summary {
  const t = s.simNow;
  const parts = [
    `${fmtHHMM(t)} itibarıyla bugün temizlik gereken ${m.needToday} alanın ${m.cleanedToday} tanesi temizlendi (kapsama %${m.coveragePct}).`,
    m.occupiedToday > 0
      ? `${m.occupiedToday} ziyaret odada biri olduğu için boşa gitti ve yeniden planlandı.`
      : "Boşa giden ziyaret olmadı.",
    m.overdueOffices > 0
      ? `${m.overdueOffices} ofis ${OVERDUE_DAYS} gün ya da daha uzun süredir temizlenemedi.`
      : "Geciken ofis yok.",
    ...((m.feedbackNegative ?? 0) > 0 ? [`Hocalardan ${m.feedbackNegative} olumsuz geri bildirim geldi.`] : []),
    `Ajan ${m.agentRuns} kez çalıştı (${m.llmRuns} AI, ${m.fallbackRuns} yedek algoritma); kod ${m.rejectedTotal} hatalı kararı reddetti.`,
  ];
  const oneriler: string[] = [];
  if (m.overdueOffices > 0) oneriler.push("Geciken ofislerin sakinleriyle yarın için bir temizlik saati netleştirin.");
  if (m.occupiedToday > 0) oneriler.push("Boşa giden ziyaretleri azaltmak için hocaları durumlarını uygulamadan güncellemeye teşvik edin.");
  if ((m.feedbackNegative ?? 0) > 0) oneriler.push("Olumsuz geri bildirim gelen odalarda temizlik kalitesini yerinde kontrol edin.");
  if (m.coveragePct < 50) oneriler.push("Kapsama düşük; öğleden sonraki ders aralarında sınıflara öncelik verin.");
  if (!oneriler.length) oneriler.push("Mevcut planlama düzenini koruyun.");
  return { baslik: `Günlük Özet: ${fmtDateTR(t)} ${fmtHHMM(t)}`, ozet: parts.join(" "), oneriler };
}

export async function generateSummary(s: AppState): Promise<SummaryResponse> {
  const metrics = computeMetrics(s);
  const template = (error: string | null = null): SummaryResponse => ({
    ok: true, summary: templateSummary(s, metrics), metrics, mode: "template", verified: true, error,
  });
  if (!llmConfigured() || !s.settings.llmEnabled) return template();

  const facts = summaryFacts(s, metrics);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  try {
    const res = await llm().beta.messages.parse(
      {
        model: MODEL,
        max_tokens: 8000,
        ...fallbackParams(),
        output_config: { effort: "low", format: betaZodOutputFormat(SummarySchema) },
        system: SUMMARY_SYSTEM,
        messages: [{ role: "user", content: JSON.stringify(facts) }],
      },
      { signal: controller.signal },
    );
    const out = res.parsed_output;
    if (res.stop_reason === "refusal" || !out) return template("AI özeti üretilemedi; şablon kullanıldı.");
    const summary: Summary = {
      baslik: out.baslik.trim(),
      ozet: out.ozet.replace(/\s*\n+\s*/g, " ").trim(), // tek paragraf
      oneriler: out.oneriler.map((o) => o.replace(/^\s*Öneri:\s*/i, "").trim()).filter(Boolean).slice(0, 3),
    };
    const verified = verifyNumbers([summary.baslik, summary.ozet, ...summary.oneriler], facts);
    return { ok: true, summary, metrics, mode: "llm", verified, error: null };
  } catch (e) {
    console.error("[summary]", describeLlmError(e));
    return template(`AI özeti alınamadı (${describeLlmError(e)}); şablon kullanıldı.`);
  } finally {
    clearTimeout(timer);
  }
}
