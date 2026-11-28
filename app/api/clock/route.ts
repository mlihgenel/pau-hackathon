// POST /api/clock → {action:"advance", minutes} | {action:"set", time:"HH:MM"} (yalnızca ileri)
import { z } from "zod";
import { emit } from "@/lib/events";
import { advanceTo } from "@/lib/clock";
import { getState } from "@/lib/store";
import { at, dayIndex, fmtHHMM } from "@/lib/time";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("advance"), minutes: z.number().int().min(1).max(1440) }),
  z.object({ action: z.literal("set"), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Saat 'HH:MM' olmalı") }),
]);

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ ok: false, error: `Geçersiz istek: ${parsed.error.issues.map((i) => i.message).join("; ")}` }, { status: 400 });
  const s = getState();
  const b = parsed.data;
  const t1 = b.action === "advance" ? s.simNow + b.minutes : at(dayIndex(s.simNow), b.time);
  if (t1 <= s.simNow)
    return Response.json(
      { ok: false, error: `Saat yalnızca ileri alınabilir (şu an ${fmtHHMM(s.simNow)}). Geri gitmek için Sıfırla.` },
      { status: 400 },
    );
  const r = advanceTo(s, t1);
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: 400 });
  for (const e of r.events) emit(e);
  return Response.json({ ok: true, simNow: s.simNow, events: r.events, systemActions: r.systemActions });
}
