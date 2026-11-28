// GET /api/auth/me → {enabled, user}. Giriş kapalıysa (lokal) enabled:false.
// cookies() EN BAŞTA çağrılır: uç dinamik olsun; yoksa Next build sırasında (AUTH_SECRET yokken) statik üretip önbelleğe alır.
import { cookies } from "next/headers";
import { authEnabled, SESSION_COOKIE, verifySessionToken } from "@/lib/session";

export async function GET() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!authEnabled()) return Response.json({ enabled: false, user: null });
  const s = verifySessionToken(token);
  return Response.json({ enabled: true, user: s ? { email: s.email, role: s.role } : null });
}
