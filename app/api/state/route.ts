// GET /api/state → Snapshot. ?view=staff → gizlilik süzgecinden geçmiş personel görünümü.
// Not: next.config'de cacheComponents açık; bu yüzden `dynamic`/`runtime` segment ayarları kullanılamaz.
// İsteğe bağlı çalışmayı connection() garanti eder.
import { connection } from "next/server";
import { getState } from "@/lib/store";
import { buildSnapshot, buildStaffSnapshot } from "@/lib/snapshot";

export async function GET(req: Request) {
  await connection();
  const view = new URL(req.url).searchParams.get("view");
  const s = getState();
  const snap = view === "staff" ? buildStaffSnapshot(s) : buildSnapshot(s);
  return Response.json(snap, { headers: { "cache-control": "no-store" } });
}
