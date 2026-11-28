// POST /api/tasks/[id] → {action: "start"|"done"|"occupied"|"blocked", staffId}
import { z } from "zod";
import { emit } from "@/lib/events";
import { getState } from "@/lib/store";
import { transition } from "@/lib/tasks";

const Body = z.object({
  action: z.enum(["start", "done", "occupied", "blocked"]),
  staffId: z.string().min(1),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ ok: false, error: `Geçersiz istek: ${parsed.error.issues.map((i) => i.message).join("; ")}` }, { status: 400 });
  const s = getState();
  const r = transition(s, decodeURIComponent(id), parsed.data.action, parsed.data.staffId, s.simNow);
  if (!r.ok) return Response.json({ ok: false, code: r.code, error: r.message }, { status: 409 });
  if (r.event) emit(r.event);
  return Response.json({ ok: true, task: r.task, message: r.message });
}
