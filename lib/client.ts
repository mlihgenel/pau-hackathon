"use client";
// İstemci veri katmanı: tek kaynak GET /api/state (Snapshot), mutasyonlar post() ile.
import useSWR, { mutate as globalMutate } from "swr";
import type { RoomView, SimTime, Snapshot, User } from "@/lib/types";

export const STATE_KEY = "/api/state";

export async function fetcher<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** view="staff": sunucu gerekçe/isim/not/ders ayıklanmış snapshot verir (gizlilik). */
export function useSnapshot(view?: "staff") {
  return useSWR<Snapshot>(view ? `${STATE_KEY}?view=${view}` : STATE_KEY, fetcher, {
    refreshInterval: 2000,
    revalidateOnFocus: false,
    keepPreviousData: true,
    shouldRetryOnError: true,
    errorRetryInterval: 2000,
  });
}

/** Snapshot'ı hemen yeniden çek (2 sn beklemeden). */
export function refreshSnapshot() {
  return globalMutate((key) => typeof key === "string" && key.startsWith(STATE_KEY));
}

export type PostResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string; data?: unknown };

/** JSON POST; asla throw etmez. Başarıda ve hatada snapshot yeniden çekilir. */
export async function post<T = Record<string, unknown>>(
  path: string,
  body?: unknown,
  opts: { revalidate?: boolean } = {},
): Promise<PostResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? "{}" : JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, error: "Sunucuya bağlanılamadı" };
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (opts.revalidate !== false) void refreshSnapshot();
  const d = (data ?? {}) as { ok?: boolean; error?: unknown };
  if (!res.ok || d.ok === false) {
    const error =
      typeof d.error === "string" && d.error
        ? d.error
        : res.status === 404
          ? "Uç nokta bulunamadı (sunucu hazır değil)"
          : `İstek başarısız (HTTP ${res.status})`;
    return { ok: false, status: res.status, error, data };
  }
  return { ok: true, status: res.status, data: data as T };
}

// ---------------------------------------------------------------- Yardımcılar

export function userName(snap: Snapshot | undefined, id: string | null | undefined): string {
  if (!id) return "";
  return snap?.users.find((u) => u.id === id)?.name ?? id;
}

/** "Dr. Ayşe Yılmaz" → "Ayşe" gibi kısa ad (unvanlar atlanır). */
export function shortName(name: string): string {
  const parts = name
    .split(/\s+/)
    .filter((p) => p && !/^(prof\.?|doç\.?|dr\.?|öğr\.?|gör\.?|arş\.?|üyesi)$/i.test(p));
  return parts[0] ?? name;
}

export function usersByRole(snap: Snapshot | undefined, role: User["role"]): User[] {
  return snap?.users.filter((u) => u.role === role) ?? [];
}

export function roomById(snap: Snapshot | undefined, id: string | null | undefined): RoomView | undefined {
  if (!id || !snap) return undefined;
  return snap.rooms.find((r) => r.id === id) ?? snap.rooms.find((r) => r.code === id);
}

export function roomCode(snap: Snapshot | undefined, id: string | null | undefined): string {
  return roomById(snap, id)?.code ?? id ?? "?";
}

export const isValidTime = (t: SimTime | null | undefined): t is SimTime =>
  typeof t === "number" && Number.isFinite(t);

// ---------------------------------------------------------------- Türkçe saat ekleri

const ONES = ["", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz"];
const TENS = ["", "on", "yirmi", "otuz", "kırk", "elli"];

/** Saatin okunuşundaki son sözcük: 11:30 → "otuz", 15:00 → "beş", 12:00 → "iki". */
function lastWord(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const n = m > 0 ? m : h;
  if (n === 0) return "sıfır";
  return n % 10 !== 0 ? ONES[n % 10] : TENS[Math.floor(n / 10)];
}

type Case = "dat" | "loc" | "abl";
/** Türkçe hâl eki: dat "11:30'a" · loc "15:00'te" · abl "10:58'den". */
export function sfx(hhmm: string, c: Case): string {
  const w = lastWord(hhmm);
  const vowels = [...w].filter((ch) => "aeıioöuü".includes(ch));
  const back = "aıou".includes(vowels[vowels.length - 1] ?? "e");
  const endsVowel = "aeıioöuü".includes(w[w.length - 1]);
  const hard = "fstkçşhp".includes(w[w.length - 1]);
  const a = back ? "a" : "e";
  if (c === "dat") return `${hhmm}'${endsVowel ? "y" : ""}${a}`;
  const d = hard ? "t" : "d";
  return c === "loc" ? `${hhmm}'${d}${a}` : `${hhmm}'${d}${a}n`;
}

/** "11:30'a kadar" */
export const untilTR = (hhmm: string) => `${sfx(hhmm, "dat")} kadar`;
/** Geriye kalan dakika: "53 dk" / "1 sa 32 dk" */
export function fmtDur(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} dk`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} sa ${m % 60} dk` : `${h} sa`;
}
/** "Dr. Öğr. Üyesi Ayşe Yıldırım" → "AY" */
export function initials(name: string): string {
  const parts = name
    .split(/\s+/)
    .filter((p) => p && !/^(prof\.?|doç\.?|dr\.?|öğr\.?|gör\.?|arş\.?|üyesi)$/i.test(p));
  return (parts.slice(0, 2).map((p) => p[0]).join("") || name[0] || "?").toLocaleUpperCase("tr");
}
