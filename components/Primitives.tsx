"use client";
import type { ReactNode } from "react";
import { Check, Sparkles, type LucideIcon } from "lucide-react";
import { LEGEND, VISUAL, type Visual } from "@/lib/status";
import { cn } from "@/lib/utils";

/** TEMİS logosu: kapı askısı (yuvarlak köşeli dikdörtgen + delik) */
export function Logo({ className, size = 24 }: { className?: string; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <rect x="6" y="2" width="12" height="20" rx="3" />
      <circle cx="12" cy="7.5" r="2.2" />
    </svg>
  );
}

export function StatusDot({ v, size = 12, className }: { v: Visual; size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block shrink-0 rounded-full", VISUAL[v].dot, className)}
      style={{ width: size, height: size }}
    />
  );
}

export function StatusPill({
  v,
  children,
  className,
  large,
  wrap,
}: {
  v: Visual;
  children: ReactNode;
  className?: string;
  large?: boolean;
  /** true: dar alanda metin alt satıra geçebilir (varsayılan: tek satır) */
  wrap?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full font-semibold",
        wrap ? "min-w-0 whitespace-normal text-left leading-tight" : "whitespace-nowrap",
        large ? "px-3.5 py-2 text-[15px]" : "px-2.5 py-1.5 text-[13px]",
        VISUAL[v].pill,
        className,
      )}
    >
      <StatusDot v={v} size={large ? 10 : 8} />
      {children}
    </span>
  );
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn("text-xs font-bold uppercase tracking-[0.8px] text-subtle", className)}>{children}</h3>;
}

export function AiReason({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex gap-2 rounded-tile bg-ai-tint px-3 py-2.5 text-[13px] leading-[19px] text-ai-text", className)}>
      <Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-active-fg" />
      <span>{children}</span>
    </div>
  );
}

export function Avatar({ text, className, size = 22 }: { text: string; className?: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex shrink-0 items-center justify-center rounded-full bg-active-fg font-bold text-white", className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}
    >
      {text}
    </span>
  );
}

export interface TabItem<K extends string> {
  key: K;
  label: string;
  /** 22 px ikon öğesi, ör. <ListChecks aria-hidden /> */
  icon: ReactNode;
  disabled?: boolean;
}

/** Telefon alt menüsü (72 px) */
export function TabBar<K extends string>({
  items,
  active,
  onSelect,
}: {
  items: TabItem<K>[];
  active: K;
  onSelect: (k: K) => void;
}) {
  return (
    <nav aria-label="Alt menü" className="grid h-[calc(72px+env(safe-area-inset-bottom))] shrink-0 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map(({ key, label, icon, disabled }) => {
        const on = key === active;
        return (
          <button
            key={key}
            type="button"
            aria-current={on ? "page" : undefined}
            aria-disabled={disabled || undefined}
            onClick={() => !disabled && onSelect(key)}
            className={cn(
              "flex flex-col items-center justify-center gap-1 text-xs",
              on ? "font-semibold text-ink" : "font-medium text-subtle",
              disabled && "cursor-default opacity-60",
            )}
          >
            <span aria-hidden="true" className="[&_svg]:size-[22px]">{icon}</span>
            {label}
          </button>
        );
      })}
    </nav>
  );
}

export function Legend({ className, items = LEGEND }: { className?: string; items?: typeof LEGEND }) {
  return (
    <div className={cn("flex flex-wrap gap-x-3 gap-y-1.5 text-xs text-subtle-strong", className)}>
      {items.map(({ v, label }) => (
        <span key={v} className="inline-flex items-center gap-1.5">
          {v === "clean" ? (
            <Check aria-hidden="true" className="size-3 text-ok-fg" strokeWidth={3} />
          ) : (
            <span aria-hidden="true" className={cn("size-2.5 rounded-[3px]", VISUAL[v].dot)} />
          )}
          {label}
        </span>
      ))}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  sub,
  valueClass,
  bar,
  compact,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  valueClass?: string;
  bar?: number;
  compact?: boolean;
}) {
  if (compact) {
    return (
      <div className="flex min-w-0 flex-col gap-1 rounded-tile bg-ground p-3">
        <span className="truncate text-xs text-subtle" title={label}>
          {label}
        </span>
        <span className={cn("font-display text-[26px] font-bold leading-8", valueClass)}>{value}</span>
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-line bg-white p-3.5 sm:gap-2 sm:p-[18px]">
      <span className="text-[13px] font-medium text-subtle">{label}</span>
      <span className={cn("font-display text-[28px] font-bold leading-9 sm:text-4xl sm:leading-10", valueClass)}>{value}</span>
      {bar !== undefined && (
        <div className="h-2 overflow-hidden rounded-lg bg-skip-bg">
          <div className={cn("h-full", VISUAL.ok.dot)} style={{ width: `${Math.max(0, Math.min(100, bar))}%` }} />
        </div>
      )}
      {sub && <span className="text-xs text-subtle sm:text-[13px]">{sub}</span>}
    </div>
  );
}

/** Mesaj şeridi (role=status) */
export function Banner({
  tone,
  icon: Icon,
  children,
  className,
}: {
  tone: "ok" | "active" | "dnd" | "unknown";
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" className={cn("flex items-center gap-2.5 rounded-tile px-3 py-2.5 text-sm font-semibold", VISUAL[tone].pill, className)}>
      {Icon && <Icon aria-hidden="true" width={18} height={18} className="shrink-0" />}
      <span className="min-w-0">{children}</span>
    </div>
  );
}
