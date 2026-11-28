// (A) Doğal dil durum ayrıştırma. LLM yalnızca yorumlar; kayıt kullanıcı onayından sonra /api/status ile yapılır.
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { AppState, Lecture, ManualStatus, SimTime } from "./types";
import { at, dateToDay, dayIndex, dayToDate, fmtHHMM, hhmmToMin, weekdayOf, DAY, DAY_END } from "./time";
import { describeLlmError, fallbackParams, llm, llmConfigured, MODEL } from "./llm";

const Interval = z.object({
  date: z.string().describe("YYYY-MM-DD"),
  start: z.string().describe("HH:MM, 24 saat"),
  end: z.string().describe("HH:MM, 24 saat"),
  status: z.enum(["DND", "CLEAN_OK", "SKIP"]),
});
// Not: şemada .min/.max/.regex kullanılmaz (structured output kısıtları). Doğrulama kodda yapılır.
export const ParseSchema = z.object({
  intervals: z.array(Interval),
  staff_note: z.string().nullable(),
  task_type: z.enum(["light", "normal", "deep"]),
  urgent: z.boolean(),
  summary_tr: z.string(),
  needs_clarification: z.string().nullable(),
});
export type ParseResult = z.infer<typeof ParseSchema>;

export interface ParseItem { status: ManualStatus; from: SimTime; until: SimTime; label: string }

export const PARSE_SYSTEM = `Akademisyenin yazdığı serbest Türkçe metni, ofisinin temizlik durumu için zaman aralıklarına çevir.
Durumlar: DND = rahatsız etmeyin / odadayım, temizlenmesin. CLEAN_OK = temizlenebilir / odada değilim.
SKIP = bugün temizliğe gerek yok.
- Saatler 24 saat biçiminde (HH:MM). Mesai 08:00-18:00. "gün sonu" = 18:00. "öğleden sonra" = 13:00-17:00.
- "13'e kadar" ifadesinde başlangıç şimdiki saattir.
- "Şimdi temizlenebilir" gibi bitişi söylenmeyen CLEAN_OK için şimdiden itibaren 1 saatlik aralık üret.
- "Bugün gerek yok" gibi SKIP için şimdiden 18:00'e kadar aralık üret.
- "X'te dersim var, o zaman temizlensin": verilen ders programındaki o dersin başlangıç-bitiş saatleri CLEAN_OK olur.
- Metinde açıkça ya da dolaylı olarak söylenmeyen zamanlar için aralık üretme.
- Personele talimat ("kâğıtlara dokunmasınlar", "sadece çöp") staff_note alanına gider; personele hitap eden kısa bir talimat cümlesi olarak yaz (ör. "Kâğıtlara dokunmayın."). Yoksa null.
- staff_note içinde hocanın nerede olduğunu ya da ne yaptığını yazma (ders, toplantı, izin vb.).
- "sadece çöp" → light. "detaylı/kapsamlı" → deep. Diğer durumlar → normal.
- Dökülme, kırılma, koku gibi durumlar → urgent: true.
- summary_tr "Şunu anladım:" ile başlar, saatleri içeren 1-2 cümledir.
- Belirsizlik varsa needs_clarification alanına kısa bir soru yaz, ama yine de en makul yorumu üret.`;

const STATUS_LABEL: Record<ManualStatus, string> = {
  DND: "Rahatsız Etmeyin",
  CLEAN_OK: "Temizlenebilir",
  SKIP: "Bugün gerek yok",
};

const WEEKDAY_LONG = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];
const HHMM = /^([01]?\d|2[0-4]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function lecturesOn(s: AppState, userId: string, weekday: number): Lecture[] {
  return s.lectures
    .filter((l) => l.userId === userId && l.weekday === weekday)
    .sort((a, b) => hhmmToMin(a.start) - hhmmToMin(b.start));
}

function fmtLectures(s: AppState, ls: Lecture[]): string {
  if (!ls.length) return "yok";
  return ls
    .map((l) => `${l.course} ${l.start}-${l.end} (${s.rooms.find((r) => r.id === l.roomId)?.code ?? l.roomId})`)
    .join(", ");
}

export function buildParseUserMessage(s: AppState, userId: string, text: string): string {
  const now = s.simNow;
  const day = dayIndex(now);
  const wd = weekdayOf(now);
  const wdTomorrow = weekdayOf(now + DAY);
  const user = s.users.find((u) => u.id === userId);
  const offices = (user?.roomIds ?? []).map((id) => s.rooms.find((r) => r.id === id)?.code ?? id).join(", ");
  return [
    `Şimdi: ${dayToDate(day)} ${WEEKDAY_LONG[wd - 1]} ${fmtHHMM(now)}.`,
    `Yarın: ${dayToDate(day + 1)} ${WEEKDAY_LONG[wdTomorrow - 1]}.`,
    offices ? `Ofisin: ${offices}.` : "",
    `Bugünkü derslerin: ${fmtLectures(s, lecturesOn(s, userId, wd))}.`,
    `Yarınki derslerin: ${fmtLectures(s, lecturesOn(s, userId, wdTomorrow))}.`,
    `Metin: """${text.replace(/"""/g, '"')}"""`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** LLM çıktısını kodla doğrular: biçim, sıra, tarih aralığı; geçmişe taşanı kırpar. */
export function validateParse(
  result: ParseResult,
  now: SimTime,
): { items: ParseItem[]; warnings: string[] } {
  const items: ParseItem[] = [];
  const warnings: string[] = [];
  const today = dayIndex(now);

  for (const iv of result.intervals) {
    const tag = `${iv.date} ${iv.start}-${iv.end}`;
    if (!DATE.test(iv.date) || !HHMM.test(iv.start) || !HHMM.test(iv.end)) {
      warnings.push(`Geçersiz biçim atlandı: ${tag}`);
      continue;
    }
    const day = dateToDay(iv.date);
    if (!Number.isFinite(day) || day < today || day > today + 7) {
      warnings.push(`Tarih bugün ile 7 gün sonrası arasında değil, atlandı: ${tag}`);
      continue;
    }
    let from = at(day, iv.start);
    const until = at(day, iv.end);
    if (from >= until) {
      warnings.push(`Başlangıç bitişten önce olmalı, atlandı: ${tag}`);
      continue;
    }
    if (until <= now) {
      warnings.push(`Geçmişte kalan aralık atlandı: ${tag}`);
      continue;
    }
    if (from < now) {
      warnings.push(`Başlangıç şimdiye çekildi: ${iv.start} → ${fmtHHMM(now)}`);
      from = now;
    }
    const dayEnd = at(day, DAY_END);
    if (until > dayEnd) warnings.push(`Aralık mesai bitişini (18:00) aşıyor: ${tag}`);
    const prefix = day === today ? "" : day === today + 1 ? "Yarın " : `${dayToDate(day)} `;
    items.push({
      status: iv.status,
      from,
      until,
      label: `${prefix}${fmtHHMM(from)}-${fmtHHMM(until)} ${STATUS_LABEL[iv.status]}`,
    });
  }
  items.sort((a, b) => a.from - b.from);
  return { items, warnings };
}

export type ParseResponse =
  | { ok: true; result: ParseResult; items: ParseItem[]; warnings: string[] }
  | { ok: false; error: string; unavailable?: boolean };

export const PARSE_UNAVAILABLE = "AI şu an kullanılamıyor, lütfen butonları kullanın.";
const PARSE_FAILED = "Anlayamadım, lütfen butonları kullanın.";

export async function parseStatusText(s: AppState, userId: string, text: string): Promise<ParseResponse> {
  if (!llmConfigured() || !s.settings.llmEnabled) return { ok: false, error: PARSE_UNAVAILABLE, unavailable: true };
  const now = s.simNow;
  const userMsg = buildParseUserMessage(s, userId, text);
  try {
    const res = await llm().beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      ...fallbackParams(),
      output_config: { effort: "low", format: betaZodOutputFormat(ParseSchema) },
      system: PARSE_SYSTEM,
      messages: [{ role: "user", content: userMsg }],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return { ok: false, error: PARSE_FAILED };
    const result = res.parsed_output;
    const { items, warnings } = validateParse(result, now);
    return { ok: true, result, items, warnings };
  } catch (e) {
    console.error("[parse]", describeLlmError(e));
    return { ok: false, error: PARSE_UNAVAILABLE, unavailable: true };
  }
}
