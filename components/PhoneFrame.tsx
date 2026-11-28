"use client";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Demo telefon çerçevesi: 8 px siyah kenar, dış köşe 46, iç alan 390×844 köşe 38. Sahte durum çubuğu yok. */
export function PhoneFrame({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="rounded-phone bg-ink p-2 shadow-xl shadow-ink/15" role="region" aria-label={label}>
      <div className="relative flex h-[844px] w-[390px] flex-col overflow-hidden rounded-phone-inner bg-ground">{children}</div>
    </div>
  );
}

/** Telefon ekranı iskeleti: kaydırılabilir gövde + (varsa) alt menü */
export function PhoneScreen({ children, footer, className }: { children: ReactNode; footer?: ReactNode; className?: string }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={cn("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-3 pt-[18px]", className)}>
        {children}
      </div>
      {footer}
    </div>
  );
}
