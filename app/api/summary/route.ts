// POST /api/summary → yönetici günlük özeti {ok, summary:{baslik, ozet, oneriler[]}, metrics, mode, verified}.
import { getState } from "@/lib/store";
import { generateSummary } from "@/lib/summary";

export async function POST() {
  const r = await generateSummary(getState());
  return Response.json(r);
}
