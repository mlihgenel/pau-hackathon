"use client";
import { AcademicPanel } from "@/components/AcademicPanel";
import { SnapshotGate } from "@/components/SnapshotGate";
import { useSnapshot } from "@/lib/client";

/** Tek başına mobil rota: tam ekran (en fazla 390 px genişlik, telefon yüksekliği) */
export default function AkademisyenPage() {
  const { data: snap, error } = useSnapshot();
  return (
    <main className="flex min-h-dvh justify-center bg-ground">
      <div className="flex h-dvh w-full max-w-[430px] flex-col">
        <SnapshotGate snap={snap} error={error}>
          {(s) => <AcademicPanel snap={s} />}
        </SnapshotGate>
      </div>
    </main>
  );
}
