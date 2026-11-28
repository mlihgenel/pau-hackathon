"use client";
import { AdminPanel } from "@/components/AdminPanel";
import { SnapshotGate } from "@/components/SnapshotGate";
import { useSnapshot } from "@/lib/client";

export default function YoneticiPage() {
  const { data: snap, error } = useSnapshot();
  return (
    <main className="min-h-screen bg-ground px-5 pb-12 pt-6">
      <SnapshotGate snap={snap} error={error} className="mx-auto max-w-[1360px]">
        {(s) => <AdminPanel snap={s} />}
      </SnapshotGate>
    </main>
  );
}
