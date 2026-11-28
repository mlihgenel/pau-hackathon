// POST /api/parse {userId, text} → "Şunu anladım" önizlemesi. KAYDETMEZ; onaydan sonra istemci /api/status'a gönderir.
// Not: next.config'de cacheComponents açık olduğu için `dynamic`/`runtime` segment ayarları kullanılamaz (Next 16).
import { z } from "zod";
import { getState } from "@/lib/store";
import { parseStatusText, PARSE_UNAVAILABLE } from "@/lib/parse";
import { llmConfigured } from "@/lib/llm";

const Body = z.object({
  userId: z.string().min(1),
  text: z.string().trim().min(1).max(1000),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json(
      { ok: false, error: `Geçersiz istek: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` },
      { status: 400 },
    );
  const s = getState();
  const { userId, text } = parsed.data;
  if (!s.users.some((u) => u.id === userId))
    return Response.json({ ok: false, error: `Kullanıcı bulunamadı: ${userId}` }, { status: 400 });
  if (!llmConfigured() || !s.settings.llmEnabled)
    return Response.json({ ok: false, error: PARSE_UNAVAILABLE }, { status: 503 });

  const r = await parseStatusText(s, userId, text);
  if (!r.ok) return Response.json({ ok: false, error: r.error }, { status: r.unavailable ? 503 : 422 });
  return Response.json(r);
}
