// POST /api/agent/run → ajanı elle tetikler (debounce üzerinden).
import { emit } from "@/lib/events";
import { getState } from "@/lib/store";

export async function POST() {
  const s = getState();
  emit({ type: "manual", at: s.simNow, text: "Ajan elle tetiklendi" });
  return Response.json({ ok: true });
}
