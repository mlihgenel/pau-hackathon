"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Loader2, Pause, Play, RotateCcw, Sparkles, WifiOff } from "lucide-react";
import { Logo } from "@/components/Primitives";
import { post } from "@/lib/client";
import { at, dayIndex, fmtHHMM, weekdayName } from "@/lib/time";
import type { Snapshot } from "@/lib/types";
import { cn } from "@/lib/utils";

const JUMPS = [
  { time: "09:00", label: "sabah planı" },
  { time: "10:50", label: "B-104 boşalır" },
  { time: "13:00", label: "öğle" },
  { time: "15:00", label: "Dr. Ayşe derste" },
];
const PLAY_INTERVAL_MS = 2000;
const PLAY_STEP_MIN = 5;

/** Geniş ekranda (≥ 1700) tasarımdaki ölçü; altında sıkışık ama tek satır; telefonda 6 sütunlu ızgara */
const ctl = "flex h-10 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-2 text-[13px] font-semibold sm:h-11 sm:gap-2 sm:px-3 sm:text-sm min-[1700px]:px-3.5";
const darkBtn = cn(ctl, "border border-subtle-strong bg-ink-raised text-white transition-colors hover:bg-ink-hover disabled:opacity-50");

function DarkToggle({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label className={cn(ctl, "col-span-2 cursor-pointer border border-subtle-strong min-[1700px]:px-3", disabled && "opacity-50")}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-[18px] shrink-0 accent-active-dot"
      />
      {children}
    </label>
  );
}

export function ClockBar({ snap, offline }: { snap: Snapshot | undefined; offline: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const inflight = useRef(false);

  // Oynat: her 2 sn'de +5 dk (istekler üst üste binmez)
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(async () => {
      if (inflight.current) return;
      inflight.current = true;
      const r = await post("/api/clock", { action: "advance", minutes: PLAY_STEP_MIN });
      inflight.current = false;
      if (!r.ok) {
        setPlaying(false);
        toast.error(`Saat ilerletilemedi: ${r.error}`);
      }
    }, PLAY_INTERVAL_MS);
    return () => clearInterval(id);
  }, [playing]);

  async function run(key: string, path: string, body: unknown, okMsg?: string) {
    setBusy(key);
    const r = await post(path, body);
    setBusy(null);
    if (!r.ok) toast.error(r.error);
    else if (okMsg) toast.success(okMsg);
  }

  const now = snap?.simNow;
  const disabled = !snap || busy !== null;
  const llmOn = snap?.settings.llmEnabled ?? false;
  const single = snap?.settings.agentMode === "single";

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 bg-ink px-3 py-3 text-white sm:gap-x-4 sm:px-5 xl:flex-nowrap xl:gap-x-3 min-[1700px]:gap-x-4 min-[1700px]:px-6">
      <div className="flex min-w-0 shrink-0 items-center gap-2.5">
        <Logo size={22} className="shrink-0 text-white" />
        <span className="font-display text-lg font-bold">TEMİS</span>
        {offline ? (
          <span className="flex items-center gap-1.5 whitespace-nowrap rounded-md bg-dnd-fg px-2 py-0.5 text-[11px] font-bold tracking-[0.5px]">
            <WifiOff aria-hidden="true" className="size-3.5" /> Sunucuya bağlanılamadı
          </span>
        ) : snap?.agentRunning ? (
          <span role="status" className="flex animate-pulse items-center gap-1.5 whitespace-nowrap rounded-md bg-active-fg px-2 py-0.5 text-[11px] font-bold tracking-[0.5px]">
            <Sparkles aria-hidden="true" className="size-3.5" /> Ajan düşünüyor…
          </span>
        ) : (
          <span className="whitespace-nowrap rounded-md border border-ink-line px-2 py-0.5 text-[11px] font-bold tracking-[1px] text-ai-label max-[399px]:hidden">DEMO KONTROL</span>
        )}
      </div>
      <div className="ml-auto flex shrink-0 items-baseline gap-2 sm:ml-2">
        <span className="sr-only text-[13px] text-on-ink-muted min-[1700px]:not-sr-only">Simüle saat</span>
        <span
          className="font-display text-[22px] font-bold whitespace-nowrap tabular-nums sm:text-[28px]"
          aria-live="polite"
          title="Simüle saat"
        >
          {now !== undefined ? `${weekdayName(now, true)} ${fmtHHMM(now)}` : "--:--"}
        </span>
      </div>
      <div className="hidden flex-1 sm:block" />

      <div
        role="group"
        aria-label="Demo kontrolleri"
        className="grid w-full grid-flow-row-dense grid-cols-6 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center xl:flex-nowrap"
      >
        <button type="button" className={cn(darkBtn, "col-span-2")} disabled={disabled} onClick={() => run("+15", "/api/clock", { action: "advance", minutes: 15 })}>
          +15 dk
        </button>
        <button type="button" className={cn(darkBtn, "col-span-2")} disabled={disabled} onClick={() => run("+60", "/api/clock", { action: "advance", minutes: 60 })}>
          +1 sa
        </button>
        <label className="col-span-3 flex min-w-0 items-center gap-2 text-[13px] text-on-ink-muted">
          <span className="sr-only whitespace-nowrap min-[1700px]:not-sr-only">Saate atla</span>
          <select
            value=""
            disabled={disabled}
            onChange={(e) => e.target.value && run(e.target.value, "/api/clock", { action: "set", time: e.target.value })}
            className="h-10 w-full min-w-0 rounded-[10px] border border-subtle-strong bg-ink-raised px-2.5 text-sm text-white disabled:opacity-50 sm:h-11 sm:w-[136px] min-[1700px]:w-[180px]"
          >
            <option value="">Saate atla…</option>
            {JUMPS.map((j) => (
              <option key={j.time} value={j.time} disabled={now !== undefined && at(dayIndex(now), j.time) <= now}>
                {j.time} · {j.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={cn(darkBtn, "col-span-2")} disabled={!snap} onClick={() => setPlaying((v) => !v)} aria-pressed={playing}>
          {playing ? <Pause aria-hidden="true" className="size-4 shrink-0" /> : <Play aria-hidden="true" className="size-4 shrink-0" />}
          {playing ? "Durdur" : "Oynat"}
        </button>
        <button
          type="button"
          className={cn(ctl, "col-span-3 bg-active-dot text-white hover:bg-active-fg disabled:opacity-50")}
          disabled={disabled}
          onClick={() => run("agent", "/api/agent/run", {}, "Ajan tetiklendi")}
        >
          {busy === "agent" ? <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" /> : <Sparkles aria-hidden="true" className="size-4 shrink-0" />}
          Ajanı tetikle
        </button>
        <DarkToggle checked={llmOn} disabled={disabled} onChange={(v) => run("llm", "/api/settings", { llmEnabled: v })}>
          LLM açık
        </DarkToggle>
        <DarkToggle checked={single} disabled={disabled} onChange={(v) => run("mode", "/api/settings", { agentMode: v ? "single" : "tools" })}>
          Tek çağrı
        </DarkToggle>
        <button
          type="button"
          className={cn(darkBtn, "col-span-2 bg-transparent")}
          disabled={busy !== null}
          onClick={() => {
            setPlaying(false);
            void run("reset", "/api/reset", {}, "Seed'e sıfırlandı");
          }}
        >
          <RotateCcw aria-hidden="true" className="size-4 shrink-0" /> Seed&apos;e sıfırla
        </button>
      </div>
    </div>
  );
}
