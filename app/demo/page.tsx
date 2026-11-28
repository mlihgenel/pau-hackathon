"use client";
import { useState } from "react";
import { AcademicPanel } from "@/components/AcademicPanel";
import { AdminPanelCompact } from "@/components/AdminPanel";
import { ClockBar } from "@/components/ClockBar";
import { PhoneFrame } from "@/components/PhoneFrame";
import { SnapshotGate } from "@/components/SnapshotGate";
import { StaffPanel } from "@/components/StaffPanel";
import { roomCode, shortName, useSnapshot, usersByRole } from "@/lib/client";
import { cn } from "@/lib/utils";

export default function DemoPage() {
  const { data: snap, error } = useSnapshot();
  const [academicId, setAcademicId] = useState("u-ayse");
  const [staffId, setStaffId] = useState<string | undefined>(undefined);

  const academics = usersByRole(snap, "academic");
  const staff = usersByRole(snap, "staff");
  const selStaff = staff.find((u) => u.id === staffId) ?? staff[0];

  return (
    <main className="flex min-h-screen flex-col bg-ground-demo text-ink">
      <ClockBar snap={snap} offline={!!error} />
      <div className="flex flex-1 flex-wrap items-start justify-center gap-7 px-6 py-5">
        <div className="flex flex-col items-center gap-2.5">
          <label className="flex h-11 items-center gap-2 text-sm font-semibold">
            <span className="font-medium text-subtle">Akademisyen ·</span>
            <select
              value={academicId}
              onChange={(e) => setAcademicId(e.target.value)}
              className="h-11 max-w-[260px] rounded-tile border border-line-strong bg-white px-2.5 text-sm font-semibold"
            >
              {academics.length === 0 && <option value="u-ayse">Dr. Ayşe</option>}
              {academics.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                  {u.roomIds[0] ? `, ${roomCode(snap, u.roomIds[0])}` : ""}
                </option>
              ))}
            </select>
          </label>
          <PhoneFrame label="Akademisyen telefonu">
            <SnapshotGate snap={snap} error={error}>
              {(s) => <AcademicPanel snap={s} userId={academicId} />}
            </SnapshotGate>
          </PhoneFrame>
        </div>

        <div className="flex flex-col items-center gap-2.5">
          <div className="flex h-11 items-center gap-2 text-sm font-semibold">
            <span className="font-medium text-subtle">Personel ·</span>
            <div role="group" aria-label="Personel seç" className="flex gap-1 rounded-tile bg-line p-1">
              {staff.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  aria-pressed={selStaff?.id === u.id}
                  onClick={() => setStaffId(u.id)}
                  className={cn(
                    "h-9 min-w-11 rounded-lg px-3 text-sm",
                    selStaff?.id === u.id ? "bg-white font-bold shadow-sm" : "font-medium text-subtle-strong",
                  )}
                >
                  {shortName(u.name)}
                </button>
              ))}
            </div>
            {selStaff?.floor && <span className="font-medium text-subtle">Kat {selStaff.floor}</span>}
          </div>
          <PhoneFrame label="Personel telefonu">
            <SnapshotGate snap={snap} error={error}>
              {(s) => <StaffPanel snap={s} staffId={selStaff?.id} />}
            </SnapshotGate>
          </PhoneFrame>
        </div>

        <div className="flex min-w-0 max-w-[1040px] flex-[1_1_440px] flex-col gap-2.5">
          <span className="flex h-11 items-center text-sm font-semibold">
            <span className="mr-1 font-medium text-subtle">Yönetici ·</span> canlı görünüm
          </span>
          <SnapshotGate snap={snap} error={error} className="h-[860px] rounded-[20px] bg-white">
            {(s) => <AdminPanelCompact snap={s} />}
          </SnapshotGate>
        </div>
      </div>
    </main>
  );
}
