// POST /api/auth/login {email, password} → imzalı oturum çerezi. Kaba kuvvete karşı IP başına dakikada 10 deneme.
import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticate } from "@/lib/auth";
import { authEnabled, createSessionToken, SESSION_COOKIE, SESSION_TTL_SEC } from "@/lib/session";

const Body = z.object({
  email: z.string().trim().max(200),
  password: z.string().min(1).max(200),
});

const WINDOW_MS = 60_000;
const MAX_TRIES = 10;
const g = globalThis as unknown as { __kapikoluLoginTries?: Map<string, { n: number; until: number }> };
const tries = (g.__kapikoluLoginTries ??= new Map());

const clientIp = (req: Request): string =>
  req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "yerel";

const isHttps = (req: Request): boolean =>
  req.headers.get("x-forwarded-proto") === "https" || new URL(req.url).protocol === "https:";

export async function POST(req: Request) {
  if (!authEnabled()) return NextResponse.json({ ok: true, disabled: true });

  const ip = clientIp(req);
  const now = Date.now();
  const t = tries.get(ip);
  if (t && t.until > now && t.n >= MAX_TRIES)
    return NextResponse.json({ ok: false, error: "Çok fazla deneme. Bir dakika sonra tekrar deneyin." }, { status: 429 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "E-posta ve şifre gerekli" }, { status: 400 });

  const user = authenticate(parsed.data.email, parsed.data.password);
  if (!user) {
    const cur = t && t.until > now ? t : { n: 0, until: now + WINDOW_MS };
    cur.n++;
    tries.set(ip, cur);
    return NextResponse.json({ ok: false, error: "E-posta ya da şifre hatalı" }, { status: 401 });
  }
  tries.delete(ip);
  const res = NextResponse.json({ ok: true, user: { email: user.email, role: user.role } });
  res.cookies.set(SESSION_COOKIE, createSessionToken(user.email, user.role), {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(req),
    path: "/",
    maxAge: SESSION_TTL_SEC,
  });
  return res;
}
