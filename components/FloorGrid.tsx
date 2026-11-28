"use client";
import { RoomTile } from "@/components/RoomTile";
import { SectionLabel } from "@/components/Primitives";
import type { Audience } from "@/lib/status";
import type { RoomView, Snapshot } from "@/lib/types";

const byPos = (a: RoomView, b: RoomView) =>
  (a.type === b.type ? 0 : a.type === "office" ? -1 : 1) || a.y - b.y || a.x - b.x || a.code.localeCompare(b.code, "tr");

/** Yönetici kat planı: her kat için etiket + ofis ve sınıflar aynı ızgarada */
export function FloorGrid({
  snap,
  audience,
  floors = [1, 2],
  minTile = 104,
  size = "admin",
}: {
  snap: Snapshot;
  audience: Audience;
  floors?: (1 | 2)[];
  minTile?: number;
  size?: "admin" | "mini";
}) {
  return (
    <div className="flex flex-col gap-3">
      {floors.map((f) => {
        const rooms = snap.rooms.filter((r) => r.floor === f).sort(byPos);
        return (
          <div key={f} className="flex flex-col gap-2">
            <SectionLabel>Kat {f}</SectionLabel>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${minTile}px, 1fr))` }}>
              {rooms.map((r) => (
                <RoomTile key={r.id} room={r} snap={snap} audience={audience} size={size} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export { byPos };
