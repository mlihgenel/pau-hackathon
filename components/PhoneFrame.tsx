"use client";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Çerçeve dış ölçüsü: 390×844 ekran + 8 px kenar */
export const PHONE_FRAME_W = 406;
export const PHONE_FRAME_H = 860;

/**
 * Demo telefon çerçevesi: 8 px siyah kenar, dış köşe 46, iç alan 390×844 köşe 38. Sahte durum çubuğu yok.
 * `scale` (sm ve üstü): 390×844 mantıksal ekran korunur, çerçeve görsel olarak küçültülür ve kapladığı alan da küçülür.
 * Dar ekranda (< 640 px) çerçeve düşer: panel tam genişlikte, ekran yüksekliğinde bir kart olarak çizilir.
 */
export function PhoneFrame({ children, label, scale = 1 }: { children: ReactNode; label?: string; scale?: number }) {
  return (
    <div
      role="region"
      aria-label={label}
      className="w-full sm:h-[calc(860px*var(--phone-s))] sm:w-[calc(406px*var(--phone-s))] sm:shrink-0"
      style={{ "--phone-s": scale } as CSSProperties}
    >
      <div className="sm:w-[406px] sm:origin-top-left sm:scale-(--phone-s) sm:rounded-phone sm:bg-ink sm:p-2 sm:shadow-xl sm:shadow-ink/15">
        <div
          className={cn(
            "relative flex flex-col overflow-hidden bg-ground",
            "h-[min(844px,calc(100dvh-32px))] w-full rounded-card border border-line",
            "sm:h-[844px] sm:w-[390px] sm:rounded-phone-inner sm:border-0",
          )}
        >
          {children}
        </div>
      </div>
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
