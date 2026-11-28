// Giriş sistemi: şifre özeti, oturum çerezi, AUTH_USERS ayrıştırma, DB tohumlama ve proxy kapısı.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { authenticate, findAuthUser, hashPassword, parseAuthUsersEnv, resetAuthSeedForTests, verifyPassword } from "../auth";
import { createSessionToken, safeNext, SESSION_COOKIE, SESSION_TTL_SEC, verifySessionToken } from "../session";
import { closeDb, configurePersistence, getDb } from "../store";
import { proxy } from "../../proxy";

const SECRET = "test-gizli-anahtar-0123456789-abcdefghijklmnop";
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  env = { ...process.env };
  process.env.AUTH_SECRET = SECRET;
});
afterEach(() => {
  process.env = env;
});

describe("şifre özeti (scrypt)", () => {
  it("doğru şifre geçer, yanlış şifre ve bozuk özet geçmez", () => {
    const h = hashPassword("Gizli-123");
    expect(h).toMatch(/^scrypt:[\w-]+:[\w-]+$/);
    expect(verifyPassword("Gizli-123", h)).toBe(true);
    expect(verifyPassword("gizli-123", h)).toBe(false);
    expect(verifyPassword("Gizli-123", "scrypt:bozuk")).toBe(false);
    expect(verifyPassword("Gizli-123", "md5:x:y")).toBe(false);
  });
  it("aynı şifre her seferinde farklı tuzla farklı özet üretir", () => {
    expect(hashPassword("a")).not.toBe(hashPassword("a"));
  });
});

describe("oturum çerezi", () => {
  it("imzalı çerez doğrulanır; rol ve e-posta korunur", () => {
    const s = verifySessionToken(createSessionToken("juri1@temisapp.com.tr", "juri"));
    expect(s).toMatchObject({ email: "juri1@temisapp.com.tr", role: "juri" });
  });
  it("değiştirilmiş gövde, yanlış anahtar, süresi dolmuş ya da bozuk çerez reddedilir", () => {
    const t = createSessionToken("juri1@temisapp.com.tr", "juri");
    const [body, mac] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ e: "x@y.z", r: "admin", x: 9e9 })).toString("base64url");
    expect(verifySessionToken(`${forged}.${mac}`)).toBeNull();
    expect(verifySessionToken(`${body}.${mac}x`)).toBeNull();
    expect(verifySessionToken("bozuk")).toBeNull();
    expect(verifySessionToken(t, Date.now() + (SESSION_TTL_SEC + 5) * 1000)).toBeNull();
    process.env.AUTH_SECRET = "baska-anahtar";
    expect(verifySessionToken(t)).toBeNull();
  });
  it("AUTH_SECRET yoksa hiçbir çerez geçerli değildir", () => {
    const t = createSessionToken("a@b.c", "admin");
    delete process.env.AUTH_SECRET;
    expect(verifySessionToken(t)).toBeNull();
  });
  it("safeNext yalnızca site içi göreli yollara izin verir", () => {
    expect(safeNext("/yonetici")).toBe("/yonetici");
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "/login", "", null]) expect(safeNext(bad)).toBe("/demo");
  });
});

describe("AUTH_USERS ve DB tohumlama", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kk-auth-"));
    process.env.AUTH_USERS = [
      `Juri1@TemisApp.com.tr|juri|${hashPassword("j1-sifre")}`,
      `admin@temisapp.com.tr|admin|${hashPassword("a-sifre")}`,
      `bozuk-kayit|juri|x`,
    ].join(",");
    resetAuthSeedForTests();
  });
  afterEach(() => {
    configurePersistence(null);
    closeDb();
    rmSync(dir, { recursive: true, force: true });
  });

  it("geçersiz kayıt atlanır, e-posta küçük harfe çevrilir", () => {
    const users = parseAuthUsersEnv();
    expect(users.map((u) => [u.email, u.role])).toEqual([["juri1@temisapp.com.tr", "juri"], ["admin@temisapp.com.tr", "admin"]]);
  });
  it("DB kapalıyken hesaplar .env'den okunur", () => {
    configurePersistence({ enabled: false });
    expect(authenticate("JURI1@temisapp.com.tr ", "j1-sifre")?.role).toBe("juri");
    expect(authenticate("juri1@temisapp.com.tr", "yanlis")).toBeNull();
    expect(authenticate("yok@temisapp.com.tr", "j1-sifre")).toBeNull();
  });
  it("DB açıkken hesaplar auth_users tablosuna tohumlanır ve oradan doğrulanır", () => {
    configurePersistence({ enabled: true, path: join(dir, "kk.db") });
    expect(authenticate("admin@temisapp.com.tr", "a-sifre")?.role).toBe("admin");
    const rows = getDb()!.prepare("SELECT email, role FROM auth_users ORDER BY email").all();
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { email: "admin@temisapp.com.tr", role: "admin" },
      { email: "juri1@temisapp.com.tr", role: "juri" },
    ]);
    expect(findAuthUser("juri1@temisapp.com.tr")?.passwordHash).toMatch(/^scrypt:/);
  });
  it("DB kısıtları geçersiz rolü ve büyük harfli e-postayı reddeder", () => {
    configurePersistence({ enabled: true, path: join(dir, "kk.db") });
    const db = getDb()!;
    expect(() => db.prepare("INSERT INTO auth_users (email, role, password_hash) VALUES ('x@y.z','root','scrypt:a:b')").run()).toThrow();
    expect(() => db.prepare("INSERT INTO auth_users (email, role, password_hash) VALUES ('X@y.z','juri','scrypt:a:b')").run()).toThrow();
  });
});

describe("proxy giriş kapısı", () => {
  const req = (path: string, cookie?: string) =>
    new NextRequest(new URL(path, "https://temisapp.com.tr"), cookie ? { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } } : undefined);

  it("girişsiz sayfa isteği /login'e yönlenir (next parametresiyle), API 401 döner", () => {
    const r1 = proxy(req("/yonetici"));
    expect(r1.status).toBe(307);
    expect(r1.headers.get("location")).toBe("https://temisapp.com.tr/login?next=%2Fyonetici");
    expect(proxy(req("/")).headers.get("location")).toBe("https://temisapp.com.tr/login");
    expect(proxy(req("/api/state")).status).toBe(401);
  });
  it("giriş sayfası ve giriş uçları açıktır", () => {
    for (const p of ["/login", "/api/auth/login", "/api/auth/me", "/api/auth/logout"]) expect(proxy(req(p)).headers.get("x-middleware-next")).toBe("1");
  });
  it("geçerli oturumla geçilir; girişliyken /login → /demo", () => {
    const t = createSessionToken("juri2@temisapp.com.tr", "juri");
    expect(proxy(req("/api/state", t)).headers.get("x-middleware-next")).toBe("1");
    expect(proxy(req("/login", t)).headers.get("location")).toBe("https://temisapp.com.tr/demo");
  });
  it("AUTH_SECRET yoksa (lokal) kapı kapalıdır; bozuk görev kimliği yine 400", () => {
    delete process.env.AUTH_SECRET;
    expect(proxy(req("/api/state")).headers.get("x-middleware-next")).toBe("1");
    expect(proxy(req("/api/tasks/%")).status).toBe(400);
  });
});
