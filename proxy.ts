// Next 16 proxy (eski adıyla middleware). Node.js çalışma ortamında koşar.
// 1) Bozuk yüzde kodlu görev kimliklerini route eşleştiriciye gelmeden 400 ile reddeder
//    (Next, /api/tasks/% gibi yolları çözerken route dışında hata verip 500 dönüyordu).
// 2) AUTH_SECRET tanımlıysa (sunucu) giriş zorunlu: sayfalar /login'e yönlenir, API 401 döner.
import { NextResponse, type NextRequest } from "next/server";
import { authEnabled, SESSION_COOKIE, verifySessionToken } from "./lib/session";

const PUBLIC = new Set(["/login", "/api/auth/login", "/api/auth/logout", "/api/auth/me"]);

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (pathname.startsWith("/api/tasks/")) {
    try {
      for (const seg of pathname.split("/")) decodeURIComponent(seg);
    } catch {
      return NextResponse.json({ ok: false, code: "BAD_ID", error: "Geçersiz görev kimliği" }, { status: 400 });
    }
  }

  if (!authEnabled()) return NextResponse.next();
  const session = verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value);

  if (pathname === "/login" && session) return NextResponse.redirect(new URL("/demo", req.url));
  if (PUBLIC.has(pathname) || session) return NextResponse.next();

  if (pathname.startsWith("/api/"))
    return NextResponse.json({ ok: false, code: "AUTH", error: "Giriş gerekli" }, { status: 401 });
  const url = new URL("/login", req.url);
  if (pathname !== "/" && pathname !== "/demo") url.searchParams.set("next", pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)"],
};
