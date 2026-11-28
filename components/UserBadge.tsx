"use client";
import { LogOut, UserRound } from "lucide-react";
import { useEffect, useState } from "react";

type Me = { enabled: boolean; user: { email: string; role: "admin" | "juri" } | null };
const ROLE_LABEL = { admin: "Yönetici", juri: "Jüri" } as const;

/** Girişli kullanıcı rozeti + çıkış. Giriş kapalıysa (lokal) ya da giriş sayfasında hiçbir şey göstermez. */
export function UserBadge() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d: Me) => setMe(d))
      .catch(() => setMe(null));
  }, []);
  if (!me?.enabled || !me.user) return null;

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.location.replace("/login");
  }

  return (
    <div className="fixed bottom-3 right-3 z-50 flex items-center gap-2 rounded-full border border-line bg-white/95 py-1 pl-3 pr-1 text-xs shadow-sm backdrop-blur">
      <UserRound aria-hidden="true" className="size-3.5 text-subtle" />
      <span className="max-w-[140px] truncate font-medium sm:max-w-[180px]">{me.user.email}</span>
      <span className="rounded-full bg-surface-subtle px-2 py-0.5 font-semibold text-subtle">{ROLE_LABEL[me.user.role]}</span>
      <button
        type="button"
        onClick={logout}
        className="flex h-7 items-center gap-1 rounded-full px-2 font-semibold hover:bg-surface-subtle"
        aria-label="Çıkış yap"
      >
        <LogOut aria-hidden="true" className="size-3.5" /> Çıkış
      </button>
    </div>
  );
}
