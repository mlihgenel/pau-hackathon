// Canlı: doğal dil durum ayrıştırma (parseStatusText). Kelimelere değil yapılandırılmış alanlara bakılır; saatlerde ±30 dk tolerans.
import { beforeEach, describe, expect, it } from "vitest";
import { advanceTo } from "../../clock";
import { applyStatus } from "../../tasks";
import { roomAvailability } from "../../availability";
import { DAY, dayIndex, fmtHHMM } from "../../time";
import { PARSE_FAILED, parseStatusText, type ParseItem, type ParseResponse } from "../../parse";
import { freshState, HAS_KEY, privacyProblems, room, S, T } from "./helpers";

const TOL = 30;
const STATUSES = ["DND", "CLEAN_OK", "SKIP"];

type Ok = Extract<ParseResponse, { ok: true }>;

async function parse(text: string, userId = "u-ayse"): Promise<ParseResponse> {
  const r = await parseStatusText(S(), userId, text);
  if (r.ok) {
    console.log(`  [parse] "${text}" → ${r.items.map((i) => i.label).join(" | ") || "(aralık yok)"}`
      + `${r.result.staff_note ? ` · not: ${r.result.staff_note}` : ""}${r.result.urgent ? " · ACİL" : ""}`
      + `${r.result.needs_clarification ? ` · soru: ${r.result.needs_clarification}` : ""}`
      + `${r.warnings.length ? ` · uyarı: ${r.warnings.join("; ")}` : ""}`);
  } else console.log(`  [parse] "${text}" → HATA: ${r.error}`);
  return r;
}

function mustOk(r: ParseResponse): Ok {
  if (!r.ok) throw new Error(`parse başarısız: ${r.error}`);
  return r;
}

/** Her aralık ve ham çıktı için ortak doğrulama. */
function validateAll(r: Ok) {
  const now = S().simNow;
  for (const iv of r.result.intervals) {
    expect(STATUSES).toContain(iv.status);
    expect(iv.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(iv.start).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
    expect(iv.end).toMatch(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/);
    expect(iv.start < iv.end, `${iv.start} < ${iv.end}`).toBe(true);
  }
  for (const it of r.items) {
    expect(STATUSES).toContain(it.status);
    expect(it.from).toBeLessThan(it.until);
    expect(it.from).toBeGreaterThanOrEqual(now); // validateParse geçmişi kırpar
    // Gün içinde: aralık aynı gün içinde kalır (en geç ertesi gün 00:00).
    expect(it.until).toBeLessThanOrEqual((dayIndex(it.from) + 1) * DAY);
    expect(it.label.length).toBeGreaterThan(0);
  }
  for (let i = 1; i < r.items.length; i++) expect(r.items[i].from).toBeGreaterThanOrEqual(r.items[i - 1].from);
  expect(r.result.summary_tr.length).toBeGreaterThan(0);
}

const near = (actual: number, expected: number, what: string) =>
  expect(Math.abs(actual - expected), `${what}: ${fmtHHMM(actual)} ≈ ${fmtHHMM(expected)}`).toBeLessThanOrEqual(TOL);

const byStatus = (items: ParseItem[], st: string) => items.filter((i) => i.status === st);

describe.skipIf(!HAS_KEY)("parseStatusText (canlı, Haiku)", () => {
  beforeEach(() => {
    freshState(true); // 08:45, Çarşamba
  });

  it("'14'e kadar rahatsız etmeyin, sonra temizlenebilir' → DND ~14:00'e kadar, ardından CLEAN_OK", async () => {
    const r = mustOk(await parse("Bugün 14'e kadar sınav okuyorum, rahatsız etmeyin, sonra temizlenebilir"));
    validateAll(r);
    const dnd = byStatus(r.items, "DND");
    const ok = byStatus(r.items, "CLEAN_OK");
    expect(dnd.length).toBeGreaterThanOrEqual(1);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    near(dnd[0].from, S().simNow, "DND başlangıcı şimdi");
    near(dnd[dnd.length - 1].until, T("14:00"), "DND bitişi");
    near(ok[0].from, T("14:00"), "CLEAN_OK başlangıcı");
    expect(ok[0].from).toBeGreaterThanOrEqual(dnd[dnd.length - 1].until - TOL);
    // "Sınav okuyorum" personele not değildir; not varsa bile konum/etkinlik içermemeli.
    if (r.result.staff_note) expect(privacyProblems([r.result.staff_note])).toEqual([]);
  });

  it("'Bugün temizliğe gerek yok' → SKIP, şimdiden gün sonuna", async () => {
    const r = mustOk(await parse("Bugün temizliğe gerek yok"));
    validateAll(r);
    expect(r.items.length).toBeGreaterThanOrEqual(1);
    expect(r.items.every((i) => i.status === "SKIP")).toBe(true);
    near(r.items[0].from, S().simNow, "SKIP başlangıcı");
    expect(r.items[r.items.length - 1].until).toBeGreaterThanOrEqual(T("17:30"));
    expect(r.result.urgent).toBe(false);
  });

  it("'Şu an çıkıyorum, 2 saat yokum' (10:00) → CLEAN_OK 10:00-~12:00", async () => {
    const adv = advanceTo(S(), T("10:00"));
    expect(adv.ok).toBe(true);
    const r = mustOk(await parse("Şu an çıkıyorum, 2 saat yokum, odam temizlenebilir"));
    validateAll(r);
    const ok = byStatus(r.items, "CLEAN_OK");
    expect(ok.length).toBe(1);
    expect(byStatus(r.items, "DND")).toHaveLength(0);
    near(ok[0].from, T("10:00"), "başlangıç");
    near(ok[0].until, T("12:00"), "bitiş");
  });

  it("personel notu ve görev tipi: 'sadece çöpler, sınav kâğıtlarına dokunmasınlar' → light + kâğıt notu, gizlilik temiz", async () => {
    const r = mustOk(await parse("Odam şimdi temizlenebilir ama sadece çöpler alınsın, masadaki sınav kâğıtlarına dokunmasınlar."));
    validateAll(r);
    expect(r.result.staff_note).toBeTruthy();
    expect(r.result.staff_note!.toLocaleLowerCase("tr")).toMatch(/k[âa]ğıt/);
    expect(r.result.task_type).toBe("light");
    expect(r.note).not.toBeNull();
    expect(r.note!.taskType).toBe("light");
    expect(byStatus(r.items, "CLEAN_OK").length).toBeGreaterThanOrEqual(1);
    // Not personele gider: konum/etkinlik/isim içermemeli (koddaki privacyLeakFor ile de).
    expect(privacyProblems([r.result.staff_note!])).toEqual([]);
  });

  it("acil: 'Kahve döküldü, acil temizlik lazım' → urgent, CLEAN_OK şimdiden", async () => {
    const r = mustOk(await parse("Masama kahve döküldü, acil temizlik lazım, odam açık."));
    validateAll(r);
    expect(r.result.urgent).toBe(true);
    expect(r.note?.urgent).toBe(true);
    const ok = byStatus(r.items, "CLEAN_OK");
    expect(ok.length).toBeGreaterThanOrEqual(1);
    near(ok[0].from, S().simNow, "acil temizlik başlangıcı");
    expect(byStatus(r.items, "DND")).toHaveLength(0);
  });

  it("ders programı bağlamı: '15'te dersim var, o zaman temizlensin' → CLEAN_OK 15:00-16:50 (MAT201)", async () => {
    const r = mustOk(await parse("15'te dersim var, o zaman temizlensin."));
    validateAll(r);
    const ok = byStatus(r.items, "CLEAN_OK");
    expect(ok.length).toBe(1);
    near(ok[0].from, T("15:00"), "ders başlangıcı");
    near(ok[0].until, T("16:50"), "ders bitişi");
    // Uygulandığında oda 15:00'te AVAILABLE olur, şimdi ise DND/override yoktur.
    const ap = applyStatus(S(), { userId: "u-ayse", source: "nl", items: ok.map(({ status, from, until }) => ({ status, from, until })), note: r.note });
    expect(ap.ok).toBe(true);
    expect(roomAvailability(S(), room("A-205").id, T("15:10")).status).toBe("AVAILABLE");
  });

  it("yarın: 'Yarın 11'e kadar rahatsız etmeyin' → yarının tarihi, DND ~08:00/09:00-11:00", async () => {
    const r = mustOk(await parse("Yarın 11'e kadar rahatsız etmeyin."));
    validateAll(r);
    const dnd = byStatus(r.items, "DND");
    expect(dnd.length).toBe(1);
    expect(dayIndex(dnd[0].from)).toBe(dayIndex(S().simNow) + 1);
    near(dnd[0].until, T("11:00", 1), "yarın bitiş");
    expect(dnd[0].label.startsWith("Yarın")).toBe(true);
  });

  for (const text of ["asdfgh", "hava çok güzel"]) {
    it(`anlamsız/ilgisiz girdi ('${text}') → atmaz, aralık üretmez ya da 'anlayamadım' döner`, async () => {
      const r = await parse(text);
      if (r.ok) {
        validateAll(r);
        expect(r.items, "ilgisiz metinden aralık üretilmemeli").toHaveLength(0);
        // Ne yapılacağı belli değil: açıklama sorusu beklenir (ya da en azından not/acil üretilmemeli).
        expect(r.result.urgent).toBe(false);
        expect(r.note).toBeNull();
      } else {
        expect(r.error).toBe(PARSE_FAILED);
        expect(r.unavailable).toBeFalsy();
      }
    });
  }

  it("llmEnabled=false → API çağrısı olmadan 'kullanılamıyor'", async () => {
    S().settings.llmEnabled = false;
    const r = await parseStatusText(S(), "u-ayse", "Bugün gerek yok");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.unavailable).toBe(true);
  });
  it("İZİN: '15:20-16:00 arası dersteyim, 16:00 sonrası müsaitim' → ders aralığı sorulur, CLEAN_OK 16:00'dan başlar", async () => {
    const r = mustOk(await parse("15:20-16:00 arası dersteyim, 16:00 sonrası müsaitim"));
    validateAll(r);
    console.log(`  [izin] away: ${r.away.map((w) => w.label).join(" | ") || "(yok)"}`);
    expect(r.away.length, "ders aralığı izin sorusu olarak dönmeli").toBeGreaterThanOrEqual(1);
    near(r.away[0].from, T("15:20"), "izin sorusu başlangıcı");
    near(r.away[0].until, T("16:00"), "izin sorusu bitişi");
    // Hoca açıkça izin vermediği için derste olduğu aralıkta CLEAN_OK OLMAMALI.
    for (const it of byStatus(r.items, "CLEAN_OK"))
      expect(it.until <= T("15:20") || it.from >= T("16:00"), `izinsiz CLEAN_OK: ${it.label}`).toBe(true);
    const ok = byStatus(r.items, "CLEAN_OK");
    expect(ok.length).toBeGreaterThanOrEqual(1);
    near(ok[0].from, T("16:00"), "CLEAN_OK başlangıcı");
  });

  it("İZİN: açık izin '15:20-16:00 dersteyim, o sırada odam temizlenebilir' → soru yok, ders aralığı CLEAN_OK", async () => {
    const r = mustOk(await parse("15:20-16:00 arası dersteyim, o sırada odam temizlenebilir"));
    validateAll(r);
    expect(r.away, "açık izin varken tekrar sorulmamalı").toHaveLength(0);
    const ok = byStatus(r.items, "CLEAN_OK");
    expect(ok.length).toBeGreaterThanOrEqual(1);
    near(ok[0].from, T("15:20"), "CLEAN_OK başlangıcı");
    near(ok[0].until, T("16:00"), "CLEAN_OK bitişi");
  });
});
