// POST /api/reset → durumu seed'den yeniden kurar (saat 08:45). Olay yayılmaz.
import { resetState } from "@/lib/store";

export async function POST() {
  try {
    const s = resetState();
    return Response.json({ ok: true, simNow: s.simNow });
  } catch (e) {
    return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
