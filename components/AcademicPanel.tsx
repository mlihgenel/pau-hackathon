"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, Calendar, Check, Loader2 } from "lucide-react";
import { AcademicConfirm, type ParseItem, type ParseOk } from "@/components/AcademicConfirm";
import { AcademicHeader, StatusCard, academicCtx } from "@/components/AcademicCommon";
import { AcademicToday } from "@/components/AcademicToday";
import { NlStatusBox } from "@/components/NlStatusBox";
import { SnapshotGate } from "@/components/SnapshotGate";
import { Avatar, Banner, Logo, SectionLabel, StatusDot, TabBar, type TabItem } from "@/components/Primitives";
import { initials, post, sfx, useSnapshot, usersByRole } from "@/lib/client";
import { MANUAL_LABEL, VISUAL, manualVisual } from "@/lib/status";
import { at, dateToDay, dayIndex, dayToDate, endOfDay, fmtDateTR, fmtHHMM, hhmmToMin, weekdayName } from "@/lib/time";
import type { ManualStatus, Notification, SimTime, Snapshot, User } from "@/lib/types";
import { cn } from "@/lib/utils";

export type AcademicView = "status" | "confirm" | "today";
type Dur = "60" | "eod" | "custom";

const STATUS_ORDER: ManualStatus[] = ["CLEAN_OK", "DND", "SKIP"];
/** Özel süre üst sınırı: 7 gün (sunucu da kalıcı DND kabul etmez) */
const MAX_CUSTOM_MIN = 7 * 24 * 60;

interface SlotPayload {
  date: string;
  start: string;
  end: string;
}
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Öneri yükünü doğrular: biçimsiz/ters aralıklı yükte "Evet" butonu hiç gösterilmez. */
function slotOf(n: Notification): SlotPayload | null {
  if (n.kind !== "suggest_slot" || !n.payload || typeof n.payload !== "object") return null;
  const p = n.payload as Record<string, unknown>;
  const { date, start, end } = p;
  if (typeof date !== "string" || typeof start !== "string" || typeof end !== "string") return null;
  if (!ISO_DATE.test(date) || !HHMM.test(start) || !HHMM.test(end)) return null;
  if (dayToDate(dateToDay(date)) !== date || hhmmToMin(end) <= hhmmToMin(start)) return null;
  return { date, start, end };
}

type NavKey = "status" | "today";
/** "Kurallar" sekmesi kaldırıldı: ayrı bir görünümü yoktu, "Bugün"e gidiyordu (haftalık kural zaten orada). */
const TABS: TabItem<NavKey>[] = [
  { key: "status", label: "Durum", icon: <Logo /> },
  { key: "today", label: "Bugün", icon: <Calendar /> },
];

/*
 * Düzen, görünüm genişliğine değil panelin kendi genişliğine göre değişir (container query):
 *  < 720 px  → telefon düzeni (Demo'daki 390 px çerçeve dahil), alt menü
 *  ≥ 720 px  → web: üst çubuk + üst menü, tek sütun (en fazla 640 px)
 *  ≥ 900 px  → web: iki sütun, içerik en fazla 1200 px, ortalı
 */
const ROOT = "@container flex h-full min-h-0 w-full flex-col";
const PAD_BAR = "@min-[720px]:px-[max(1.5rem,calc((100%_-_1136px)/2))] @min-[900px]:px-[max(2rem,calc((100%_-_1136px)/2))]";
const SCROLL = cn(
  "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-3 pt-[18px]",
  "@min-[720px]:px-[max(1.5rem,calc((100%_-_640px)/2))] @min-[720px]:pb-10 @min-[720px]:pt-8",
  "@min-[900px]:grid @min-[900px]:grid-cols-2 @min-[900px]:content-start @min-[900px]:items-start @min-[900px]:gap-6 @min-[900px]:px-[max(2rem,calc((100%_-_1136px)/2))]",
);
/** Geniş düzende sütun; dar düzende "contents" (çocuklar üst akışa katılır). */
const COLUMN = "contents @min-[900px]:flex @min-[900px]:min-w-0 @min-[900px]:flex-col @min-[900px]:gap-3.5";

export function AcademicPanel({ snap, userId }: { snap: Snapshot; userId?: string }) {
  const academics = usersByRole(snap, "academic");
  const user =
    academics.find((u) => u.id === userId) ?? academics.find((u) => u.id === "u-ayse") ?? academics[0];

  const [view, setView] = useState<AcademicView>("status");
  const [text, setText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParseOk | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  // Varsayılan 1 saat: "Rahatsız Etmeyin" yanlışlıkla bütün gün odayı kilitlemesin.
  const [dur, setDur] = useState<Dur>("60");
  const [customMin, setCustomMin] = useState("90");
  const [busy, setBusy] = useState<string | null>(null);

  // Kullanıcı değişince akış başa döner
  const [prevUser, setPrevUser] = useState(user?.id);
  if (prevUser !== user?.id) {
    setPrevUser(user?.id);
    setView("status");
    setParsed(null);
    setParseError(null);
    setText("");
    setSavedAt(null);
  }

  // "Kaydedildi" şeridi birkaç saniye sonra kaybolur
  useEffect(() => {
    if (savedAt === null) return;
    const id = setTimeout(() => setSavedAt(null), 9000);
    return () => clearTimeout(id);
  }, [savedAt]);

  if (!user) return <p className="p-6 text-center text-sm text-subtle">Akademisyen bulunamadı.</p>;
  const ctx = academicCtx(snap, user);
  const now = snap.simNow;

  function rangeUntil(): SimTime {
    let until: SimTime;
    if (dur === "eod") until = endOfDay(now);
    else if (dur === "custom") until = now + Math.max(5, Math.min(MAX_CUSTOM_MIN, Math.round(Number(customMin) || 60)));
    else until = now + 60;
    return until > now ? until : now + 60; // mesai bittiyse en az 1 saat
  }

  async function setStatus(status: ManualStatus) {
    setBusy(status);
    const until = status === "SKIP" && endOfDay(now) > now ? endOfDay(now) : rangeUntil();
    const r = await post("/api/status", { userId: user!.id, source: "button", items: [{ status, from: now, until }], note: null });
    setBusy(null);
    if (!r.ok) toast.error(r.error);
    else toast.success(`${MANUAL_LABEL[status]} · ${dayIndex(until) !== dayIndex(now) ? `${fmtDateTR(until)} ` : ""}${sfx(fmtHHMM(until), "dat")} kadar`);
  }

  async function understand() {
    if (!text.trim()) return;
    setParsing(true);
    setParseError(null);
    const r = await post<ParseOk>("/api/parse", { userId: user!.id, text: text.trim() }, { revalidate: false });
    setParsing(false);
    if (!r.ok) return setParseError(r.error);
    if (!r.data?.result) return setParseError("Yanıt anlaşılamadı");
    setParsed({ ...r.data, items: r.data.items ?? [], warnings: r.data.warnings ?? [] });
    setView("confirm");
  }

  async function confirm(consentItems: ParseItem[] = []) {
    if (!parsed) return;
    const { result } = parsed;
    // Onay ekranındaki izin tercihleri (derste/toplantıdayken girilsin mi) aralıklara eklenir.
    const items = [...parsed.items, ...consentItems];
    setSaving(true);
    // Sözleşme: tek çağrı, bütün aralıklar + not. Metin boş olsa bile acil/görev tipi kaybolmasın.
    const note =
      parsed.note !== undefined
        ? parsed.note
        : result.staff_note || result.urgent || result.task_type !== "normal"
          ? { text: result.staff_note ?? "", taskType: result.task_type, urgent: result.urgent }
          : null;
    const r = await post("/api/status", {
      userId: user!.id,
      source: "nl",
      items: items.map(({ status, from, until }) => ({ status, from, until })),
      note,
    });
    setSaving(false);
    if (!r.ok) return void toast.error(`Kaydedilemedi: ${r.error}`);
    setParsed(null);
    setText("");
    setSavedAt((n) => (n ?? 0) + 1);
    setView("today");
  }

  async function acceptSlot(slot: SlotPayload) {
    const d = dateToDay(slot.date);
    setBusy("slot");
    const r = await post("/api/status", {
      userId: user!.id,
      source: "button",
      items: [{ status: "CLEAN_OK", from: at(d, slot.start), until: at(d, slot.end) }],
      note: null,
    });
    setBusy(null);
    if (!r.ok) toast.error(r.error);
    else toast.success(`Teşekkürler. ${fmtDateTR(at(d, slot.start))} ${slot.start}–${slot.end} uygun olarak kaydedildi`);
  }

  const navActive: NavKey = view === "today" ? "today" : "status";
  const onNav = (k: NavKey) => setView(k);
  const topBar = <WebTopBar snap={snap} user={user} roomCode={ctx.room?.code} active={navActive} onSelect={onNav} />;
  const tabBar = (
    <div className="shrink-0 bg-white @min-[720px]:hidden">
      <TabBar items={TABS} active={navActive} onSelect={onNav} />
    </div>
  );

  if (view === "confirm" && parsed) {
    return (
      <div className={ROOT}>
        {topBar}
        <AcademicConfirm
          text={text}
          parsed={parsed}
          simNow={now}
          saving={saving}
          onBack={() => setView("status")}
          onConfirm={confirm}
        />
      </div>
    );
  }

  if (view === "today") {
    const plannedTask = snap.tasks
      .filter((t) => user.roomIds.includes(t.roomId) && t.status === "planned" && t.scheduledFor !== null)
      .sort((a, b) => a.scheduledFor! - b.scheduledFor!)[0];
    const banner =
      savedAt !== null ? (
        <Banner tone="ok" icon={Check}>
          Kaydedildi.{plannedTask ? ` ${fmtHHMM(plannedTask.scheduledFor!)} için temizlik planlandı.` : ""}
        </Banner>
      ) : null;
    return (
      <div className={ROOT}>
        {topBar}
        <div className={cn(SCROLL, "gap-3")}>
          <AcademicHeader snap={snap} user={user} className="@min-[720px]:hidden" />
          <AcademicToday snap={snap} ctx={ctx} savedBanner={banner} />
        </div>
        {tabBar}
      </div>
    );
  }

  // ---------------------------------------------------------------- A1 · Durum
  const today = dayIndex(now);
  const notifs = (snap.notifications ?? [])
    .filter((n) => n.userId === user.id && dayIndex(n.ts) === today)
    .sort((a, b) => b.ts - a.ts);
  const latest = notifs[0];
  const slot = latest ? slotOf(latest) : null;
  const slotAccepted =
    slot &&
    snap.overrides.some(
      (o) =>
        o.userId === user.id &&
        o.status === "CLEAN_OK" &&
        o.from <= at(dateToDay(slot.date), slot.start) &&
        o.until >= at(dateToDay(slot.date), slot.end),
    );
  const currentStatus = ctx.current?.status ?? null;
  const eodPassed = endOfDay(now) <= now;

  return (
    <div className={ROOT}>
      {topBar}
      <div className={cn(SCROLL, "gap-3.5")}>
        <AcademicHeader snap={snap} user={user} className="@min-[720px]:hidden" />

        {/* Sol sütun (geniş): mevcut durum + tek dokunuş + süre. Dar ekranda "contents" ile tek akışa katılır;
            tek dokunuş ve süre "order-last" ile doğal dil kutusunun altına iner (telefon tasarımındaki sıra). */}
        <div className={COLUMN}>
          <StatusCard snap={snap} ctx={ctx} />

          {latest && (
            <div role="status" className={cn("flex flex-col gap-2 rounded-tile px-3 py-2.5 text-sm font-semibold", VISUAL.active.pill)}>
              <span className="flex items-start gap-2.5">
                <Bell aria-hidden="true" className="mt-0.5 size-[18px] shrink-0" />
                <span className="min-w-0 flex-1 wrap-break-word">{latest.text}</span>
                <span className="shrink-0 text-xs font-medium opacity-70">{fmtHHMM(latest.ts)}</span>
              </span>
              {slot &&
                (slotAccepted ? (
                  <span className={cn("flex items-center gap-1.5 text-[13px]", VISUAL.ok.fg)}>
                    <Check aria-hidden="true" className="size-4" /> Uygun olarak kaydedildi
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => acceptSlot(slot)}
                    disabled={busy !== null}
                    className="flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-active-fg px-3 py-2 text-center text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {busy === "slot" && <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" />}
                    Evet, uygun ({slot.start}–{slot.end})
                  </button>
                ))}
            </div>
          )}

          <div className="order-last flex flex-col gap-2 @min-[900px]:mt-1">
            <SectionLabel className="font-semibold tracking-[0.6px]">Ya da tek dokunuş</SectionLabel>
            {STATUS_ORDER.map((s) => {
              const v = manualVisual(s);
              const selected = currentStatus === s;
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={selected}
                  disabled={busy !== null}
                  onClick={() => setStatus(s)}
                  className={cn(
                    "flex h-14 items-center gap-3 rounded-btn border bg-white px-4 text-left text-base font-semibold transition-colors hover:bg-surface-subtle disabled:opacity-70",
                    selected ? cn("border-2", VISUAL[v].ring) : "border-line",
                  )}
                >
                  <StatusDot v={v} size={16} />
                  <span className="min-w-0 flex-1 truncate">{MANUAL_LABEL[s]}</span>
                  {busy === s ? (
                    <Loader2 aria-hidden="true" className="size-5 shrink-0 animate-spin text-subtle" />
                  ) : (
                    selected && <Check aria-label="Seçili" className={cn("size-5 shrink-0", VISUAL[v].fg)} strokeWidth={3} />
                  )}
                </button>
              );
            })}
          </div>

          <div className="order-last flex flex-wrap items-center gap-2" role="group" aria-label="Süre">
            <span className="mr-1 text-[13px] text-subtle">Süre</span>
            {(
              [
                ["60", "1 saat"],
                ["eod", "Gün sonu"],
                ["custom", "Özel…"],
              ] as [Dur, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={dur === k}
                disabled={k === "eod" && eodPassed}
                onClick={() => setDur(k)}
                className={cn(
                  "h-11 whitespace-nowrap rounded-full border px-3.5 text-sm disabled:opacity-40",
                  dur === k ? "border-ink bg-ink font-semibold text-white" : "border-line-strong bg-white font-medium text-ink",
                )}
              >
                {label}
              </button>
            ))}
            {dur === "custom" && (
              <label className="flex items-center gap-1.5 text-sm text-subtle">
                <input
                  type="number"
                  min={5}
                  max={MAX_CUSTOM_MIN}
                  step={5}
                  value={customMin}
                  onChange={(e) => setCustomMin(e.target.value)}
                  aria-label="Özel süre (dakika)"
                  className="h-11 w-16 rounded-tile border border-line-strong bg-white text-center text-sm text-ink"
                />
                dk
              </label>
            )}
          </div>
        </div>

        {/* Sağ sütun (geniş): doğal dil kutusu */}
        <div className={COLUMN}>
          <NlStatusBox text={text} onText={setText} onSubmit={understand} loading={parsing} error={parseError} />
        </div>
      </div>
      {tabBar}
    </div>
  );
}

/** Geniş ekran üst çubuğu: logo, ana menü (alt menünün karşılığı), saat ve kullanıcı. Dar kapsayıcıda gizli. */
function WebTopBar({
  snap,
  user,
  roomCode,
  active,
  onSelect,
}: {
  snap: Snapshot;
  user: User;
  roomCode: string | undefined;
  active: NavKey;
  onSelect: (k: NavKey) => void;
}) {
  return (
    <header className={cn("hidden shrink-0 border-b border-line bg-white @min-[720px]:block", PAD_BAR)}>
      <div className="flex h-16 items-center gap-4 @min-[900px]:gap-6">
        <div className="flex shrink-0 items-center gap-2">
          <Logo />
          <span className="font-display text-[19px] font-bold">TEMİS</span>
        </div>
        <nav aria-label="Ana menü" className="flex shrink-0 items-center gap-1 rounded-tile bg-ground p-1">
          {TABS.map(({ key, label, icon }) => {
            const on = key === active;
            return (
              <button
                key={key}
                type="button"
                aria-current={on ? "page" : undefined}
                onClick={() => onSelect(key)}
                className={cn(
                  "flex h-11 items-center gap-2 rounded-[10px] px-4 text-sm transition-colors [&_svg]:size-[18px]",
                  on ? "bg-white font-semibold text-ink shadow-sm" : "font-medium text-subtle hover:text-ink",
                )}
              >
                <span aria-hidden="true" className="flex">{icon}</span>
                {label}
              </button>
            );
          })}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <span className="shrink-0 text-[13px] tabular-nums text-subtle">
            {weekdayName(snap.simNow, true)} {fmtHHMM(snap.simNow)}
          </span>
          <span aria-hidden="true" className="h-6 w-px shrink-0 bg-line" />
          <div className="flex min-w-0 flex-col items-end leading-tight">
            <span className="max-w-full truncate text-sm font-semibold" title={user.name}>
              {user.name}
            </span>
            {roomCode && <span className="text-xs text-subtle">{roomCode} · Ofis</span>}
          </div>
          <Avatar text={initials(user.name)} size={36} className="bg-ink text-[13px] font-semibold" />
        </div>
      </div>
    </header>
  );
}

/** Tek başına rota (/akademisyen): telefonda tam ekran, masaüstünde tam genişlik web düzeni. */
export function AcademicStandalone() {
  const { data: snap, error } = useSnapshot();
  return (
    <main className="flex h-dvh w-full flex-col overflow-hidden bg-ground pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <SnapshotGate snap={snap} error={error} className="mx-auto w-full max-w-[1200px]">
        {(s) => <AcademicPanel snap={s} />}
      </SnapshotGate>
    </main>
  );
}
