// Kullanıcılar ve şifreler (yalnızca sunucu). Kaynak: SQLite auth_users; hesaplar .env'deki AUTH_USERS'tan tohumlanır.
//   AUTH_USERS=email|rol|scrypt:tuz:özet,email|rol|scrypt:tuz:özet
// Şifre özeti scrypt ile üretilir (scripts/auth-kullanici.ts). Repoda ne şifre ne özet bulunur.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { getDb } from "./store";
import { ROLES, type AuthRole } from "./session";

export interface AuthUser {
  email: string;
  role: AuthRole;
  passwordHash: string;
}

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 } as const;

export function hashPassword(password: string, salt = randomBytes(16)): string {
  const key = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt:${salt.toString("base64url")}:${key.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [kind, saltB64, keyB64] = stored.split(":");
  if (kind !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64url");
  const key = scryptSync(password, Buffer.from(saltB64, "base64url"), expected.length, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Kullanıcı yokken de aynı süre harcansın diye (e-posta tahminini zorlaştırır). */
const DUMMY_HASH = hashPassword("kapikolu-dummy");

export const normalizeEmail = (e: string): string => e.trim().toLowerCase();

export function parseAuthUsersEnv(raw = process.env.AUTH_USERS ?? ""): AuthUser[] {
  const out: AuthUser[] = [];
  for (const item of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [email, role, hash] = item.split("|").map((s) => s.trim());
    if (!email?.includes("@") || !(ROLES as readonly string[]).includes(role) || !hash?.startsWith("scrypt:")) {
      console.error(`[auth] AUTH_USERS içinde geçersiz kayıt atlandı: ${email ?? "?"}`);
      continue;
    }
    out.push({ email: normalizeEmail(email), role: role as AuthRole, passwordHash: hash });
  }
  return out;
}

const g = globalThis as unknown as { __kapikoluAuthSeeded?: boolean };

/** .env'deki hesapları DB'ye yazar (süreç başına bir kez). DB kapalıysa hiçbir şey yapmaz. */
function seedFromEnv(): void {
  const db = getDb();
  if (!db || g.__kapikoluAuthSeeded) return;
  const users = parseAuthUsersEnv();
  const stmt = db.prepare(
    `INSERT INTO auth_users (email, role, password_hash) VALUES (?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET role = excluded.role, password_hash = excluded.password_hash`,
  );
  for (const u of users) stmt.run(u.email, u.role, u.passwordHash);
  g.__kapikoluAuthSeeded = true;
}

export function findAuthUser(email: string): AuthUser | null {
  const e = normalizeEmail(email);
  seedFromEnv();
  const db = getDb();
  if (db) {
    const row = db.prepare("SELECT email, role, password_hash FROM auth_users WHERE email = ?").get(e) as
      | { email: string; role: AuthRole; password_hash: string }
      | undefined;
    return row ? { email: row.email, role: row.role, passwordHash: row.password_hash } : null;
  }
  return parseAuthUsersEnv().find((u) => u.email === e) ?? null;
}

/** E-posta ve şifreyi doğrular; kullanıcı yoksa da sahte bir doğrulama yapıp aynı süreyi harcar. */
export function authenticate(email: string, password: string): AuthUser | null {
  const u = findAuthUser(email);
  if (!u) {
    verifyPassword(password, DUMMY_HASH);
    return null;
  }
  return verifyPassword(password, u.passwordHash) ? u : null;
}

/** Test yardımcısı: tohumlama bayrağını sıfırlar. */
export function resetAuthSeedForTests(): void {
  g.__kapikoluAuthSeeded = false;
}
