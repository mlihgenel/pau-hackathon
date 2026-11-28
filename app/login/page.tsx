"use client";
import { DoorOpen, Loader2, LogIn } from "lucide-react";
import { useState } from "react";

/** Giriş: e-posta + şifre. Başarılıysa ?next= ile gelinen sayfaya (yalnızca site içi), yoksa /demo'ya gider. */
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const d = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || !d.ok) return setError(d.error ?? "Giriş yapılamadı");
      const next = new URLSearchParams(window.location.search).get("next");
      const safe = next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") && !next.startsWith("/login") ? next : "/demo";
      window.location.replace(safe);
    } catch {
      setError("Sunucuya ulaşılamadı");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-ground-demo px-4 py-8 text-ink">
      <form onSubmit={submit} className="flex w-full max-w-[380px] flex-col gap-4 rounded-card border border-line bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-tile bg-ink text-white">
            <DoorOpen aria-hidden="true" className="size-6" />
          </span>
          <div className="flex flex-col">
            <span className="font-display text-[22px] font-bold leading-tight">TEMİS</span>
            <span className="text-[13px] text-subtle">Kampüs temizlik koordinasyonu</span>
          </div>
        </div>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          E-posta
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-12 rounded-tile border border-line-strong bg-white px-3 text-[15px] font-normal outline-none focus-visible:border-ink"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Şifre
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-12 rounded-tile border border-line-strong bg-white px-3 text-[15px] font-normal outline-none focus-visible:border-ink"
          />
        </label>
        {error && (
          <p role="alert" className="rounded-tile bg-dnd-bg px-3 py-2 text-[13px] font-medium text-dnd-fg">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="flex h-12 items-center justify-center gap-2 rounded-btn bg-ink text-[15px] font-semibold text-white disabled:opacity-50"
        >
          {busy ? <Loader2 aria-hidden="true" className="size-5 animate-spin" /> : <LogIn aria-hidden="true" className="size-5" />}
          Giriş yap
        </button>
        <p className="text-center text-xs text-subtle">Hesaplar yönetici tarafından tanımlanır.</p>
      </form>
    </main>
  );
}
