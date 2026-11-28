// Oturum çerezi: HMAC-SHA256 ile imzalı, durumsuz. proxy.ts de kullanır; bu yüzden DB'ye dokunmaz.
// Biçim: base64url(JSON{e,r,x}) + "." + base64url(HMAC(AUTH_SECRET, gövde))
import { createHmac, timingSafeEqual } from "node:crypto";

export const ROLES = ["admin", "juri"] as const;
export type AuthRole = (typeof ROLES)[number];
export const ROLE_LABEL: Record<AuthRole, string> = { admin: "Yönetici", juri: "Jüri" };

export const SESSION_COOKIE = "kk_oturum";
export const SESSION_TTL_SEC = 12 * 3600;

export interface Session {
  email: string;
  role: AuthRole;
  /** Bitiş (Unix saniye) */
  exp: number;
}

const secret = (): string => process.env.AUTH_SECRET?.trim() ?? "";

/** AUTH_SECRET tanımlıysa giriş zorunludur (sunucu). Lokal geliştirmede ve testlerde tanımsız → giriş kapalı. */
export const authEnabled = (): boolean => secret().length > 0;

const sign = (body: string): string => createHmac("sha256", secret()).update(body).digest("base64url");

export function createSessionToken(email: string, role: AuthRole, nowMs = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ e: email, r: role, x: Math.floor(nowMs / 1000) + SESSION_TTL_SEC })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifySessionToken(token: string | null | undefined, nowMs = Date.now()): Session | null {
  if (!token || !authEnabled()) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const mac = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = Buffer.from(sign(body), "base64url");
  if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { e?: unknown; r?: unknown; x?: unknown };
    if (typeof p.e !== "string" || typeof p.x !== "number" || !(ROLES as readonly unknown[]).includes(p.r)) return null;
    if (p.x * 1000 <= nowMs) return null;
    return { email: p.e, role: p.r as AuthRole, exp: p.x };
  } catch {
    return null;
  }
}

/** Yalnızca site içi göreli yol: açık yönlendirmeye (//evil.com, https://…) izin verilmez. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.startsWith("/login")) return "/demo";
  return next;
}
