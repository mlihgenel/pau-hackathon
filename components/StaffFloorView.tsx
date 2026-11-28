"use client";
import { useState } from "react";
import { byPos } from "@/components/FloorGrid";
import { Avatar, Legend, SectionLabel } from "@/components/Primitives";
import { RoomTile } from "@/components/RoomTile";
import { teamText } from "@/components/TeamStrip";
import { shortName } from "@/lib/client";
import { LEGEND } from "@/lib/status";
import { fmtHHMM } from "@/lib/time";
import type { Snapshot, User } from "@/lib/types";
import { cn } from "@/lib/utils";

const STAFF_LEGEND = LEGEND.filter((l) => l.v !== "skip");

/** P4 · Kat görünümü (gizlilik: yalnızca durum/pencere, gerekçe ve hoca bilgisi yok) */
export function StaffFloorView({ snap, me }: { snap: Snapshot; me: User }) {
  const [floor, setFloor] = useState<1 | 2>(me.floor ?? 1);
  const rooms = snap.rooms.filter((r) => r.floor === floor).sort(byPos);
  const offices = rooms.filter((r) => r.type === "office");
  const classes = rooms.filter((r) => r.type === "classroom");

  // Diğer kattaki arkadaşlar: personelin katı ya da görevdeki odanın katı
  const other = (snap.team ?? []).filter((m) => {
    if (m.staffId === me.id) return false;
    const u = snap.users.find((x) => x.id === m.staffId);
    const busyFloor = m.roomCode ? snap.rooms.find((r) => r.code === m.roomCode)?.floor : undefined;
    return (busyFloor ?? u?.floor) !== floor;
  });

  return (
    <>
      <div className="flex flex-col gap-2.5 @2xl:flex-row @2xl:items-center @2xl:justify-between @2xl:gap-4">
        <div className="flex items-center justify-between gap-3 @2xl:justify-start">
          <span className="font-display text-2xl font-bold @2xl:text-[28px] @2xl:leading-9">Kat görünümü</span>
          <span className="text-[13px] text-subtle @2xl:text-sm">{fmtHHMM(snap.simNow)} · canlı</span>
        </div>
        <div role="tablist" aria-label="Kat seç" className="grid grid-cols-2 gap-1 rounded-tile bg-line p-1 @2xl:w-64">
          {([1, 2] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={floor === f}
              onClick={() => setFloor(f)}
              className={cn(
                "h-11 rounded-[9px] text-[15px]",
                floor === f ? "bg-white font-bold text-ink shadow-sm" : "font-medium text-subtle-strong",
              )}
            >
              Kat {f}
            </button>
          ))}
        </div>
      </div>

      <SectionLabel className="mt-0.5">Ofisler</SectionLabel>
      <div className="grid grid-cols-3 gap-2 @min-[380px]:grid-cols-4 @2xl:grid-cols-[repeat(auto-fill,minmax(120px,1fr))] @2xl:gap-3">
        {offices.map((r) => (
          <RoomTile key={r.id} room={r} snap={snap} audience="staff" selfStaffId={me.id} size="phone" />
        ))}
      </div>
      {classes.length > 0 && (
        <>
          <SectionLabel className="mt-0.5">Sınıflar</SectionLabel>
          <div className="grid grid-cols-3 gap-2 @2xl:grid-cols-[repeat(auto-fill,minmax(160px,1fr))] @2xl:gap-3">
            {classes.map((r) => (
              <RoomTile key={r.id} room={r} snap={snap} audience="staff" selfStaffId={me.id} size="phone" />
            ))}
          </div>
        </>
      )}
      <Legend items={STAFF_LEGEND} className="mt-0.5" />
      <div className="flex-1 @2xl:hidden" />
      {other.length > 0 && (
        <div className="flex items-center gap-2.5 rounded-btn border border-line bg-white px-3 py-2.5 text-[13px] @2xl:mt-2 @2xl:self-start">
          <Avatar text={shortName(other[0].name)[0] ?? "?"} size={26} />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <b>Kat {floor === 1 ? 2 : 1}:</b> {other.map((m) => teamText(m)).join(" · ")}
          </span>
        </div>
      )}
    </>
  );
}
