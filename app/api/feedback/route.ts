// POST /api/feedback → {userId, roomId?, taskId?, positive, comment?}
// Hocanın temizlik sonrası 👍/👎 geri bildirimi. Olumsuzsa yöneticiye bildirim + ajan olayı, oda yeniden kirli sayılır.
import { z } from "zod";
import { emit } from "@/lib/events";
import { getState, persistSoon } from "@/lib/store";
import { recordFeedback } from "@/lib/tasks";

const Body = z.object({
  userId: z.string().min(1),
  roomId: z.string().min(1).nullable().optional(),
  taskId: z.string().min(1).nullable().optional(),
  positive: z.boolean(),
  comment: z.string().max(500).nullable().optional(),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json(
      { ok: false, error: `Geçersiz istek: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` },
      { status: 400 },
    );
  const r = recordFeedback(getState(), parsed.data);
  if (!r.ok) return Response.json({ ok: false, code: r.code, error: r.message }, { status: r.code === "NOT_FOUND" ? 404 : 400 });
  if (r.event) emit(r.event);
  else persistSoon(); // olaysız mutasyon (ör. olumlu geri bildirim) de kalıcı olsun
  return Response.json({ ok: true, feedback: r.feedback, event: r.event ?? null, message: r.message });
}
