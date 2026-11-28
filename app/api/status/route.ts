// POST /api/status → hocanın manuel durumları (+ personele not) ya da {userId, clear:true}
import { z } from "zod";
import { emit } from "@/lib/events";
import { getState } from "@/lib/store";
import { applyStatus } from "@/lib/tasks";

const Item = z
  .object({
    status: z.enum(["DND", "CLEAN_OK", "SKIP"]),
    from: z.number().int(),
    until: z.number().int(),
  })
  .refine((i) => i.until > i.from, { message: "until, from'dan büyük olmalı" });

// Metin boş olabilir: acil işareti ya da görev tipi tek başına da bilgi taşır (applyStatus denetler).
const Note = z.object({
  text: z.string().max(500).default(""),
  taskType: z.enum(["light", "normal", "deep"]).nullable().optional(),
  urgent: z.boolean().optional(),
});

const SetBody = z.object({
  userId: z.string().min(1),
  source: z.enum(["button", "nl", "qr"]).default("button"),
  items: z.array(Item).max(20).default([]),
  note: Note.nullable().optional(),
});
const ClearBody = z.object({ userId: z.string().min(1), clear: z.literal(true) });

const bad = (error: string) => Response.json({ ok: false, error }, { status: 400 });

export async function POST(req: Request) {
  const raw: unknown = await req.json().catch(() => null);
  const s = getState();

  const r0 = raw as { clear?: unknown; items?: unknown; note?: unknown } | null;
  if (r0 && r0.clear === true && ((Array.isArray(r0.items) && r0.items.length > 0) || r0.note))
    return bad("İstek ya clear ya items içermeli; ikisi birden olamaz");

  const clear = ClearBody.safeParse(raw);
  let r: ReturnType<typeof applyStatus>;
  if (clear.success) r = applyStatus(s, { userId: clear.data.userId, clear: true });
  else {
    const parsed = SetBody.safeParse(raw);
    if (!parsed.success)
      return bad(`Geçersiz istek: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    r = applyStatus(s, parsed.data);
  }
  if (!r.ok) return bad(r.error);
  emit(r.event);
  return Response.json({ ok: true, systemActions: r.systemActions });
}
