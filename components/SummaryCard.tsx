"use client";
import { useState } from "react";
import { Loader2, Sparkles, TriangleAlert } from "lucide-react";
import { post } from "@/lib/client";
import { fmtHHMM } from "@/lib/time";
import type { Metrics, SimTime } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface SummaryResponse {
  ok: true;
  summary: { baslik: string; ozet: string; oneriler: string[] };
  metrics?: Metrics;
  mode: "llm" | "template";
  verified: boolean;
}

export interface SummaryState {
  data: SummaryResponse | null;
  at: SimTime | null;
  loading: boolean;
  error: string | null;
  generate: () => Promise<void>;
}

export function useSummary(simNow: SimTime | undefined): SummaryState {
  const [data, setData] = useState<SummaryResponse | null>(null);
  const [at, setAt] = useState<SimTime | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function generate() {
    setLoading(true);
    setError(null);
    const r = await post<SummaryResponse>("/api/summary", {}, { revalidate: false });
    setLoading(false);
    if (r.ok && r.data?.summary) {
      setData(r.data);
      setAt(simNow ?? null);
    } else setError(r.ok ? "Özet alınamadı" : r.error);
  }
  return { data, at, loading, error, generate };
}

export function SummaryButton({ s, className }: { s: SummaryState; className?: string }) {
  return (
    <button
      type="button"
      onClick={() => void s.generate()}
      disabled={s.loading}
      className={cn(
        "flex h-11 items-center gap-2 rounded-[10px] bg-ink px-4 text-sm font-semibold text-white disabled:opacity-60",
        className,
      )}
    >
      {s.loading ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Sparkles aria-hidden="true" className="size-4" />}
      {s.loading ? "Özet hazırlanıyor…" : "Gün özeti oluştur"}
    </button>
  );
}

export function SummaryCard({ s, showButton, className }: { s: SummaryState; showButton?: boolean; className?: string }) {
  const d = s.data;
  return (
    <section className={cn("flex flex-col gap-3 rounded-2xl border border-line bg-white p-5", className)}>
      <div className="flex items-center gap-2">
        <Sparkles aria-hidden="true" className="size-[18px] text-active-fg" />
        <h2 className="font-display text-lg font-bold">AI günlük özeti</h2>
        {d && s.at !== null && <span className="ml-auto text-xs text-subtle">{fmtHHMM(s.at)} itibarıyla</span>}
        {d?.mode === "template" && (
          <span className="rounded-md bg-skip-bg px-2 py-0.5 text-[11px] font-bold text-skip-fg">şablon</span>
        )}
      </div>
      {!d && !s.loading && (
        <p className="text-sm text-subtle">Günün sayıları sistemden alınır, AI yalnızca yorumlar.</p>
      )}
      {s.loading && !d && <div className="h-16 animate-pulse rounded-tile bg-skip-bg" />}
      {s.error && <p className="text-sm font-medium text-dnd-fg">{s.error}</p>}
      {d && (
        <>
          {d.summary.baslik && <p className="font-semibold">{d.summary.baslik}</p>}
          <p className="text-[15px] leading-6 text-ink-soft">{d.summary.ozet}</p>
          {d.summary.oneriler?.length > 0 && (
            <div className="text-[15px] leading-6 text-ink-soft">
              <b>Öneri:</b>{" "}
              {d.summary.oneriler.length === 1 ? (
                d.summary.oneriler[0]
              ) : (
                <ul className="list-disc pl-5">
                  {d.summary.oneriler.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {d.verified ? (
            <span className="text-xs text-subtle">
              {d.mode === "llm" ? "AI tarafından yazıldı" : "Şablonla yazıldı"} · sayılar sistem verisiyle doğrulandı
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-xs font-semibold text-unknown-fg">
              <TriangleAlert aria-hidden="true" className="size-3.5" /> Sayılar doğrulanamadı · KPI kartlarını esas alın
            </span>
          )}
        </>
      )}
      {showButton && <SummaryButton s={s} className="self-start" />}
    </section>
  );
}
