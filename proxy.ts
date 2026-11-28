// Next 16 proxy (eski adıyla middleware): bozuk yüzde kodlu görev kimliklerini route eşleştiriciye gelmeden 400 ile reddeder.
// Next, /api/tasks/% gibi çözülemeyen yolları params'a çözerken route dışında hata verip 500 dönüyor; route içindeki try/catch bunu yakalayamaz.
import { NextResponse, type NextRequest } from "next/server";

export function proxy(req: NextRequest) {
  const segments = req.nextUrl.pathname.split("/");
  try {
    for (const seg of segments) decodeURIComponent(seg);
  } catch {
    return NextResponse.json({ ok: false, code: "BAD_ID", error: "Geçersiz görev kimliği" }, { status: 400 });
  }
  return NextResponse.next();
}

export const config = { matcher: "/api/tasks/:path*" };
