// (B) Koordinatör Ajanı: algıla → karar ver (LLM araçları / tek seferlik plan / greedy) → doğrula + uygula → günlüğe yaz.
import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat, betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { AgentAction, AgentEvent, AgentLog, AppState, Task, TaskType } from "./types";
import { at, dayIndex, hhmmToMin } from "./time";
import { addNotification, getState, nextId } from "./store";
import { validateDefer, type RuleResult } from "./rules";
import { cancelTask, createTask, deferRoom, revalidateOpenTasks, syncPlannedTasks, type OpResult } from "./tasks";
import { buildPerception, perceptionForLLM, type Perception } from "./scoring";
import { runGreedy, sendNotify } from "./dispatcher";
import { AGENT_EFFORT, describeLlmError, fallbackParams, llm, llmConfigured, LLM_TIMEOUT_MS, MODEL } from "./llm";

export const MAX_LOGS = 50;

export const AGENT_SYSTEM = `Sen KapıKolu'nun Temizlik Koordinatör Ajanısın. Bir fakülte binasında temizlik personeline görev dağıtıyorsun.
Her çalıştırmada binanın anlık durumu JSON olarak verilir: personel, temizlenmesi gereken aday odalar
(skor, zaman penceresi ve notlarla), açık görevler ve son olaylar.

Yapman gerekenler:
1. Boşta ya da az yüklü personele en uygun adayları assign_task ile ata. Bir personelin en fazla 2 açık görevi olur.
2. Skoru yüksek ve penceresi kapanmak üzere olan odaları öne al. Pencere 25 dakikadan kısaysa task_type "light" seç.
3. Aynı kattaki ve yakındaki personeli tercih et (distance_by_staff alanına bak).
4. Notlarda acil bir durum varsa (dökülme vb.) o odayı en öne al.
5. Oda notlarını (ör. "masaya dokunmayın") talimata mutlaka yaz.
6. overdue listesinde already_notified_today=false olan her hocaya notify ile kibar bir zaman önerisi gönder ve suggest_slot alanını doldur (date = tomorrow). Örnek: "Odanız 3 gündür temizlenemedi. Yarın 12:00-13:00 uygun mu?"
7. Yük dengesiz dağılmışsa başlamamış (assigned) bir görevi cancel_task ile iptal edip başka bir personele ata.
8. Durumu UNKNOWN olan odaları ancak AVAILABLE aday kalmadıysa ve boşta personel varsa ata.
9. Yapılacak bir şey yoksa araç çağırma.

Kurallar (kod da denetler; ihlal eden çağrı REDDEDİLDİ ile döner, o durumda kararını düzelt):
- Yalnızca candidates listesindeki odalara görev ata. NOT_NOW ya da SKIP durumundaki odaya asla görev atama.
- Bir odada aynı anda yalnızca bir açık görev olabilir.
- Görev süresi pencereden uzun olamaz (light 10, normal 20, deep 35 dk).
Gizlilik: Personelin göreceği metinlerde (instructions, reason, personele giden notify) hocanın nerede olduğunu
ya da ne yaptığını yazma ("derste", "toplantıda" gibi). Sadece odanın ne zamana kadar uygun olduğunu söyle.
reason ve instructions personel ekranında gösterilir: hocanın adını ya da konumunu ASLA yazma.
Doğru: "Ders programına göre oda 11:50'ye kadar uygun, en yakın sensin." Yanlış: "Hoca derste."
Üslup: Türkçe, kısa ve saygılı. Gerekçe tek cümle olsun, ör. "Oda 11:30'a kadar uygun, en yakın sensin."
Hiçbir metinde (gerekçe, talimat, bildirim, özet) emoji kullanma.
Verimlilik: Bütün araç çağrılarını mümkünse tek turda, paralel olarak yap. Bitirdiğinde 1-2 cümlelik Türkçe bir özet yaz.`;

// ---------------------------------------------------------------- Bağlam

export interface AgentCtx {
  actions: AgentAction[];
  rejected: AgentAction[];
  cancelled: boolean;
  apply: (tool: string, input: unknown, fn: () => OpResult | RuleResult) => string;
}

export function newCtx(): AgentCtx {
  const ctx: AgentCtx = {
    actions: [],
    rejected: [],
    cancelled: false,
    apply(tool, input, fn) {
      if (ctx.cancelled) return "İPTAL: çalıştırma zaman aşımına uğradı.";
      let r: OpResult | RuleResult;
      try {
        r = fn();
      } catch (e) {
        r = { ok: false, code: "INTERNAL", message: e instanceof Error ? e.message : String(e) };
      }
      const okMsg = r.ok ? ("message" in r && r.message ? r.message : "Tamam") : "";
      const entry: AgentAction = { tool, input, ok: r.ok, result: r.ok ? okMsg : `${r.code}: ${r.message}` };
      (r.ok ? ctx.actions : ctx.rejected).push(entry);
      return r.ok ? `OK: ${okMsg}` : `REDDEDİLDİ (${r.code}): ${r.message}`;
    },
  };
  return ctx;
}

// ---------------------------------------------------------------- Ortak işlemler (araçlar ve tek seferlik plan)

type AssignIn = { staff_id: string; room_id: string; priority: number; task_type: TaskType; instructions: string; reason: string };

function doAssign(s: AppState, i: AssignIn, by: Task["createdBy"]): OpResult | RuleResult {
  return createTask(
    s,
    {
      roomId: i.room_id, staffId: i.staff_id, taskType: i.task_type,
      priority: Math.max(0, Math.min(100, Math.round(i.priority))),
      instructions: i.instructions, reason: i.reason,
    },
    by,
  );
}

function doCancel(s: AppState, taskId: string, reason: string): OpResult | RuleResult {
  const task = s.tasks.find((t) => t.id === taskId);
  if (!task) return { ok: false, code: "UNKNOWN_TASK", message: `Görev bulunamadı: "${taskId}". open_tasks listesindeki task_id değerlerini kullan.` };
  if (task.status !== "assigned" && task.status !== "planned")
    return { ok: false, code: "TASK_STARTED", message: `Görev ${taskId} durumu '${task.status}'; yalnızca başlamamış görevler iptal edilebilir.` };
  return cancelTask(s, taskId, reason);
}

const HHMM = /^([01]?\d|2[0-3]):[0-5]\d$/;

function doDefer(s: AppState, roomId: string, until: string, reason: string): OpResult | RuleResult {
  if (!HHMM.test(until)) return { ok: false, code: "INVALID_TIME", message: `Saat 'HH:MM' biçiminde olmalı: "${until}".` };
  const t = at(dayIndex(s.simNow), until);
  const v = validateDefer(s, { roomId, until: t }, s.simNow);
  if (!v.ok) return v;
  return deferRoom(s, roomId, t, reason, "agent");
}

function doFlagAdmin(s: AppState, message: string): OpResult | RuleResult {
  const text = message.trim();
  if (!text) return { ok: false, code: "EMPTY_MESSAGE", message: "Mesaj boş olamaz." };
  const admins = s.users.filter((u) => u.role === "admin");
  if (!admins.length) return { ok: false, code: "NO_ADMIN", message: "Yönetici kullanıcısı yok." };
  for (const a of admins) addNotification(s, a.id, `Ajan: ${text.slice(0, 280)}`);
  return { ok: true, message: "Yöneticiye iletildi" };
}

type NotifyIn = { user_id: string; message: string; suggest_slot: { date: string; start: string; end: string } | null };

function doNotify(s: AppState, i: NotifyIn): OpResult | RuleResult {
  if (i.suggest_slot) {
    const { date, start, end } = i.suggest_slot;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !HHMM.test(start) || !HHMM.test(end) || hhmmToMin(start) >= hhmmToMin(end))
      return { ok: false, code: "INVALID_SLOT", message: "suggest_slot: date YYYY-MM-DD, start < end (HH:MM) olmalı." };
    return sendNotify(s, i.user_id, i.message, "suggest_slot", { date, start, end });
  }
  return sendNotify(s, i.user_id, i.message);
}

// ---------------------------------------------------------------- Araçlar (run gövdeleri senkron)

const AssignSchema = z.object({
  staff_id: z.string(),
  room_id: z.string(),
  priority: z.number().int().describe("0-100; adayın skorunu temel al"),
  task_type: z.enum(["light", "normal", "deep"]),
  instructions: z.string().describe("Personele kısa Türkçe talimat; oda notlarını dahil et"),
  reason: z.string().describe("Personelin göreceği tek cümlelik gerekçe. Hocanın nerede olduğunu YAZMA."),
});
const SlotSchema = z.object({
  date: z.string().describe("YYYY-MM-DD"),
  start: z.string().describe("HH:MM"),
  end: z.string().describe("HH:MM"),
});

function buildTools(s: AppState, ctx: AgentCtx) {
  return [
    betaZodTool({
      name: "assign_task",
      description: "Bir odayı bir personele temizlik görevi olarak ata. Kod kesin kuralları denetler; ihlal varsa 'REDDEDİLDİ (KOD): ...' döner, o zaman kararını düzelt.",
      strict: true,
      inputSchema: AssignSchema,
      run: (i) => ctx.apply("assign_task", i, () => doAssign(s, i, "agent")),
    }),
    betaZodTool({
      name: "cancel_task",
      description: "Henüz başlamamış (assigned) bir görevi iptal et; örneğin yükü dengelemek için başka personele yeniden atamadan önce.",
      strict: true,
      inputSchema: z.object({ task_id: z.string(), reason: z.string() }),
      run: (i) => ctx.apply("cancel_task", i, () => doCancel(s, i.task_id, i.reason)),
    }),
    betaZodTool({
      name: "notify",
      description: "Bir kullanıcıya (hoca ya da personel) en fazla 280 karakterlik bildirim gönder. Hocaya zaman önerisiyse suggest_slot doldur, değilse null. Aynı hocaya günde en fazla 1 zaman önerisi.",
      strict: true,
      inputSchema: z.object({ user_id: z.string(), message: z.string(), suggest_slot: SlotSchema.nullable() }),
      run: (i) => ctx.apply("notify", i, () => doNotify(s, i)),
    }),
    betaZodTool({
      name: "defer",
      description: "Bir odanın temizliğini bugün belirtilen saate (HH:MM, en geç 18:00) kadar ertele; o saate kadar oda aday olmaz.",
      strict: true,
      inputSchema: z.object({ room_id: z.string(), until: z.string().describe("HH:MM"), reason: z.string() }),
      run: (i) => ctx.apply("defer", i, () => doDefer(s, i.room_id, i.until, i.reason)),
    }),
    betaZodTool({
      name: "flag_admin",
      description: "Kodla çözülemeyen bir durumu (ör. sürekli giremeyen oda, personel yetersizliği) yöneticiye bildir.",
      strict: true,
      inputSchema: z.object({ message: z.string() }),
      run: (i) => ctx.apply("flag_admin", i, () => doFlagAdmin(s, i.message)),
    }),
  ];
}

// ---------------------------------------------------------------- LLM modları

function withTimeout(ctx: AgentCtx) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    ctx.cancelled = true;
    controller.abort();
  }, LLM_TIMEOUT_MS);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

async function runTools(s: AppState, p: Perception, ctx: AgentCtx): Promise<string> {
  const { signal, done } = withTimeout(ctx);
  try {
    const final = await llm().beta.messages.toolRunner(
      {
        model: MODEL,
        max_tokens: 16000,
        ...fallbackParams(),
        output_config: { effort: AGENT_EFFORT },
        max_iterations: 5,
        system: AGENT_SYSTEM,
        tools: buildTools(s, ctx),
        messages: [{ role: "user", content: JSON.stringify(perceptionForLLM(p)) }],
      },
      { signal },
    );
    if (final.stop_reason === "refusal") throw new Error("Model isteği reddetti (refusal)");
    return final.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
  } finally {
    done();
  }
}

const PlanSchema = z.object({
  assignments: z.array(AssignSchema),
  cancellations: z.array(z.object({ task_id: z.string(), reason: z.string() })),
  notifications: z.array(z.object({ user_id: z.string(), message: z.string(), suggest_slot: SlotSchema.nullable() })),
  admin_flags: z.array(z.string()),
  summary: z.string(),
});

async function runSingle(s: AppState, p: Perception, ctx: AgentCtx): Promise<string> {
  const { signal, done } = withTimeout(ctx);
  try {
    const res = await llm().beta.messages.parse(
      {
        model: MODEL,
        max_tokens: 16000,
        ...fallbackParams(),
        output_config: { effort: AGENT_EFFORT, format: betaZodOutputFormat(PlanSchema) },
        system: `${AGENT_SYSTEM}\n\nBu çalıştırmada araç yok: kararlarını tek seferde plan olarak döndür (assignments, cancellations, notifications, admin_flags, summary). Önce iptaller, sonra atamalar uygulanır.`,
        messages: [{ role: "user", content: JSON.stringify(perceptionForLLM(p)) }],
      },
      { signal },
    );
    if (res.stop_reason === "refusal") throw new Error("Model isteği reddetti (refusal)");
    const plan = res.parsed_output;
    if (!plan) throw new Error(`Plan ayrıştırılamadı (stop_reason: ${res.stop_reason})`);
    for (const c of plan.cancellations) ctx.apply("cancel_task", c, () => doCancel(s, c.task_id, c.reason));
    for (const a of plan.assignments) ctx.apply("assign_task", a, () => doAssign(s, a, "single"));
    for (const n of plan.notifications) ctx.apply("notify", n, () => doNotify(s, n));
    for (const m of plan.admin_flags) ctx.apply("flag_admin", { message: m }, () => doFlagAdmin(s, m));
    return plan.summary.trim();
  } finally {
    done();
  }
}

// ---------------------------------------------------------------- Koordinatör

function greedySummary(ctx: AgentCtx): string {
  const assigned = ctx.actions.filter((a) => a.tool === "assign_task").length;
  const notified = ctx.actions.filter((a) => a.tool === "notify").length;
  const parts: string[] = [];
  if (assigned) parts.push(`${assigned} görev atandı`);
  if (notified) parts.push(`${notified} hocaya zaman önerisi gönderildi`);
  if (ctx.rejected.length) parts.push(`${ctx.rejected.length} öneri kurallarca reddedildi`);
  return parts.length ? `Yedek algoritma: ${parts.join(", ")}.` : "Yedek algoritma: yeni atama gerekmedi.";
}

function triggerText(events: AgentEvent[]): string {
  const texts = [...new Set(events.map((e) => e.text).filter(Boolean))];
  if (texts.length <= 6) return texts.join(" · ");
  return `${texts.slice(0, 5).join(" · ")} · +${texts.length - 5} olay`;
}

export interface CoordinatorOptions {
  /** Yalnızca test/senaryo: algılamayı karar öncesi değiştirmek için (ör. sahte aday eklemek). */
  tamper?: (p: Perception) => void;
}

export async function runCoordinator(events: AgentEvent[], opts: CoordinatorOptions = {}): Promise<AgentLog | null> {
  const s = getState();
  if (events.length && events.every((e) => e.type === "reset")) return null;
  const started = Date.now();
  const t = s.simNow;

  // 1. ALGILA (kod)
  const systemActions = [...revalidateOpenTasks(s, t), ...syncPlannedTasks(s, t)];
  const p = buildPerception(s, t, events);
  if (opts.tamper) {
    opts.tamper(p);
    p.hasWork = true;
  }
  const manual = events.some((e) => e.type === "manual");

  // 2. İş yoksa dön (elle tetiklemede yine de günlüğe yazılır)
  if (!p.hasWork && !systemActions.length && !manual) return null;

  // 3. KARAR VER
  let ctx = newCtx();
  let mode: AgentLog["mode"] = "fallback";
  let summary = "";
  let error: string | null = null;
  const useLlm = s.settings.llmEnabled && llmConfigured();

  if (!p.hasWork) {
    summary = systemActions.length ? "Sistem eylemleri uygulandı; yeni karar gerekmedi." : "Yapılacak iş yok.";
  } else if (!useLlm) {
    runGreedy(s, p, ctx.apply);
    summary = greedySummary(ctx);
    if (s.settings.llmEnabled && !llmConfigured()) error = "ANTHROPIC_API_KEY tanımlı değil; yedek algoritma kullanıldı.";
  } else {
    const llmMode: AgentLog["mode"] = s.settings.agentMode === "single" ? "single" : "llm";
    try {
      summary = llmMode === "single" ? await runSingle(s, p, ctx) : await runTools(s, p, ctx);
      if (ctx.cancelled) throw new Error("Zaman aşımı");
      mode = llmMode;
      if (!summary) summary = ctx.actions.length ? `${ctx.actions.length} eylem uygulandı.` : "Yeni eylem gerekmedi.";
    } catch (e) {
      // Zaman aşımı / hata / refusal → uygulanmış geçerli eylemler korunur, kalan iş greedy ile tamamlanır.
      ctx.cancelled = true;
      error = `${llmMode === "single" ? "Tek seferlik plan" : "Ajan"} hatası: ${describeLlmError(e)}`;
      console.error("[agent]", error);
      const kept = ctx;
      ctx = newCtx();
      runGreedy(s, buildPerception(s, s.simNow, events), ctx.apply);
      ctx.actions = [...kept.actions, ...ctx.actions];
      ctx.rejected = [...kept.rejected, ...ctx.rejected];
      mode = "fallback";
      summary = greedySummary(ctx);
    }
  }

  // 5. GÜNLÜĞE YAZ
  const log: AgentLog = {
    id: nextId(s, "log"),
    ts: t,
    trigger: triggerText(events) || "Ajan",
    mode,
    actions: ctx.actions,
    rejected: ctx.rejected,
    systemActions,
    summary,
    durationMs: Date.now() - started,
    error,
  };
  s.agentLogs.unshift(log);
  if (s.agentLogs.length > MAX_LOGS) s.agentLogs.length = MAX_LOGS;
  return log;
}
