// GET/POST /api/settings → Partial<Settings> günceller.
import { connection } from "next/server";
import { z } from "zod";
import { getState, persistSoon } from "@/lib/store";

const Body = z
  .object({
    llmEnabled: z.boolean(),
    agentMode: z.enum(["tools", "single"]),
    autoCompleteOnJump: z.boolean(),
  })
  .partial()
  .strict();

export async function GET() {
  await connection();
  return Response.json({ ok: true, settings: getState().settings });
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ ok: false, error: `Geçersiz ayar: ${parsed.error.issues.map((i) => i.message).join("; ")}` }, { status: 400 });
  const s = getState();
  Object.assign(s.settings, parsed.data);
  persistSoon();
  return Response.json({ ok: true, settings: s.settings });
}
