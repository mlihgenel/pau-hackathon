// İzin sorusu (away_windows) ve kırpma güvencesi: LLM'siz birim testleri.
import { describe, expect, it } from "vitest";
import { clipConsent, validateParse, type AwayItem, type ParseItem, type ParseResult } from "../parse";
import { at } from "../time";

const T = (hhmm: string) => at(0, hhmm); // demo günü 2026-12-02
const NOW = T("08:45");
const base = (over: Partial<ParseResult>): ParseResult => ({
  intervals: [], staff_note: null, task_type: "normal", urgent: false, summary_tr: "Şunu anladım:", needs_clarification: null, ...over,
});
const ok = (from: string, until: string): ParseItem => ({ status: "CLEAN_OK", from: T(from), until: T(until), label: "" });
const away = (from: string, until: string): AwayItem => ({ from: T(from), until: T(until), activity: "ders", label: "" });

describe("clipConsent: izinsiz aralıkta CLEAN_OK kalmaz", () => {
  it("izin sorusu yoksa aralıklar aynen kalır", () => {
    const items = [ok("15:20", "18:00")];
    expect(clipConsent(items, [])).toBe(items);
  });
  it("CLEAN_OK ders aralığını kapsıyorsa ikiye bölünür", () => {
    const r = clipConsent([ok("14:00", "18:00")], [away("15:20", "16:00")]);
    expect(r.map((i) => [i.from, i.until])).toEqual([[T("14:00"), T("15:20")], [T("16:00"), T("18:00")]]);
  });
  it("CLEAN_OK tamamen ders aralığının içindeyse silinir", () => {
    expect(clipConsent([ok("15:20", "16:00")], [away("15:20", "16:00")])).toHaveLength(0);
  });
  it("10 dakikadan kısa kalan parça atılır", () => {
    const r = clipConsent([ok("15:15", "16:30")], [away("15:20", "16:00")]);
    expect(r.map((i) => [i.from, i.until])).toEqual([[T("16:00"), T("16:30")]]);
  });
  it("DND ve SKIP aralıklarına dokunulmaz", () => {
    const dnd: ParseItem = { status: "DND", from: T("15:00"), until: T("17:00"), label: "x" };
    expect(clipConsent([dnd], [away("15:20", "16:00")])).toEqual([dnd]);
  });
});

describe("validateParse: away_windows", () => {
  it("model ders aralığına yanlışlıkla CLEAN_OK yazsa bile kod keser ve soruyu döndürür", () => {
    const r = validateParse(
      base({
        intervals: [{ date: "2026-12-02", start: "15:20", end: "18:00", status: "CLEAN_OK" }],
        away_windows: [{ date: "2026-12-02", start: "15:20", end: "16:00", activity: "ders" }],
      }),
      NOW,
    );
    expect(r.away).toHaveLength(1);
    expect([r.away[0].from, r.away[0].until]).toEqual([T("15:20"), T("16:00")]);
    expect(r.items.map((i) => [i.status, i.from, i.until])).toEqual([["CLEAN_OK", T("16:00"), T("18:00")]]);
  });
  it("away_windows alanı olmayan eski çıktı da geçerli (boş liste)", () => {
    const r = validateParse(base({ intervals: [{ date: "2026-12-02", start: "10:00", end: "11:00", status: "DND" }] }), NOW);
    expect(r.away).toEqual([]);
    expect(r.items).toHaveLength(1);
  });
  it("geçmişte kalan ya da biçimi bozuk izin sorusu atlanır, başlangıç şimdiye çekilir", () => {
    const r = validateParse(
      base({
        away_windows: [
          { date: "2026-12-02", start: "07:00", end: "08:00", activity: "ders" },
          { date: "2026-12-02", start: "25:00", end: "26:00", activity: "ders" },
          { date: "2026-12-02", start: "08:00", end: "10:00", activity: "toplantı" },
        ],
      }),
      NOW,
    );
    expect(r.away.map((w) => [w.from, w.until, w.activity])).toEqual([[NOW, T("10:00"), "toplantı"]]);
  });
});
