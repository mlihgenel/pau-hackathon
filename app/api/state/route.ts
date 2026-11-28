// GET /api/state → Snapshot
// Not: next.config'de cacheComponents açık; bu yüzden `dynamic`/`runtime` segment ayarları kullanılamaz.
// İsteğe bağlı çalışmayı connection() garanti eder.
import { connection } from "next/server";
import { getState } from "@/lib/store";
import { buildSnapshot } from "@/lib/snapshot";

export async function GET() {
  await connection();
  return Response.json(buildSnapshot(getState()), { headers: { "cache-control": "no-store" } });
}
