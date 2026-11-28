"use client";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bell, Calendar, Check, List, Loader2 } from "lucide-react";
import { AcademicConfirm, type ParseItem, type ParseOk } from "@/components/AcademicConfirm";
import { AcademicHeader, StatusCard, academicCtx } from "@/components/AcademicCommon";
import { AcademicToday } from "@/components/AcademicToday";
import { NlStatusBox } from "@/components/NlStatusBox";
import { PhoneScreen } from "@/components/PhoneFrame";
import { Banner, Logo, SectionLabel, StatusDot, TabBar, type TabItem } from "@/components/Primitives";
import { post, sfx, usersByRole } from "@/lib/client";
import { MANUAL_LABEL, VISUAL, manualVisual } from "@/lib/status";
import { at, dateToDay, dayIndex, dayToDate, endOfDay, fmtDateTR, fmtHHMM, hhmmToMin } from "@/lib/time";
import type { ManualStatus, Notification, SimTime, Snapshot } from "@/lib/types";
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

const TABS: TabItem<"status" | "today" | "rules">[] = [
  { key: "status", label: "Durum", icon: <Logo /> },
  { key: "today", label: "Bugün", icon: <Calendar /> },
  { key: "rules", label: "Kurallar", icon: <List /> },
];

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

  if (view === "confirm" && parsed) {
    return (
      <AcademicConfirm
        text={text}
        parsed={parsed}
        simNow={now}
        saving={saving}
        onBack={() => setView("status")}
        onConfirm={confirm}
      />
    );
  }

  const tabBar = (
    <TabBar
      items={TABS}
      active={view === "today" ? "today" : "status"}
      onSelect={(k) => setView(k === "status" ? "status" : "today")}
    />
  );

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
      <PhoneScreen footer={tabBar}>
        <AcademicHeader snap={snap} user={user} />
        <AcademicToday snap={snap} ctx={ctx} savedBanner={banner} />
      </PhoneScreen>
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
    <PhoneScreen footer={tabBar} className="gap-3.5">
      <AcademicHeader snap={snap} user={user} />
      <StatusCard snap={snap} ctx={ctx} />

      {latest && (
        <div role="status" className={cn("flex flex-col gap-2 rounded-tile px-3 py-2.5 text-sm font-semibold", VISUAL.active.pill)}>
          <span className="flex items-start gap-2.5">
            <Bell aria-hidden="true" className="mt-0.5 size-[18px] shrink-0" />
            <span className="min-w-0 flex-1">{latest.text}</span>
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
                className="flex h-11 items-center justify-center gap-2 rounded-[10px] bg-active-fg text-sm font-semibold text-white disabled:opacity-60"
              >
                {busy === "slot" && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
                Evet, uygun ({slot.start}–{slot.end})
              </button>
            ))}
        </div>
      )}

      <NlStatusBox text={text} onText={setText} onSubmit={understand} loading={parsing} error={parseError} />

      <div className="flex flex-col gap-2">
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
              <span className="flex-1">{MANUAL_LABEL[s]}</span>
              {busy === s ? (
                <Loader2 aria-hidden="true" className="size-5 animate-spin text-subtle" />
              ) : (
                selected && <Check aria-label="Seçili" className={cn("size-5", VISUAL[v].fg)} strokeWidth={3} />
              )}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Süre">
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
              "h-11 rounded-full border px-3.5 text-sm disabled:opacity-40",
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
    </PhoneScreen>
  );
}
