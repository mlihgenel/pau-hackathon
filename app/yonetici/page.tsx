"use client";
import { AdminPanel } from "@/components/AdminPanel";
import { SnapshotGate } from "@/components/SnapshotGate";
import { useSnapshot } from "@/lib/client";

export default function YoneticiPage() {
  const { data: snap, error } = useSnapshot();
  return (
    <main className="min-h-screen bg-ground px-3 pb-16 pt-4 sm:px-5 sm:pb-12 sm:pt-6">
      <SnapshotGate snap={snap} error={error} className="mx-auto max-w-[1360px]">
        {(s) => <AdminPanel snap={s} />}
      </SnapshotGate>
    </main>
  );
}
