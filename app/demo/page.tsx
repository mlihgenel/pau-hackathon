"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AcademicPanel } from "@/components/AcademicPanel";
import { AdminPanelCompact } from "@/components/AdminPanel";
import { ClockBar } from "@/components/ClockBar";
import { PHONE_FRAME_H, PHONE_FRAME_W, PhoneFrame } from "@/components/PhoneFrame";
import { SnapshotGate } from "@/components/SnapshotGate";
import { StaffPanel } from "@/components/StaffPanel";
import { roomCode, shortName, useSnapshot, usersByRole } from "@/lib/client";
import { cn } from "@/lib/utils";

/** Sahne ölçüleri (px): dış dolgu, sütun arası, sütun başlığı (44) + başlık-telefon arası (8) */
const PAD_X = 20;
const PAD_Y = 16;
const GAP = 20;
const LABEL_H = 52;
const MIN_SCALE = 0.55;
/** xl (1280) ve üstü: iki telefon + yönetici yan yana, telefonlar ekran yüksekliğine sığdırılır */
const DESKTOP_W = 1280;
/** sm (640) altı: telefon çerçevesi yok */
const MOBILE_W = 640;

/** Seçici için unvansız ad: "Dr. Öğr. Üyesi Ayşe Yıldırım" → "Ayşe Yıldırım" (tam ad option title'ında) */
function plainName(name: string): string {
  const parts = name.split(/\s+/).filter((p) => p && !/^(prof\.?|doç\.?|dr\.?|öğr\.?|gör\.?|arş\.?|üyesi)$/i.test(p));
  return parts.length ? parts.join(" ") : name;
}

/** 390×844 mantıksal ekranı koruyarak telefonların görünür alana sığması için ölçek */
function useFitScale() {
  const barRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    function fit() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w < MOBILE_W) return setScale(1);
      const bar = barRef.current?.offsetHeight ?? 72;
      const byH = (h - bar - 2 * PAD_Y - LABEL_H) / PHONE_FRAME_H;
      // Dar masaüstü/tablet: iki telefon yan yana sığmalı (yönetici altta)
      const byW = w >= DESKTOP_W ? Infinity : (w - 2 * PAD_X - GAP) / 2 / PHONE_FRAME_W;
      const s = Math.max(MIN_SCALE, Math.min(1, byH, byW));
      setScale(Math.floor(s * 1000) / 1000);
    }
    const ro = new ResizeObserver(fit); // ilk gözlemde de tetiklenir
    if (barRef.current) ro.observe(barRef.current);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);
  return { barRef, scale };
}

export default function DemoPage() {
  const { data: snap, error } = useSnapshot();
  const [academicId, setAcademicId] = useState("u-ayse");
  const [staffId, setStaffId] = useState<string | undefined>(undefined);
  const { barRef, scale } = useFitScale();

  const academics = usersByRole(snap, "academic");
  const staff = usersByRole(snap, "staff");
  const selStaff = staff.find((u) => u.id === staffId) ?? staff[0];

  return (
    <main className="flex min-h-dvh flex-col bg-ground-demo text-ink" style={{ "--phone-s": scale } as CSSProperties}>
      <div ref={barRef}>
        <ClockBar snap={snap} offline={!!error} />
      </div>
      <div className="flex flex-1 flex-col items-stretch gap-6 px-3 py-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-center sm:gap-5 sm:px-5 xl:flex-nowrap">
        <div className="flex min-w-0 flex-col items-center gap-2 sm:w-[calc(406px*var(--phone-s))] sm:shrink-0">
          <label className="flex h-11 w-full min-w-0 items-center justify-center gap-2 text-sm font-semibold">
            <span className="shrink-0 font-medium text-subtle">Akademisyen ·</span>
            <select
              value={academicId}
              onChange={(e) => setAcademicId(e.target.value)}
              className="h-11 min-w-0 max-w-[260px] flex-1 truncate rounded-tile border border-line-strong bg-white px-2.5 text-sm font-semibold"
            >
              {academics.length === 0 && <option value="u-ayse">Dr. Ayşe</option>}
              {academics.map((u) => (
                <option key={u.id} value={u.id} title={u.name}>
                  {plainName(u.name)}
                  {u.roomIds[0] ? ` · ${roomCode(snap, u.roomIds[0])}` : ""}
                </option>
              ))}
            </select>
          </label>
          <PhoneFrame label="Akademisyen telefonu" scale={scale}>
            <SnapshotGate snap={snap} error={error}>
              {(s) => <AcademicPanel snap={s} userId={academicId} />}
            </SnapshotGate>
          </PhoneFrame>
        </div>

        <div className="flex min-w-0 flex-col items-center gap-2 sm:w-[calc(406px*var(--phone-s))] sm:shrink-0">
          <div className="flex min-h-11 min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm font-semibold">
            <span className="shrink-0 font-medium text-subtle">Personel ·</span>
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
            {selStaff?.floor && <span className="shrink-0 font-medium text-subtle">Kat {selStaff.floor}</span>}
          </div>
          <PhoneFrame label="Personel telefonu" scale={scale}>
            <SnapshotGate snap={snap} error={error}>
              {(s) => <StaffPanel snap={s} staffId={selStaff?.id} />}
            </SnapshotGate>
          </PhoneFrame>
        </div>

        <div className="flex min-w-0 flex-col gap-2 sm:basis-full xl:max-w-[1040px] xl:flex-1 xl:basis-0">
          <span className="flex h-11 items-center text-sm font-semibold">
            <span className="mr-1 font-medium text-subtle">Yönetici ·</span> canlı görünüm
          </span>
          {/* Masaüstünde telefon çerçeveleriyle aynı yükseklik; içerik kendi içinde kayar */}
          <div className="min-h-0 xl:h-[calc(860px*var(--phone-s))]">
            <SnapshotGate snap={snap} error={error} className="h-full min-h-[420px] rounded-[20px] bg-white">
              {(s) => <AdminPanelCompact snap={s} />}
            </SnapshotGate>
          </div>
        </div>
      </div>
    </main>
  );
}
