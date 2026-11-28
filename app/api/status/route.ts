// POST /api/status → hocanın manuel durumları (+ personele not) ya da {userId, clear:true}
import { z } from "zod";
import { emit } from "@/lib/events";
import { getState, nextId } from "@/lib/store";
import { revalidateOpenTasks, syncPlannedTasks } from "@/lib/tasks";
import { endOfDay } from "@/lib/time";
import type { StatusOverride } from "@/lib/types";

const Item = z
  .object({
    status: z.enum(["DND", "CLEAN_OK", "SKIP"]),
    from: z.number().int(),
    until: z.number().int(),
  })
  .refine((i) => i.until > i.from, { message: "until, from'dan büyük olmalı" });

const Note = z.object({
  text: z.string().trim().min(1).max(500),
  taskType: z.enum(["light", "normal", "deep"]).nullable().optional(),
  urgent: z.boolean().optional(),
});

const SetBody = z.object({
  userId: z.string().min(1),
  source: z.enum(["button", "nl", "qr"]).default("button"),
  items: z.array(Item).default([]),
  note: Note.nullable().optional(),
});
const ClearBody = z.object({ userId: z.string().min(1), clear: z.literal(true) });

export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const s = getState();
  const t = s.simNow;

  const clear = ClearBody.safeParse(raw);
  if (clear.success) {
    const user = s.users.find((u) => u.id === clear.data.userId);
    if (!user) return Response.json({ ok: false, error: `Kullanıcı bulunamadı: ${clear.data.userId}` }, { status: 400 });
    s.overrides = s.overrides.filter((o) => !(o.userId === user.id && o.until > t));
    s.notes = s.notes.filter((n) => !(n.userId === user.id && n.until > t));
    const sys = [...syncPlannedTasks(s, t), ...revalidateOpenTasks(s, t)];
    emit({ type: "status_changed", at: t, text: withSys(`${user.name} durumunu sıfırladı`, sys) });
    return Response.json({ ok: true, systemActions: sys });
  }

  const parsed = SetBody.safeParse(raw);
  if (!parsed.success)
    return Response.json({ ok: false, error: `Geçersiz istek: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` }, { status: 400 });
  const b = parsed.data;
  const user = s.users.find((u) => u.id === b.userId);
  if (!user) return Response.json({ ok: false, error: `Kullanıcı bulunamadı: ${b.userId}` }, { status: 400 });
  if (b.items.length === 0 && !b.note) return Response.json({ ok: false, error: "En az bir durum ya da not gerekli" }, { status: 400 });

  // Yeni durumların tamamen kapsadığı eski override'ları sil.
  s.overrides = s.overrides.filter(
    (o) => !(o.userId === user.id && b.items.some((i) => i.from <= o.from && o.until <= i.until)),
  );
  for (const i of b.items) {
    const o: StatusOverride = { id: nextId(s, "o"), userId: user.id, status: i.status, from: i.from, until: i.until, source: b.source, createdAt: t };
    s.overrides.push(o);
  }

  if (b.note) {
    const roomId = user.roomIds.find((rid) => s.rooms.find((r) => r.id === rid)?.type === "office") ?? user.roomIds[0];
    if (roomId) {
      const until = b.items.length ? Math.max(...b.items.map((i) => i.until)) : endOfDay(t);
      s.notes.push({
        id: nextId(s, "note"),
        userId: user.id,
        roomId,
        text: b.note.text,
        from: t,
        until: Math.max(until, t + 1),
        taskType: b.note.taskType ?? null,
        urgent: b.note.urgent ?? false,
      });
    }
  }

  const sys = [...syncPlannedTasks(s, t), ...revalidateOpenTasks(s, t)];
  emit({ type: "status_changed", at: t, text: withSys(`${user.name} durumunu güncelledi`, sys) });
  return Response.json({ ok: true, systemActions: sys });
}

function withSys(text: string, sys: string[]) {
  return sys.length ? `${text} (${sys.join("; ")})` : text;
}
