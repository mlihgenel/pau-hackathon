"use client";
import { useId } from "react";
import { ArrowRight, Loader2, Mic, Sparkles, Wand2 } from "lucide-react";

export const AYSE_EXAMPLE =
  "Bugün 13'e kadar sınav okuyorum, rahatsız etmeyin. 15'te dersim var, o zaman temizlensin. Kâğıtlara dokunmasınlar.";

/** A1 doğal dil kartı (kontrollü). "AI'a anlat" → üst bileşen /api/parse çağırır. */
export function NlStatusBox({
  text,
  onText,
  onSubmit,
  loading,
  error,
}: {
  text: string;
  onText: (t: string) => void;
  onSubmit: () => void;
  loading: boolean;
  error: string | null;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2.5 rounded-card border-[1.5px] border-ink bg-white p-4">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="flex flex-1 items-center gap-2 text-[15px] font-semibold">
          <Sparkles aria-hidden="true" className="size-[18px] text-active-fg" />
          Düz Türkçe anlatın
        </label>
        <button
          type="button"
          onClick={() => onText(AYSE_EXAMPLE)}
          className="flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-subtle hover:bg-ground"
        >
          <Wand2 aria-hidden="true" className="size-3.5" /> Örnek
        </button>
      </div>
      <textarea
        id={id}
        rows={3}
        value={text}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) onSubmit();
        }}
        placeholder="Örn: Bugün 13'e kadar sınav okuyorum, rahatsız etmeyin. 15'te dersim var, o zaman temizlensin."
        className="h-[76px] w-full resize-none rounded-tile border border-line bg-surface-subtle px-3 py-2.5 text-sm leading-5 text-ink outline-none placeholder:text-subtle focus-visible:border-ink"
      />
      <div className="flex gap-2">
        <button
          type="button"
          aria-label="Sesle yaz (yakında)"
          aria-disabled="true"
          className="flex size-12 shrink-0 cursor-default items-center justify-center rounded-tile border border-line bg-white"
        >
          <Mic aria-hidden="true" className="size-5" />
        </button>
        <button
          type="button"
          onClick={onSubmit}
          disabled={loading || !text.trim()}
          className="flex h-12 flex-1 items-center justify-center gap-2 rounded-tile bg-ink text-[15px] font-semibold text-white disabled:opacity-40"
        >
          {loading ? (
            <>
              <Loader2 aria-hidden="true" className="size-[18px] animate-spin" /> Anlıyorum…
            </>
          ) : (
            <>
              AI&apos;a anlat <ArrowRight aria-hidden="true" className="size-[18px]" />
            </>
          )}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[13px] font-medium text-dnd-fg">
          Anlayamadım, tekrar dener misiniz? <span className="font-normal opacity-80">({error})</span>
        </p>
      )}
    </div>
  );
}
