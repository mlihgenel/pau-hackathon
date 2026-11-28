// data/seed.json → AppState. Zod ile biçim, ardından referans bütünlüğü denetimi.
import { z } from "zod";
import seed from "../data/seed.json";
import type { AppState, Room, StatusOverride, User } from "./types";
import { at, START_TIME } from "./time";

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Saat 'HH:MM' biçiminde olmalı");
const Floor = z.union([z.literal(1), z.literal(2)]);

export const SeedSchema = z.object({
  rooms: z.array(
    z.object({
      id: z.string().min(1),
      code: z.string().min(1),
      type: z.enum(["office", "classroom"]),
      floor: Floor,
      x: z.number(),
      y: z.number(),
      lastCleaned: z.object({ daysAgo: z.number().int().min(0), time: HHMM }).nullable(),
    }),
  ),
  users: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      role: z.enum(["academic", "staff", "admin"]),
      roomIds: z.array(z.string()),
      floor: Floor.optional(),
      entryWhenAway: z.boolean().optional(),
    }),
  ),
  rules: z.array(
    z.object({
      userId: z.string(),
      weekday: z.number().int().min(1).max(7),
      start: HHMM,
      end: HHMM,
      status: z.literal("DND"),
    }),
  ),
  lectures: z.array(
    z.object({
      id: z.string().min(1),
      course: z.string().min(1),
      userId: z.string(),
      roomId: z.string(),
      weekday: z.number().int().min(1).max(7),
      start: HHMM,
      end: HHMM,
    }),
  ),
  overrides: z.array(
    z.object({
      userId: z.string(),
      status: z.enum(["DND", "CLEAN_OK", "SKIP"]),
      from: HHMM,
      until: HHMM,
    }),
  ),
});
export type Seed = z.infer<typeof SeedSchema>;

function fail(msg: string): never {
  throw new Error(`[seed.json] ${msg}`);
}

function checkUnique(kind: string, ids: string[]) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) fail(`Yinelenen ${kind} kimliği: "${id}"`);
    seen.add(id);
  }
}

function checkIntegrity(d: Seed) {
  checkUnique("oda", d.rooms.map((r) => r.id));
  checkUnique("oda kodu", d.rooms.map((r) => r.code));
  checkUnique("kullanıcı", d.users.map((u) => u.id));
  checkUnique("ders", d.lectures.map((l) => l.id));
  const roomIds = new Set(d.rooms.map((r) => r.id));
  const userIds = new Set(d.users.map((u) => u.id));

  for (const u of d.users)
    for (const rid of u.roomIds)
      if (!roomIds.has(rid)) fail(`Kullanıcı "${u.id}" olmayan bir odaya bağlı: "${rid}"`);
  for (const r of d.rules) {
    if (!userIds.has(r.userId)) fail(`Kural olmayan bir kullanıcıya ait: "${r.userId}"`);
    if (r.start >= r.end) fail(`Kural (${r.userId}) başlangıcı bitişten önce olmalı: ${r.start}-${r.end}`);
  }
  for (const l of d.lectures) {
    if (!userIds.has(l.userId)) fail(`Ders "${l.id}" olmayan bir kullanıcıya ait: "${l.userId}"`);
    if (!roomIds.has(l.roomId)) fail(`Ders "${l.id}" olmayan bir odada: "${l.roomId}"`);
    if (d.rooms.find((r) => r.id === l.roomId)?.type !== "classroom")
      fail(`Ders "${l.id}" bir sınıfta olmalı; "${l.roomId}" sınıf değil`);
    if (l.start >= l.end) fail(`Ders "${l.id}" başlangıcı bitişten önce olmalı: ${l.start}-${l.end}`);
  }
  for (const o of d.overrides) {
    if (!userIds.has(o.userId)) fail(`Override olmayan bir kullanıcıya ait: "${o.userId}"`);
    if (o.from >= o.until) fail(`Override (${o.userId}) başlangıcı bitişten önce olmalı: ${o.from}-${o.until}`);
  }

  // Uyarılar (ölümcül değil): sakinsiz ofis, çakışan dersler.
  for (const r of d.rooms)
    if (r.type === "office" && !d.users.some((u) => u.role === "academic" && u.roomIds.includes(r.id)))
      console.warn(`[seed.json] Uyarı: ${r.code} ofisinin sakini yok`);
  const overlaps = (a: Seed["lectures"][number], b: Seed["lectures"][number]) =>
    a.weekday === b.weekday && a.start < b.end && b.start < a.end;
  for (let i = 0; i < d.lectures.length; i++)
    for (let j = i + 1; j < d.lectures.length; j++) {
      const a = d.lectures[i], b = d.lectures[j];
      if (!overlaps(a, b)) continue;
      if (a.userId === b.userId) console.warn(`[seed.json] Uyarı: ${a.userId} için ${a.id} ve ${b.id} çakışıyor`);
      if (a.roomId === b.roomId) console.warn(`[seed.json] Uyarı: ${a.roomId} odasında ${a.id} ve ${b.id} çakışıyor`);
    }
}

export function createInitialState(): AppState {
  const parsed = SeedSchema.safeParse(seed);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    fail(`Biçim hatası: ${issues}`);
  }
  const d = parsed.data;
  checkIntegrity(d);

  const simNow = at(0, START_TIME);
  const rooms: Room[] = d.rooms.map((r) => ({
    id: r.id,
    code: r.code,
    type: r.type,
    floor: r.floor,
    x: r.x,
    y: r.y,
    lastCleanedAt: r.lastCleaned ? at(-r.lastCleaned.daysAgo, r.lastCleaned.time) : null,
    lastCleanedBy: null,
  }));
  const users: User[] = d.users.map((u) => {
    const out: User = { id: u.id, name: u.name, role: u.role, roomIds: [...u.roomIds] };
    if (u.floor !== undefined) out.floor = u.floor;
    if (u.entryWhenAway !== undefined) out.entryWhenAway = u.entryWhenAway;
    return out;
  });

  const s: AppState = {
    simNow,
    seq: 0,
    rooms,
    users,
    rules: d.rules.map((r) => ({ ...r })),
    lectures: d.lectures.map((l) => ({ ...l })),
    overrides: [],
    notes: [],
    flags: [],
    tasks: [],
    agentLogs: [],
    notifications: [],
    feedback: [],
    settings: { llmEnabled: true, agentMode: "tools", autoCompleteOnJump: true },
    agent: { running: false, pending: [], timer: null, lastRunAt: null, generation: 0 },
  };

  d.overrides.forEach((o) => {
    const from = at(0, o.from);
    const ov: StatusOverride = {
      id: `o-${++s.seq}`,
      userId: o.userId,
      status: o.status,
      from,
      until: at(0, o.until),
      source: "button",
      createdAt: Math.min(from, simNow),
    };
    s.overrides.push(ov);
  });
  return s;
}
