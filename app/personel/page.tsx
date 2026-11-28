"use client";
import { useState } from "react";
import { SnapshotGate } from "@/components/SnapshotGate";
import { StaffPanel } from "@/components/StaffPanel";
import { shortName, useSnapshot, usersByRole } from "@/lib/client";
import { cn } from "@/lib/utils";

/**
 * Personel rotası (giriş yok, demo). Telefonda tam ekran (dvh), masaüstünde tam genişlik web düzeni.
 * Personel seçici panelin üst çubuğuna verilir: dar düzende tam genişlik şerit, geniş düzende segmentli kontrol.
 */
export default function PersonelPage() {
  const { data: snap, error } = useSnapshot("staff");
  const [staffId, setStaffId] = useState<string | undefined>(undefined);
  const staff = usersByRole(snap, "staff");
  const sel = staff.find((u) => u.id === staffId) ?? staff[0];

  const picker =
    staff.length > 1 ? (
      <div role="group" aria-label="Personel seç" className="flex w-full gap-1 @2xl:w-auto @2xl:rounded-tile @2xl:bg-line @2xl:p-1">
        {staff.map((u) => {
          const on = sel?.id === u.id;
          return (
            <button
              key={u.id}
              type="button"
              aria-pressed={on}
              onClick={() => setStaffId(u.id)}
              className={cn(
                "h-11 min-w-0 flex-1 truncate rounded-lg px-3 text-sm @2xl:h-9 @2xl:flex-none @2xl:rounded-[9px] @2xl:px-4",
                on ? "bg-ink font-bold text-white @2xl:bg-white @2xl:text-ink @2xl:shadow-sm" : "font-medium text-subtle-strong",
              )}
            >
              {shortName(u.name)}
            </button>
          );
        })}
      </div>
    ) : undefined;

  return (
    <main className="h-dvh overflow-hidden bg-ground">
      <SnapshotGate snap={snap} error={error} className="mx-auto max-w-[1200px]">
        {(s) => <StaffPanel snap={s} staffId={sel?.id} picker={picker} />}
      </SnapshotGate>
    </main>
  );
}
