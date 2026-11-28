"use client";
import { useState } from "react";
import { SnapshotGate } from "@/components/SnapshotGate";
import { StaffPanel } from "@/components/StaffPanel";
import { shortName, useSnapshot, usersByRole } from "@/lib/client";
import { cn } from "@/lib/utils";

/** Tek başına mobil rota. Üstte küçük personel seçici (giriş yok, demo). */
export default function PersonelPage() {
  const { data: snap, error } = useSnapshot("staff");
  const [staffId, setStaffId] = useState<string | undefined>(undefined);
  const staff = usersByRole(snap, "staff");
  const sel = staff.find((u) => u.id === staffId) ?? staff[0];
  return (
    <main className="flex min-h-dvh justify-center bg-ground">
      <div className="flex h-dvh w-full max-w-[430px] flex-col">
        {staff.length > 1 && (
          <div role="group" aria-label="Personel seç" className="flex shrink-0 gap-1 border-b border-line bg-white p-1.5">
            {staff.map((u) => (
              <button
                key={u.id}
                type="button"
                aria-pressed={sel?.id === u.id}
                onClick={() => setStaffId(u.id)}
                className={cn("h-11 flex-1 rounded-lg text-sm", sel?.id === u.id ? "bg-ink font-bold text-white" : "font-medium text-subtle-strong")}
              >
                {shortName(u.name)}
              </button>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1">
          <SnapshotGate snap={snap} error={error}>
            {(s) => <StaffPanel snap={s} staffId={sel?.id} />}
          </SnapshotGate>
        </div>
      </div>
    </main>
  );
}
