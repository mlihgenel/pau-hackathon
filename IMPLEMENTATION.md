# KapıKolu: Detaylı Uygulama Planı (IMPLEMENTATION.md)

> **Bu dosya hakkında:** `PLAN.md`'deki ürün planının kod düzeyindeki karşılığı. Kararlar değiştikçe güncellenir.
>
> **Nasıl kullanılır:** Her iki kişi önce **Bölüm 1-3**'ü okur (kurulum + ortak sözleşme). Sonra Kişi A **Bölüm 4**'ü, Kişi B **Bölüm 5**'i kendi AI asistanına verir. Entegrasyon ve demo için **Bölüm 6-8**.
>
> Doğrulanan sürümler (2026-11-28, `npm view`): next 16.4.6 · @anthropic-ai/sdk 1.14.0 (peer: zod ^3.25 || ^4) · zod 4.6.7 · swr 2.5.1 · tailwindcss 4.3.5 · shadcn 4.23.1 · vitest 5.1.2 · tsx 4.23.15 · Node 22.22.

---

## 0. Bağlam ve PLAN.md'den sapmalar

**Neden bu doküman:** PLAN.md ne yapılacağını ve neden yapılacağını anlatıyor. Bu doküman ise iki kişinin aynı anda, birbirini beklemeden ve çakışmadan kod yazabilmesi için gereken her şeyi veriyor: dosya sahipliği, tipler, API sözleşmeleri, algoritmalar, prompt'lar, SDK çağrıları ve kontrol noktaları.

**Kritik strateji:** Önce **LLM'siz uçtan uca çalışan sistem** kurulur (çözümleyici + kurallar + greedy yedek). LLM katmanı bunun üstüne eklenir. Böylece 13:15'te demo LLM olmadan bile çalışır, 13:45 zaman sınırı da bir risk olmaktan çıkar.

PLAN.md'den bilinçli sapmalar (gerekçeleriyle):

| # | Sapma | Gerekçe |
|---|---|---|
| 1 | Zaman `Date` değil, `SimTime = number` (demo gününün 00:00'ından itibaren **dakika**) | Saat dilimi hatası olmaz, simüle saat bir tam sayı olur, testler deterministik çalışır |
| 2 | Aynı anda birden fazla manuel durum aktifse **en son oluşturulan** geçerli olur | Hoca fikrini değiştirdiğinde ("Rahatsız Etmeyin" dedi, sonra "Temizlenebilir"e bastı) son söz geçerli olmalı. PLAN'daki öncelik sırası (manuel > kural > ders > bilinmiyor) korunuyor |
| 3 | Hoca notları ayrı bir varlıkta tutulur: `StaffNote` (task_type ve urgent bilgisi de burada) | Hem "personele not bırak" hem doğal dil `staff_note` aynı yoldan görev talimatına akar |
| 4 | Yeni görev durumu `planned` ve yeni varlık `RoomFlag` (odada / giremedim / ertelendi) | Demo adım 2'deki "15:00 için talimatlı görev planlandı" ve "Odada" sonrası yeniden planlama için gerekli |
| 5 | Ajana 5. araç eklendi: `cancel_task` | "Yük dengesizliğinde görevleri yeniden dağıtır" davranışı iptal etmeden yapılamaz |
| 6 | BİLİNMİYOR (sarı) odalar düşük öncelikle atanabilir, talimata "Önce kapıyı çalın" eklenir | Uygulamayı kullanmayan ve o gün dersi olmayan hocanın odası hiç temizlenmemiş olmaz |
| 7 | Akademisyen sayısı 14 değil 20 (13 öğretim üyesi + 7 Arş. Gör.) | 16 ofisin 3'ü ortak oda (2-3 kişi) olunca 14 kişi aritmetik olarak yetmiyor |
| 8 | Demo günü **Çarşamba 2026-12-02**. Saat atlatıldığında, atlanan sürede bitmesi gereken görevler "simülasyon" etiketiyle tamamlanmış sayılır | Pazartesi seçilirse her oda "3 gündür temizlenmedi" görünür. Otomatik tamamlama olmazsa 10:50'ye atlarken personel sabah görevlerinde takılı kalır |
| 9 | Ek dosyalar: `lib/time.ts, rules.ts, tasks.ts, clock.ts, snapshot.ts, parse.ts, summary.ts, client.ts`, `api/reset`, `api/settings` | Sorumluluklar ayrışır, iki kişi aynı dosyaya dokunmaz |
| 10 | Gizlilik kural denetimi: personelin göreceği metinde "derste / toplantıda / izinde" gibi ifadeler geçerse araç çağrısı reddedilir | "Konum değil, izin paylaşılır" ilkesi prompt'a güvenmek yerine kodla garanti edilir |

---

## 1. Kurulum (Kişi A, 11:30-11:45)

`create-next-app` dolu bir klasörü kabul etmiyor (PLAN.md ve problem.txt çakışır). Bu yüzden geçici bir klasörde oluşturulup taşınır:

```bash
cd ~/Desktop/pau-hackathon && git pull
npx create-next-app@latest kapikolu-tmp --ts --tailwind --app --no-src-dir --import-alias "@/*" --use-npm --yes
rsync -a --exclude .git --exclude node_modules kapikolu-tmp/ ./ && rm -rf kapikolu-tmp
npm install
npm i @anthropic-ai/sdk zod swr
npm i -D vitest tsx
npx shadcn@latest init -d
npx shadcn@latest add button card badge dialog textarea input select tabs scroll-area separator sonner
mkdir -p lib data components
git check-ignore .env.local   # çıktı ".env.local" olmalı (şablon .env* satırını içerir)
npm run dev                   # http://localhost:3000
```

- **Bütün bağımlılıkları A kurar ve hemen push eder.** B `package.json`'a dokunmaz, böylece merge çakışması olmaz.
- B: `.env.local` dosyasını oluşturur. Anahtar git üzerinden paylaşılmaz, demo tek laptoptan yapılır.
  ```
  ANTHROPIC_API_KEY=sk-ant-...
  LLM_MODEL=claude-opus-5-5
  LLM_TIMEOUT_MS=25000
  AGENT_EFFORT=medium
  ```
- `lib/` içindeki dosyalar birbirini **göreli import** ile çağırır (`./types`). Böylece vitest ve tsx alias ayarı gerektirmeden çalışır. `@/` alias'ı yalnızca `app/` ve `components/` içinde kullanılır.
- **İstemci bileşenleri** yalnızca `lib/types.ts`, `lib/time.ts` ve `lib/client.ts` dosyalarını import eder. `store.ts` ya da `llm.ts` istemciye girerse build kırılır.
- Git akışı: herkes kendi dosyalarında çalışır, küçük ve sık commit atar: `git pull --rebase && git push`.

---

## 2. Dosya sahipliği

| Dosya | Sahip | Not |
|---|---|---|
| `lib/types.ts`, `lib/time.ts` | A (içerik bu dokümanda hazır) | 11:45'te push. Değişiklik isteyen diğerine haber verir |
| `lib/store.ts`, `lib/seed.ts`, `lib/availability.ts`, `lib/rules.ts`, `lib/tasks.ts`, `lib/clock.ts`, `lib/snapshot.ts`, `lib/client.ts` | A | |
| `app/api/{state,status,tasks/[id],clock,reset,settings}/route.ts` | A | |
| `app/page.tsx`, `app/demo/page.tsx`, `components/*` | A | |
| `data/seed.json` | B | A'nın `seed.ts`'i Zod ile doğrular |
| `lib/llm.ts`, `lib/parse.ts`, `lib/scoring.ts`, `lib/dispatcher.ts`, `lib/agent.ts`, `lib/events.ts`, `lib/summary.ts` | B | |
| `app/api/{parse,agent/run,summary}/route.ts` | B | |
| `lib/__tests__/*.test.ts`, `scripts/scenario.ts` | A testler, B senaryo | |

**Bekleme yaratmayan stub'lar:**
- A, 11:45'te `lib/events.ts` dosyasını şu stub ile push eder: `export function emit(e: AgentEvent) { getState().agent.pending.push(e); }`. B daha sonra dosyanın gövdesini değiştirir, imza aynı kalır.
- B, A'nın `roomAvailability` fonksiyonu gelene kadar `scoring.ts`'i sahte veriyle yazabilir. A bu fonksiyonu en geç 12:30'da push eder.

---

## 3. Ortak sözleşme

### 3.1 `lib/types.ts` (aynen kopyalanır)

```ts
export type SimTime = number; // dakika; 0 = demo günü (2026-12-02) 00:00. Geçmiş için negatif.

export type RoomType = "office" | "classroom";
export interface Room {
  id: string; code: string; type: RoomType; floor: 1 | 2; x: number; y: number;
  lastCleanedAt: SimTime | null; lastCleanedBy: string | null;
}

export type Role = "academic" | "staff" | "admin";
export interface User { id: string; name: string; role: Role; roomIds: string[]; floor?: 1 | 2 }

export type ManualStatus = "DND" | "CLEAN_OK" | "SKIP";
export interface StatusOverride {
  id: string; userId: string; status: ManualStatus;
  from: SimTime; until: SimTime; source: "button" | "nl" | "qr"; createdAt: SimTime;
}
export interface StaffNote {           // hocadan personele not → görev talimatı
  id: string; userId: string; roomId: string; text: string;
  from: SimTime; until: SimTime; taskType: TaskType | null; urgent: boolean;
}
export interface Rule { userId: string; weekday: number; start: string; end: string; status: "DND" } // weekday 1=Pzt..7=Paz
export interface Lecture { id: string; course: string; userId: string; roomId: string; weekday: number; start: string; end: string }

export interface RoomFlag {            // odaya bağlı geçici engel
  id: string; roomId: string; kind: "occupied" | "blocked" | "deferred";
  until: SimTime; reason: string; by: string;
}

export type Availability = "AVAILABLE" | "NOT_NOW" | "SKIP" | "UNKNOWN";
export interface RoomAvailability {
  roomId: string; status: Availability;
  windowEnd: SimTime | null;           // AVAILABLE ise pencerenin bitişi
  reason: string;                      // iç gerekçe: "Derste (MAT101)". SADECE yönetici/ajan görür
  publicLabel: string;                 // personel: "11:30'a kadar uygun" / "Şu an uygun değil"
  notes: string[]; urgent: boolean; taskTypeHint: TaskType | null;
}

export type TaskType = "light" | "normal" | "deep";   // 10 / 20 / 35 dk
export type TaskStatus = "planned" | "assigned" | "in_progress" | "done" | "occupied" | "blocked" | "cancelled";
export interface Task {
  id: string; roomId: string; staffId: string | null; status: TaskStatus;
  priority: number; taskType: TaskType; instructions: string; reason: string;
  windowEnd: SimTime | null; scheduledFor: SimTime | null;
  createdBy: "agent" | "fallback" | "single" | "manual" | "system";
  createdAt: SimTime; startedAt: SimTime | null; doneAt: SimTime | null; simulated?: boolean;
}

export type CleanState = "CLEAN" | "DIRTY" | "ASSIGNED" | "CLEANING" | "SKIPPED";

export interface AgentEvent {
  type: "status_changed" | "task_started" | "task_done" | "task_occupied" | "task_blocked"
      | "clock" | "morning_plan" | "tick" | "manual" | "reset";
  at: SimTime; text: string;           // Türkçe, günlükte "tetikleyici" olarak görünür
}
export interface AgentAction { tool: string; input: unknown; ok: boolean; result: string }
export interface AgentLog {
  id: string; ts: SimTime; trigger: string; mode: "llm" | "single" | "fallback";
  actions: AgentAction[]; rejected: AgentAction[]; systemActions: string[];
  summary: string; durationMs: number; error: string | null;
}
export interface Notification { id: string; userId: string; text: string; ts: SimTime; kind?: "suggest_slot"; payload?: unknown }

export interface Settings { llmEnabled: boolean; agentMode: "tools" | "single"; autoCompleteOnJump: boolean }

export interface AppState {
  simNow: SimTime; seq: number;
  rooms: Room[]; users: User[]; rules: Rule[]; lectures: Lecture[];
  overrides: StatusOverride[]; notes: StaffNote[]; flags: RoomFlag[];
  tasks: Task[]; agentLogs: AgentLog[]; notifications: Notification[];
  settings: Settings;
  agent: { running: boolean; pending: AgentEvent[]; timer: ReturnType<typeof setTimeout> | null; lastRunAt: SimTime | null };
}

export interface RoomView extends Room { availability: RoomAvailability; cleanState: CleanState; activeTask: Task | null; staffName: string | null; daysSinceClean: number | null }
export interface Metrics { coveragePct: number; cleanedToday: number; needToday: number; occupiedToday: number; overdueOffices: number; agentRuns: number; llmRuns: number; fallbackRuns: number; rejectedTotal: number }
export interface Snapshot {
  simNow: SimTime; rooms: RoomView[]; users: User[]; tasks: Task[]; lectures: Lecture[];
  notes: StaffNote[]; overrides: StatusOverride[];
  agentLogs: AgentLog[];               // son 30, yeniden eskiye
  notifications: Notification[]; settings: Settings; agentRunning: boolean; metrics: Metrics;
  team: { staffId: string; name: string; roomCode: string | null; status: "idle" | "assigned" | "in_progress" }[];
}
```

### 3.2 `lib/time.ts` (saf fonksiyonlar, istemci ve sunucuda ortak)

```ts
export const DEMO_DATE = "2026-12-02";  // Çarşamba
export const DEMO_WEEKDAY = 3;          // 1=Pzt
export const DAY = 1440, DAY_START = "08:00", DAY_END = "18:00", MIN_GAP = 15;
export const TASK_MIN: Record<TaskType, number> = { light: 10, normal: 20, deep: 35 };
dayIndex(t) = Math.floor(t / DAY);  minuteOfDay(t) = ((t % DAY) + DAY) % DAY
weekdayOf(t)  = ((DEMO_WEEKDAY - 1 + dayIndex(t)) % 7 + 7) % 7 + 1
hhmmToMin("13:30") = 810;  at(day, "13:30") = day*DAY + 810;  fmtHHMM(t) = "13:30"
dateToDay("2026-12-03") = 1   // Date.UTC farkı / 86400000. Saat diliminden bağımsız
dayToDate(1) = "2026-12-03";  fmtTR(t) = "Çar 13:30";  endOfDay(t) = at(dayIndex(t), DAY_END)
```

### 3.3 API sözleşmesi

Bütün route dosyalarında: `export const dynamic = "force-dynamic";` ve `export const runtime = "nodejs";`. Next 16'da dinamik `params` bir **Promise**: `const { id } = await ctx.params`.

| Route | Gövde | Yanıt | Yan etki |
|---|---|---|---|
| `GET /api/state` | | `Snapshot` | yok |
| `POST /api/status` | `{userId, source, items:[{status, from, until}], note?: {text, taskType, urgent} \| null}` ya da `{userId, clear: true}` | `{ok}` | Override'ları yazar, kapsadığı eski override'ları siler, `StaffNote` ekler, `syncPlannedTasks`, `emit(status_changed)` |
| `POST /api/parse` | `{userId, text}` | `{ok, result: ParseResult, items:[{status, from, until, label}], warnings: string[]}` ya da `{ok:false, error}` | **Kaydetmez.** Onaydan sonra istemci `/api/status`'a `source:"nl"` ile gönderir |
| `POST /api/tasks/[id]` | `{action: "start"\|"done"\|"occupied"\|"blocked", staffId}` | `{ok, task}` ya da 409 `{ok:false, error}` | Bölüm 4.5'teki durum geçişleri, `emit(...)` |
| `POST /api/clock` | `{action:"advance", minutes}` ya da `{action:"set", time:"HH:MM"}` (yalnızca ileri) | `{ok, simNow}` | `advanceTo` (Bölüm 4.6) |
| `POST /api/reset` | | `{ok}` | `resetState()`, saat 08:45 |
| `POST /api/settings` | `Partial<Settings>` | `{ok, settings}` | |
| `POST /api/agent/run` | | `{ok}` | `emit({type:"manual"})` |
| `POST /api/summary` | | `{ok, summary:{baslik, ozet, oneriler[]}, metrics, mode:"llm"\|"template", verified: boolean}` | |

---

## 4. Kişi A: Çekirdek ve Arayüz

### 4.1 `lib/store.ts` + `lib/seed.ts` (11:45-12:05)

```ts
const g = globalThis as unknown as { __kapikolu?: AppState };
export function getState(): AppState { return (g.__kapikolu ??= createInitialState()); }
export function resetState(): AppState { g.__kapikolu = createInitialState(); return g.__kapikolu; }
export function nextId(s: AppState, p: string) { return `${p}-${++s.seq}`; }
```
- `createInitialState()`: `import seed from "../data/seed.json"` → `SeedSchema.parse(seed)` (Zod) → **referans bütünlüğü kontrolü** (lecture.userId, roomId, user.roomIds gerçekten var mı; yoksa `throw` ile anlamlı bir hata) → seed içindeki `"HH:MM"` ve `{daysAgo, time}` değerleri SimTime'a çevrilir → `simNow = at(0, "08:45")`, `settings = {llmEnabled: true, agentMode: "tools", autoCompleteOnJump: true}`.
- Seed değişince "Sıfırla"ya basmak yeterli (HMR yeni JSON'u getirir).

### 4.2 `lib/availability.ts` (12:05-12:30). Sistemin kalbi

**Kişisel durum** `personalStatus(s, userId, t)` → `{status, until, reason}`:
1. Aktif override (`from ≤ t < until`) varsa, **en son `createdAt`** olanı alınır: DND → NOT_NOW(until) · SKIP → SKIP · CLEAN_OK → AVAILABLE(until)
2. Haftalık kural (`weekday` eşleşiyor ve saat aralığın içinde) → NOT_NOW(kural bitişi), gerekçe "Ofis saati"
3. Kullanıcının o saatte dersi var ve ders kendi ofisinde değil → AVAILABLE(ders bitişi), gerekçe `Derste (${course})`
4. Hiçbiri yoksa → UNKNOWN
- AVAILABLE durumunda `until = min(until, kullanıcının bir sonraki DND override'ının başlangıcı)`.

**Oda durumu** `roomAvailability(s, roomId, t)`:
- Aktif `RoomFlag` varsa → NOT_NOW(flag.until), `publicLabel: "Şu an uygun değil"`.
- **Sınıf:** O günün dersleri sıralanır. Ders sürüyorsa → NOT_NOW(ders bitişi), etiket "Derste". Değilse `gapEnd` = bir sonraki dersin başlangıcı ya da 18:00. `gapEnd - t < 15` ise NOT_NOW ("Sıradaki derse az kaldı"), değilse AVAILABLE(gapEnd).
- **Ofis** (sakinler = `roomIds` içinde bu oda olan akademisyenler):
  - SKIP olmayanların listesi boşsa → SKIP
  - İçlerinden biri bile NOT_NOW ise → NOT_NOW (**ortak oda kuralı:** en kısıtlayıcı durum geçerli)
  - Hepsi AVAILABLE ise → AVAILABLE(`windowEnd = min(until)`)
  - Diğer durumlarda → UNKNOWN
- `notes / urgent / taskTypeHint`: sakinlerin o gün aktif ya da yaklaşan `StaffNote`'larından toplanır.
- `publicLabel` hiçbir zaman gerekçeyi içermez: "11:30'a kadar uygun" · "Şu an uygun değil" · "Bugün gerek yok" · "Durum bilinmiyor: önce kapıyı çalın".

**Ek yardımcılar:**
- `needsCleaning(s, room, t)`: ofis için `lastCleanedAt < bugün 00:00`. Sınıf için bugün `lastCleanedAt`'ten sonra biten bir ders olması.
- `classroomWindows(s, roomId, day)`: en az 15 dakikalık boşlukların listesi (yönetici panelinde gösterilir).
- `cleanState(s, room, t)`: `in_progress` görev → CLEANING · `assigned`/`planned` görev → ASSIGNED · SKIP → SKIPPED · `needsCleaning` → DIRTY · aksi halde CLEAN.

### 4.3 `lib/rules.ts`: kesin kurallar ("garantiyi kod verir")

`validateAssignment(s, {roomId, staffId, taskType, instructions, reason}, t)` → `{ok:true} | {ok:false, code, message}`. Mesajlar Türkçedir ve ajanın kararını düzeltmesine yardım eder:

| Kod | Kural |
|---|---|
| `UNKNOWN_ROOM` / `UNKNOWN_STAFF` | Oda ya da personel yok veya rolü `staff` değil |
| `ROOM_NOT_AVAILABLE` | Oda durumu NOT_NOW ya da SKIP. "Rahatsız etmeyin" odasına **asla** görev atanmaz |
| `NOT_NEEDED` | `needsCleaning` false |
| `DUPLICATE_TASK` | Odada zaten `assigned` ya da `in_progress` bir görev var. (`planned` görev varsa yeni görev açılmaz, planlı görev atanmış hale getirilir) |
| `WINDOW_TOO_SHORT` | `windowEnd - t < TASK_MIN[taskType]`. Mesaj: "Pencere 12 dk; 'light' dene" |
| `STAFF_OVERLOADED` | Personelin açık görevi zaten 2 tane (MAX_QUEUE) |
| `PRIVACY_LEAK` | Görev bir ofisteyse ve `instructions`/`reason` şu kalıba uyuyorsa: `/\b(derste|dersteyken|toplantıda|izinde|izinli|evde|hastanede|yurt ?dışında)\b/i` |

Ek olarak: `validateNotify` (kullanıcı var, en fazla 280 karakter, aynı hocaya aynı gün en fazla 1 "zaman önerisi", personele giden mesajlarda PRIVACY_LEAK kontrolü) ve `validateDefer` (`until > t`, `until ≤ 18:00`).

### 4.4 `lib/tasks.ts`: görev yaşam döngüsü

- `createTask(s, input, createdBy)`: önce `validateAssignment` çalışır. Sonra odadaki `StaffNote`'lar talimatta yoksa **kod ekler** (hassas not her zaman talimata girer). UNKNOWN odaysa talimatın başına "Önce kapıyı çalın." eklenir. Personele bildirim gider: "Yeni görev: B-104 (11:30'a kadar)".
- `transition(s, taskId, action, staffId, t)`:
  - `start`: assigned → in_progress, `startedAt`
  - `done`: assigned | in_progress → done, `room.lastCleanedAt = t`, `lastCleanedBy`, `emit(task_done)`
  - `occupied`: → occupied, `RoomFlag{kind:"occupied", until: t+60}`, `emit(task_occupied, "A-212: personel hocayı odada buldu")`
  - `blocked`: → blocked, `RoomFlag{kind:"blocked", until: t+30}`, `emit(task_blocked)`
  - Geçersiz geçiş ya da başka bir personelin görevi → 409
- `revalidateOpenTasks(s, t)`: henüz başlamamış (`assigned`) görevlerin odası artık uygun değilse ya da pencere yetmiyorsa görev `cancelled` olur. Personele "A-205 görevi iptal: oda artık uygun değil" bildirimi gider. Döndürdüğü metin listesi `AgentLog.systemActions`'a yazılır.
- `syncPlannedTasks(s, t)`: bugün için ileri tarihli her CLEAN_OK override'ın odasında bir `planned` görev bulunmasını sağlar (`scheduledFor = from`, talimat = notlar). Override silinirse planlı görev de silinir.
- `autoCompleteForJump(s, t0, t1)`: `settings.autoCompleteOnJump` açıksa, açık görevlerden `windowEnd` (ya da `atama + TASK_MIN + 10`) değeri ≤ t1 olanlar `done` yapılır, `doneAt = min(windowEnd, t1) - 5`, `simulated: true`.

### 4.5 `lib/clock.ts`: `advanceTo(s, t1)`

1. `t0 = s.simNow`. t1 ≤ t0 ise hata döner (geri gitmek için yalnızca Sıfırla).
2. `(t0, t1]` aralığındaki sınırlar toplanır: ders başlangıç ve bitişleri ("B-104: ders bitti (10:50)"), override başlangıç ve bitişleri, 09:00'ın geçilmesi (`morning_plan`).
3. `autoCompleteForJump`, ardından `s.simNow = t1`, ardından `revalidateOpenTasks`.
4. Sınır varsa her biri için `emit(...)`. Sınır yoksa ve `t1 - lastRunAt ≥ 30` ise `emit(tick)`. (Debounce sayesinde hepsi tek bir ajan çalıştırmasında birleşir.)

### 4.6 `lib/snapshot.ts` ve `/api/state`

`buildSnapshot(s)`: her oda için `RoomView`, son 30 log, `team` şeridi ve `computeMetrics(s)` hesaplanır. Metrikler: `coveragePct = cleanedToday / needToday` (SKIP odalar hariç), `occupiedToday` (boşa giden ziyaret), `overdueOffices` (3 gün ya da daha fazla), ajan çalıştırma sayıları ve toplam ret sayısı. `computeMetrics` export edilir, B'nin özet modülü de bunu kullanır.

### 4.7 API route'ları (12:30-12:45)

Bölüm 3.3'teki tablo uygulanır. Her mutasyondan sonra `emit()` çağrılır. Route'lar yalnızca gövdeyi doğrular ve `lib/` fonksiyonlarını çağırır, iş mantığı route içinde tutulmaz.

**CP2 (12:45):** `curl -X POST localhost:3000/api/clock -d '{"action":"set","time":"10:50"}' -H 'content-type: application/json'` çalıştırılınca `GET /api/state` içinde B-104 `AVAILABLE`, `windowEnd` 11:30 olmalı.

### 4.8 Arayüz: `/demo` (12:45-13:45)

`lib/client.ts`:
- `useSnapshot()` = `useSWR<Snapshot>("/api/state", fetcher, { refreshInterval: 2000, revalidateOnFocus: false })`
- `post(path, body)` ardından `mutate()` (ekran 2 saniye beklemeden anında güncellenir)
- `STATUS_STYLE` renkleri: AVAILABLE emerald · NOT_NOW rose · SKIP zinc · UNKNOWN amber · CLEANING sky (+`animate-pulse`) · CLEAN emerald + ✓

`app/page.tsx` → `redirect("/demo")`. `app/demo/page.tsx` (`"use client"`), 1920×1080 projektör için:

```
┌──────────────────────── ClockBar ─────────────────────────────────────────────┐
│ Çar 2 Ara · 10:50   [+15 dk] [+1 sa] [09:00][10:50][13:00][15:00] [▶ Oynat]    │
│ [Sıfırla] [LLM: Açık ⏻] [Ajanı çalıştır]   🤖 Ajan düşünüyor…                   │
├────────────── grid-cols-[380px_380px_1fr] gap-6 ──────────────────────────────┤
│ PhoneFrame "Akademisyen"   PhoneFrame "Personel"       AdminPanel             │
│ AcademicPanel              StaffPanel                  (KPI + kat ızgarası +  │
│                                                         Ajan Günlüğü + özet)   │
└───────────────────────────────────────────────────────────────────────────────┘
```

| Bileşen | İçerik | Öncelik |
|---|---|---|
| `ClockBar` | Saat (`fmtTR`), +15/+1sa, hazır saatler, Oynat (her 2 sn'de `advance 5`, Durdur), Sıfırla, LLM aç/kapa, Ajanı çalıştır, `agentRunning` göstergesi | MUST |
| `PhoneFrame` | `rounded-[2.5rem] border-[10px] border-zinc-900 h-[760px] overflow-y-auto`, üst başlık | MUST |
| `AcademicPanel` | Kullanıcı seçici (varsayılan Dr. Ayşe), oda kartı (renk + etiket), **3 büyük buton** + süre çipleri (1 saat / Gün sonu / Özel dk), `NlStatusBox`, "Bugünkü dersleriniz", "Planlanan temizlik: 15:00 ✓ Talimat: …", bildirimler | MUST |
| `NlStatusBox` | Metin kutusu + "Anla" butonu → `/api/parse` → **"Şunu anladım" diyaloğu**: summary_tr, zaman çizelgesi (renkli satırlar: `09:10-13:00 🔴 Rahatsız Etmeyin`), personel notu, tip, acil, uyarılar → [Onayla] [Vazgeç] → `/api/status` `source:"nl"` | MUST |
| `StaffPanel` | Üstte sekmeler: **Fatma \| Ali \| Zeynep** (tek tık), `TeamStrip` ("Ali · B-104 temizliyor"), "Sıradaki görevlerim" (`TaskCard` listesi, önceliğe göre), bildirim toast'ları (sonner) | MUST |
| `TaskCard` | Büyük oda kodu, renk, "11:30'a kadar · 20 dk", ⚠️ talimat, 🤖 gerekçe (küçük, italik), butonlar **Başladım · Bitti · Odada · Giremedim** (h-14, ikonlu) | MUST |
| `AdminPanel` | KPI kartları (Kapsama %, Bugün temizlenen, Boşa giden ziyaret, Geciken oda), `FloorGrid` (2 kat), `AgentLog`, "AI günlük özeti" butonu ve kartı | MUST |
| `FloorGrid` / `RoomCard` | Her katta 8×2 ofis ızgarası + sınıf satırı. Kartta kod, renk, küçük ikon, aktif personel adı, "Temizlendi 11:05, Ali". Yönetici `reason` bilgisini tooltip'te görür | MUST |
| `AgentLog` | Yeniden eskiye. Satırda saat, tetikleyici, mod rozeti (`llm` mor / `single` mavi / `fallback` turuncu), ✓ eylemler, ✗ retler (kod + mesaj), sistem eylemleri, özet, süre | MUST |
| Personel "Kat görünümü" sekmesi (`FloorGrid` yeniden kullanılır, gerekçe gösterilmez) | | SHOULD |
| Hoca bildirimindeki "Yarın 12:00-13:00 uygun mu?" için [Evet] butonu → yarın için CLEAN_OK | | SHOULD |
| `/akademisyen`, `/personel`, `/yonetici` (aynı panel tam ekran) | | COULD |

**CP3 (13:15):** Üç panel canlı veriyle görünmeli. Butonlar çalışmalı, B'nin yedek algoritmasıyla görevler görünmeli.

### 4.9 Testler (`lib/__tests__/core.test.ts`, vitest, ~15 dk, zaman yoksa atlanır)
1. DND override → NOT_NOW · 2. Ders sürerken ofis AVAILABLE, `windowEnd` = ders bitişi · 3. Ortak odada tek bir DND → NOT_NOW · 4. Sınıfta 15 dakikadan kısa boşluk → NOT_NOW · 5. `validateAssignment` DND odasını `ROOM_NOT_AVAILABLE` ile reddeder · 6. PRIVACY_LEAK yakalanır · 7. Aynı odaya ikinci görev `DUPLICATE_TASK` alır. Çalıştırma: `npx vitest run`.

---

## 5. Kişi B: AI ve Sunum

### 5.1 `data/seed.json` (11:30-11:45). AI ile üretilir, elle kontrol edilir

Biçim (A'nın SeedSchema'sı ile birebir aynı):
```json
{
  "rooms":    [{ "id": "r-a205", "code": "A-205", "type": "office", "floor": 2, "x": 3, "y": 0, "lastCleaned": { "daysAgo": 1, "time": "16:30" } }],
  "users":    [{ "id": "u-ayse", "name": "Dr. Öğr. Üyesi Ayşe Yıldırım", "role": "academic", "roomIds": ["r-a205"] },
               { "id": "s-ali", "name": "Ali", "role": "staff", "roomIds": [], "floor": 1 }],
  "rules":    [{ "userId": "u-hakan", "weekday": 3, "start": "09:00", "end": "12:00", "status": "DND" }],
  "lectures": [{ "id": "l-1", "course": "MAT101", "userId": "u-x", "roomId": "r-b104", "weekday": 3, "start": "09:00", "end": "10:50" }],
  "overrides":[{ "userId": "u-ra5", "status": "DND", "from": "08:00", "until": "18:00" }]
}
```

**Senaryoyu taşıyan zorunlu öğeler** (gerisi serbest; isimler kurgusal):

| Öğe | Değer | Senaryodaki rolü |
|---|---|---|
| Ofisler | 1. kat: A-101..A-106, A-110 (ortak, 2 Arş. Gör.), A-120 (ortak, 2). 2. kat: A-201, A-202, A-203, A-205, A-207, A-212, A-214, A-220 (ortak, 3). Toplam 16 | |
| Sınıflar | B-101..B-104 (1. kat), B-201, B-202 (2. kat) | |
| Personel | `s-fatma` (2. kat), `s-ali` (1. kat), `s-zeynep` (1. kat), yönetici `u-admin` | |
| `u-ayse` | A-205, Çarşamba 15:00-16:50 dersi var | Demo adım 2 |
| `u-mehmet` | A-212, Çarşamba 10:30-12:20 dersi var (sistem odayı boş sanıyor) | Adım 4: "Odada" |
| B-104 | Çarşamba dersleri 09:00-10:50 ve 11:30-13:20 → 40 dakikalık pencere | Adım 3: Ali |
| Sabah planı | 3 hocanın 09:00-10:50 arası dersi var (ofisleri A-101, A-104, A-203). A-120'deki iki Arş. Gör. 09:00-12:00 labda | 09:00'da görev çıksın |
| Ortak oda kuralı | A-220'deki Arş. Gör.'lerden biri seed'de DND (08:00-18:00), diğer ikisi derste | Izgarada kırmızı |
| Haftalık kural | `u-hakan` (A-214) Çarşamba 09:00-12:00 DND, A-214 en son 3 gün önce temizlenmiş | Ajan: "Yarın 12-13 uygun mu?" |
| Geçmiş | Ofislerin çoğu dün temizlenmiş (`daysAgo:1`), sınıflar dün 17:30'da | |
| Perşembe | 3-4 ders (`weekday: 4`) | "Yarın" ifadelerini test etmek için |

Kontrol listesi: kimlikler benzersiz mi, her ofisin en az 1 sakini var mı, bir hocanın iki dersi çakışıyor mu, isimler gerçek kişilere ait mi. Kontrol `npm run dev` ile yapılır: seed bozuksa A'nın `seed.ts`'i anlamlı bir hata fırlatır.

### 5.2 `lib/llm.ts`

```ts
import Anthropic from "@anthropic-ai/sdk";
export const MODEL = process.env.LLM_MODEL ?? "claude-opus-5-5";
export const LLM_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS ?? 25_000);
export const AGENT_EFFORT = (process.env.AGENT_EFFORT ?? "medium") as "low" | "medium" | "high";
const g = globalThis as unknown as { __anthropic?: Anthropic };
export const llm = () => (g.__anthropic ??= new Anthropic({ timeout: LLM_TIMEOUT_MS, maxRetries: 1 })); // TS: ms
export const llmConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);
```

Claude Opus 5.5 için notlar:
- `thinking` parametresi **gönderilmez**. Adaptive thinking zaten açık, `disabled` ise 400 döndürür. Derinlik yalnızca `output_config.effort` ile ayarlanır. Bu modelde varsayılan `medium`, yine de açıkça yazılır.
- `tool_choice: any/tool` 400 döndürür. `auto` + `strict: true` + prompt'ta yönlendirme kullanılır.
- Her çağrıya `betas: ["server-side-fallback-2026-07-01"], fallbacks: "default"` eklenir (refusal durumunda sunucu başka modelde tekrar dener). Ardından `stop_reason` kontrol edilir.
- Hatalar tipli olarak yakalanır: `Anthropic.AuthenticationError` → yedek algoritma (doğrulama adımı 7), `Anthropic.RateLimitError` / `APIError` / abort → yedek algoritma.
- Model `claude-haiku-5-5`'e çevrilirse `fallbacks: "default"` zararsızdır (Haiku'da etkisi yok). Liste biçiminde verilirse 400 döner, kullanılmaz.

### 5.3 (A) Doğal dil ayrıştırma: `lib/parse.ts` + `app/api/parse/route.ts` (11:45-12:45)

```ts
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

const Interval = z.object({
  date: z.string().describe("YYYY-MM-DD"),
  start: z.string().describe("HH:MM, 24 saat"),
  end: z.string().describe("HH:MM, 24 saat"),
  status: z.enum(["DND", "CLEAN_OK", "SKIP"]),
});
export const ParseSchema = z.object({
  intervals: z.array(Interval),
  staff_note: z.string().nullable(),
  task_type: z.enum(["light", "normal", "deep"]),
  urgent: z.boolean(),
  summary_tr: z.string(),
  needs_clarification: z.string().nullable(),
});
// Not: şemada .min/.max/.regex kullanılmaz (structured output kısıtları). Doğrulama kodda yapılır.

const res = await llm().beta.messages.parse({
  model: MODEL, max_tokens: 16000,
  betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
  output_config: { effort: "low", format: betaZodOutputFormat(ParseSchema) },
  system: PARSE_SYSTEM,
  messages: [{ role: "user", content: userMsg }],
});
if (res.stop_reason === "refusal") → { ok:false, error:"Anlayamadım, lütfen butonları kullanın." }
if (!res.parsed_output)            → aynı hata (max_tokens ya da şema dışı yanıt)
```

`userMsg`: `Şimdi: 2026-12-02 Çarşamba 09:10. Bugünkü derslerin: MAT201 15:00-16:50 (B-201). Yarınki derslerin: … Metin: """<hocanın yazdığı metin>"""`

`PARSE_SYSTEM`:
```
Akademisyenin yazdığı serbest Türkçe metni, ofisinin temizlik durumu için zaman aralıklarına çevir.
Durumlar: DND = rahatsız etmeyin / odadayım, temizlenmesin. CLEAN_OK = temizlenebilir / odada değilim.
SKIP = bugün temizliğe gerek yok.
- Saatler 24 saat biçiminde (HH:MM). Mesai 08:00-18:00. "gün sonu" = 18:00. "öğleden sonra" = 13:00-17:00.
- "13'e kadar" ifadesinde başlangıç şimdiki saattir.
- "X'te dersim var, o zaman temizlensin": verilen ders programındaki o dersin başlangıç-bitiş saatleri CLEAN_OK olur.
- Metinde açıkça ya da dolaylı olarak söylenmeyen zamanlar için aralık üretme.
- Personele talimat ("kâğıtlara dokunmasınlar", "sadece çöp") staff_note alanına gider. Yoksa null.
- "sadece çöp" → light. "detaylı/kapsamlı" → deep. Diğer durumlar → normal.
- Dökülme, kırılma, koku gibi durumlar → urgent: true.
- summary_tr "Şunu anladım:" ile başlar, saatleri içeren 1-2 cümledir.
- Belirsizlik varsa needs_clarification alanına kısa bir soru yaz, ama yine de en makul yorumu üret.
```

**Kodda doğrulama** (`validateParse(result, now)` → `{items, warnings}`): HH:MM biçimi, `start < end`, tarih bugün ile +7 gün arasında olmalı. Başlangıç şimdiden önceyse şimdiye çekilir. Bitişi geçmişte kalan aralık atılır. Atılan her şey `warnings`'e yazılır ve diyalogda görünür. Kayıt yalnızca kullanıcı onayından sonra yapılır.

**Test tablosu** (her biri bir kez denenir, sonuçlar not edilir):

| Girdi (09:10'da) | Beklenen |
|---|---|
| Bugün 13'e kadar sınav okuyorum, rahatsız etmeyin. 15'te dersim var, o zaman temizlensin. Kâğıtlara dokunmasınlar. | DND 09:10-13:00, CLEAN_OK 15:00-16:50, not "Kâğıtlara dokunmayın", normal |
| Bugün odama gerek yok | SKIP 09:10-18:00 |
| Kahve döküldü, şimdi temizlenebilir | CLEAN_OK 09:10-10:10, urgent |
| Yarın 10-12 arası odada olmayacağım | CLEAN_OK 2026-12-03 10:00-12:00 |
| Öğleden sonra odada toplantım var | DND 13:00-17:00 |
| Sadece çöpleri alsınlar, masaya dokunmasınlar | Aralık yok, not var, light → yalnızca `StaffNote` kaydedilir |

Arada **10 dakikalık saha görüşmesi** (PLAN §1.5).

### 5.4 `lib/scoring.ts`: algılama (12:45-13:00)

`buildPerception(s, t)` → `{ now, events, staff[], candidates[], openTasks[], overdue[], hasWork }`
- **Aday:** `needsCleaning` ve durumu AVAILABLE ya da UNKNOWN olan, `assigned`/`in_progress` görevi bulunmayan odalar. Zamanı gelmiş `planned` görevler de aday olur.
- **Skor (0-100, kırılımıyla birlikte):**

| Etken | Puan |
|---|---|
| Ofis: son temizlikten bu yana geçen gün | `min(45, 15 × gün)`. Hiç temizlenmemişse 45 |
| Sınıf: ders sonrası kirli | +30. Bir sonraki ders 60 dakikadan yakınsa +20 |
| Pencerenin kapanmasına kalan süre | ≤30 dk: +25 · ≤60 dk: +15 · daha fazla: +5 |
| Acil not | +40 |
| UNKNOWN durum | −20 |

- `suggestedType`: kalan süre < 25 dk ise `light`, değilse `taskTypeHint ?? "normal"`.
- Personel bilgisi: `{id, name, floor, pos (son ya da aktif görevin odası, yoksa kat varsayılanı), openTasks, active}`. Mesafe: `10 × |kat farkı| + |dx| + |dy|`.
- `overdue`: 3 gün ya da daha uzun süredir temizlenmemiş ofisler ve sakinleri.
- `hasWork = candidates.length > 0 && boşta personel var`, ya da yeni bir `overdue` kaydı var. False ise LLM çağrılmaz, günlüğe de bir şey yazılmaz.

### 5.5 `lib/dispatcher.ts`: greedy yedek algoritma (13:00-13:10)

```
adaylar skor sırasına göre (azalan):
  personel = argmin over (openTasks < 2) of (openTasks*20 + mesafe(personel, oda))
  tip = suggestedType;  createTask(..., createdBy:"fallback",
        reason: `Öncelik ${skor}; ${mesafe<5 ? "en yakın personel" : "uygun personel"}; pencere ${kalan} dk.`)
  ret gelirse sıradaki adaya geçilir
overdue için: validateNotify geçerse hocaya şablon mesaj gider ("Odanız 3 gündür temizlenemedi. Yarın 12:00-13:00 uygun mu?")
```
Deterministiktir ve aynı girdiye her seferinde aynı çıktıyı verir.

### 5.6 `lib/events.ts`: olay → ajan (13:10-13:15)

```ts
const DEBOUNCE_MS = 1200;
export function emit(e: AgentEvent) {
  const s = getState(); s.agent.pending.push(e);
  if (s.agent.timer) clearTimeout(s.agent.timer);
  s.agent.timer = setTimeout(() => void flush(), DEBOUNCE_MS);   // timer state'te (HMR'a dayanıklı)
}
async function flush() {
  const s = getState(); if (s.agent.running) return;              // bitince tekrar flush edilir
  const events = s.agent.pending.splice(0); if (!events.length) return;
  s.agent.running = true;
  try { await runCoordinator(events); }
  catch (e) { console.error("[agent]", e); }
  finally { s.agent.running = false; s.agent.lastRunAt = s.simNow; if (s.agent.pending.length) void flush(); }
}
```

**CP3 (13:15):** Bu noktada `runCoordinator` yalnızca greedy ile çalışır ve sistem **LLM olmadan uçtan uca** ayaktadır.

### 5.7 (B) Koordinatör Ajanı: `lib/agent.ts` (13:15-13:45)

**`runCoordinator(events)` akışı:**
```
ctx = { actions:[], rejected:[], systemActions:[], cancelled:false }
1. ALGILA (kod):   systemActions += revalidateOpenTasks + syncPlannedTasks;  p = buildPerception(s)
2. hasWork yoksa (ve systemActions boşsa) → dön
3. KARAR VER:      LLM kapalıysa ya da anahtar yoksa → greedy
                   değilse try { agentMode === "single" ? runSingle(p, ctx) : runTools(p, ctx) }
                   catch / zaman aşımı / refusal → ctx.cancelled = true; ctx2 ile greedy(buildPerception(s))
                   (zaman aşımından önce uygulanmış geçerli eylemler korunur ve günlüğe yazılır)
4. DOĞRULA + UYGULA: her araç çağrısı ctx.apply(...) içinden geçer (aşağıda)
5. GÜNLÜĞE YAZ:    AgentLog{trigger: events.map(e=>e.text).join(" · "), mode, actions, rejected, systemActions, summary, durationMs, error}
```

**Araçlar** (`betaZodTool`, `strict: true`, `run` gövdeleri **senkron**, yani doğrulama ile uygulama arasında `await` yok ve işlem atomik):
```ts
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";

const assignTask = betaZodTool({
  name: "assign_task",
  description: "Bir odayı bir personele temizlik görevi olarak ata. Kod kesin kuralları denetler; ihlal varsa 'REDDEDİLDİ (KOD): ...' döner, o zaman kararını düzelt.",
  strict: true,
  inputSchema: z.object({
    staff_id: z.string(), room_id: z.string(),
    priority: z.number().int().describe("0-100; adayın skorunu temel al"),
    task_type: z.enum(["light", "normal", "deep"]),
    instructions: z.string().describe("Personele kısa Türkçe talimat; oda notlarını dahil et"),
    reason: z.string().describe("Personelin göreceği tek cümlelik gerekçe. Hocanın nerede olduğunu YAZMA."),
  }),
  run: (i) => ctx.apply("assign_task", i, () => createTask(s, mapAssign(i), "agent")),
});
// cancel_task({task_id, reason})        yalnızca başlamamış görevler
// notify({user_id, message})            validateNotify
// defer({room_id, until: "HH:MM", reason}) → RoomFlag{kind:"deferred"}
// flag_admin({message})                 → yöneticiye bildirim
```
```ts
function apply(tool, input, fn): string {          // ctx üzerinde
  if (ctx.cancelled) return "İPTAL: çalıştırma zaman aşımına uğradı.";
  const r = fn();
  const entry = { tool, input, ok: r.ok, result: r.ok ? r.message : `${r.code}: ${r.message}` };
  (r.ok ? ctx.actions : ctx.rejected).push(entry);
  return r.ok ? `OK: ${r.message}` : `REDDEDİLDİ (${r.code}): ${r.message}`;
}
```

**Tool Runner çağrısı:**
```ts
const controller = new AbortController();
const timer = setTimeout(() => { ctx.cancelled = true; controller.abort(); }, LLM_TIMEOUT_MS);
try {
  const final = await llm().beta.messages.toolRunner({
    model: MODEL, max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: { effort: AGENT_EFFORT },
    max_iterations: 5,
    system: AGENT_SYSTEM,
    tools: [assignTask, cancelTask, notify, defer, flagAdmin],
    messages: [{ role: "user", content: JSON.stringify(perceptionForLLM(p)) }],
  }, { signal: controller.signal });
  if (final.stop_reason === "refusal") throw new Error("refusal");
  return final.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map(b => b.text).join("\n");
} finally { clearTimeout(timer); }
```
- `perceptionForLLM`: kompakt JSON (İngilizce anahtar, Türkçe değer). İçinde `now: "Çar 10:50"`, `events`, `staff`, `candidates` (`room_id`, `code`, `type`, `status`, `why`, `window_end`, `minutes_left`, `score`, `score_breakdown`, `notes`, `urgent`, `suggested_type`), `open_tasks`, `overdue` bulunur. `why` alanı iç gerekçeyi taşır (ör. "Derste (MAT101)"). Ajan bunu görür, çünkü karar için gerekli. Gizlilik çıktı tarafında `PRIVACY_LEAK` kuralıyla korunur.
- `strict: true` şema yüzünden 400 dönerse (`additionalProperties` hatası): önce `z.strictObject` denenir, o da olmazsa `strict` kaldırılır. `betaZodTool` girdiyi `run` çağrılmadan önce zaten Zod ile doğruluyor.
- `fallbacks` ya da `max_iterations` tip hatası verirse `tsc` mesajına bakılır. Gerekirse `fallbacks` çıkarılır, kritik değil.

**`AGENT_SYSTEM`:**
```
Sen KapıKolu'nun Temizlik Koordinatör Ajanısın. Bir fakülte binasında temizlik personeline görev dağıtıyorsun.
Her çalıştırmada binanın anlık durumu JSON olarak verilir: personel, temizlenmesi gereken aday odalar
(skor, zaman penceresi ve notlarla), açık görevler ve son olaylar.

Yapman gerekenler:
1. Boşta ya da az yüklü personele en uygun adayları assign_task ile ata. Bir personelin en fazla 2 açık görevi olur.
2. Skoru yüksek ve penceresi kapanmak üzere olan odaları öne al. Pencere 25 dakikadan kısaysa task_type "light" seç.
3. Aynı kattaki ve yakındaki personeli tercih et.
4. Notlarda acil bir durum varsa (dökülme vb.) o odayı en öne al.
5. Oda notlarını (ör. "masaya dokunmayın") talimata mutlaka yaz.
6. overdue listesindeki her hocaya notify ile kibar bir zaman önerisi gönder. Örnek: "Odanız 3 gündür temizlenemedi. Yarın 12:00-13:00 uygun mu?"
7. Yük dengesiz dağılmışsa başlamamış bir görevi cancel_task ile iptal edip başka bir personele ata.
8. Durumu UNKNOWN olan odaları ancak AVAILABLE aday kalmadıysa ata.
9. Yapılacak bir şey yoksa araç çağırma.

Kurallar (kod da denetler; ihlal eden çağrı REDDEDİLDİ ile döner, o durumda kararını düzelt):
- Yalnızca candidates listesindeki odalara görev ata. NOT_NOW ya da SKIP durumundaki odaya asla görev atama.
- Bir odada aynı anda yalnızca bir açık görev olabilir.
- Görev süresi pencereden uzun olamaz (light 10, normal 20, deep 35 dk).
Gizlilik: Personelin göreceği metinlerde (instructions, reason, personele giden notify) hocanın nerede olduğunu
ya da ne yaptığını yazma ("derste", "toplantıda" gibi). Sadece odanın ne zamana kadar uygun olduğunu söyle.
Üslup: Türkçe, kısa ve saygılı. Gerekçe tek cümle olsun, ör. "En yakın sensin, pencere 40 dk."
Verimlilik: Bütün araç çağrılarını mümkünse tek turda, paralel olarak yap. Bitirdiğinde 1-2 cümlelik Türkçe bir özet yaz.
```

**13:45 zaman sınırı: Plan B, `runSingle`** (`settings.agentMode = "single"`, ClockBar'dan değiştirilebilir):
```ts
const PlanSchema = z.object({
  assignments: z.array(z.object({ staff_id: z.string(), room_id: z.string(), priority: z.number().int(),
    task_type: z.enum(["light","normal","deep"]), instructions: z.string(), reason: z.string() })),
  cancellations: z.array(z.object({ task_id: z.string(), reason: z.string() })),
  notifications: z.array(z.object({ user_id: z.string(), message: z.string() })),
  admin_flags: z.array(z.string()),
  summary: z.string(),
});
// llm().beta.messages.parse({ ..., output_config: { effort: AGENT_EFFORT, format: betaZodOutputFormat(PlanSchema) } })
// Her öğe aynı ctx.apply ve validator'lardan geçer; mode = "single".
```

**Gecikme:** İlk denemede süre ölçülür. 12 saniyeyi aşıyorsa önce `AGENT_EFFORT=low` yapılır. Model değişikliği (`LLM_MODEL=claude-sonnet-5-5` ya da `claude-haiku-5-5`) ekibin kararıdır (PLAN §3.3). Demo sırasında "🤖 Ajan düşünüyor…" göstergesi beklemeyi görünür ve anlamlı kılar.

### 5.8 (C) Yönetici günlük özeti: `lib/summary.ts` (13:45-14:15 arası, ~15 dk)

- Sayıları `computeMetrics(s)` hesaplar (kod), ayrıca bugünkü `occupied` ve ret listeleri de verilir.
- `beta.messages.parse`, `effort: "low"`, şema `{baslik, ozet, oneriler: string[]}`. Prompt: "Yalnızca verilen sayıları kullan; sayı uydurma."
- **Doğrulama:** `ozet` içindeki her sayı (regex ile çıkarılır) metrik değerleri ve saatler arasında bulunmalı. Bulunmayan sayı varsa `verified: false` olur ve kartta "⚠️ doğrulanamadı" rozeti çıkar. LLM yoksa şablon metin kullanılır (`mode: "template"`).

### 5.9 Başsız senaryo betiği: `scripts/scenario.ts`

Bölüm 6'daki senaryoyu arayüz olmadan `lib` fonksiyonlarıyla ve `runCoordinator`'ı doğrudan çağırarak koşturur. Her adımdan sonra şu değişmezleri `assert` eder: DND odasında açık görev yok, aynı odada iki açık görev yok, personel başına en fazla 2 açık görev var.
- `npx tsx scripts/scenario.ts` → greedy modu (`llmEnabled:false`)
- `npx tsx --env-file=.env.local scripts/scenario.ts --llm` → gerçek ajan (B'nin prompt ayarı için en hızlı döngü)

---

## 6. Entegrasyon (13:45-14:15): Bölüm 4 senaryosu, beklenen durumlar

| Adım | Eylem | Beklenen |
|---|---|---|
| 0 | Sıfırla | 08:45. A-220 kırmızı (ortak oda), A-106 / A-214 kurala göre durumda, görev yok |
| 1 | `09:00` | Günlükte `morning_plan`: A-101, A-104, A-203, A-120 için atamalar, Türkçe gerekçeler. Hakan'a "Yarın 12:00-13:00 uygun mu?" bildirimi. DND odalarına görev **yok** |
| 2 | +15 dk, Ayşe metni → Anla → Onayla | Diyalogda 2 aralık ve not. A-205 kırmızı. Akademisyen ekranında "Planlanan temizlik: 15:00 ✓ Talimat: Kâğıtlara dokunmayın". Günlükte sistem eylemi "A-205 15:00 için planlandı" |
| 3 | `10:50` | Sabah görevleri "simülasyon" ile bitmiş. B-104 → Ali ("En yakın sensin, pencere 40 dk."). A-212 → Fatma. Fatma sekmesinde TeamStrip'te "Ali · B-104" |
| 4 | Fatma: A-212 → **Odada** | A-212 kırmızı (60 dk). Ajan Fatma'ya yeni oda verir. Günlük tetikleyicisi "A-212: personel hocayı odada buldu" |
| 5 | Ali: Başladım → +15 dk → Bitti | B-104 yeşil, "Temizlendi 11:05, Ali". Kapsama yüzdesi artar |
| 6 | Yönetici: "AI günlük özeti" | Sayılar KPI kartlarıyla tutar, `verified: true` |
| 7 | LLM ⏻ Kapalı → `13:00` | Yeni atamalar `fallback` rozetli, sistem çalışmaya devam eder |
| 8 | (Bonus) LLM Açık → `15:00` | A-205 → atandı, talimat "Kâğıtlara dokunmayın" |

**Kural denetimi testi:**
- Elle: `scripts/scenario.ts` içinde DND'deki A-205 için `createTask` çağrılır → `ROOM_NOT_AVAILABLE` dönmeli.
- Ajan yoluyla: perception'a A-205 sahte aday olarak eklenir ve `--llm` ile çalıştırılır → ret günlükte `✗ ROOM_NOT_AVAILABLE` olarak görünmeli, ajan başka bir odaya geçmeli.

---

## 7. Zaman planı ve kontrol noktaları

| Saat | Kişi A | Kişi B | Kontrol noktası |
|---|---|---|---|
| 11:30-11:45 | Bölüm 1 kurulum, `types.ts` + `time.ts` + `events.ts` stub, push | `.env.local`, `llm.ts`, `seed.json` v1, push | **CP0:** `npm run dev` açılıyor, seed doğrulanıyor |
| 11:45-12:30 | `store.ts`, `seed.ts`, `availability.ts`, `rules.ts` | `parse.ts` + `/api/parse`, test tablosu, saha görüşmesi | **CP1 (12:15):** Ayşe cümlesi doğru JSON döndürüyor |
| 12:30-12:45 | `tasks.ts`, `clock.ts`, `snapshot.ts`, route'lar | Parse doğrulaması ve cila | **CP2:** 10:50'de B-104 AVAILABLE |
| 12:45-13:15 | `/demo` iskeleti, ClockBar, StaffPanel, AdminPanel | `scoring.ts`, `dispatcher.ts`, `events.ts` | **CP3 (13:15):** LLM olmadan uçtan uca çalışıyor |
| 13:15-13:45 | AcademicPanel + NlStatusBox, AgentLog, FloorGrid | `agent.ts` (Tool Runner), `scenario.ts --llm` | **CP4 (13:45, zaman sınırı):** Tool-use sağlam değilse `agentMode:"single"` |
| 13:45-14:15 | Birlikte Bölüm 6 senaryosu, hatalar düzeltilir, A testleri yazar | `summary.ts` + `/api/summary` | |
| **14:15** | **ÖZELLİK DONDURMA**, `npm run build` bir kez denenir (tip hataları yakalanır) | | |
| 14:15-14:40 | Senaryo 2 kez daha, görsel cila, tıklama notları | 5 slayt (PLAN §8) | |
| 14:40-14:55 | Birlikte yedek demo videosu (macOS: Cmd+Shift+5) | | |
| 14:55-15:00 | Dosyalar dondurulur | | |

---

## 8. Demo tıklama betiği (75 sn) ve acil durum anahtarları

1. (Hazırlık: Sıfırla → `09:00`. Sabah planı günlükte görünür.) "Ajan sabah planını kendisi kurdu."
2. Akademisyen ekranında Ayşe metni yapıştırılır → Anla → "Şunu anladım" → Onayla. "Oda kırmızıya döndü, 15:00 görevi talimatıyla planlandı."
3. `10:50` → Personel ekranında Ali sekmesi: B-104 görevi ve gerekçesi. Fatma sekmesinde "Ali · B-104".
4. Ali: Başladım → +15 dk → Bitti → B-104 herkes için yeşil.
5. Yönetici: Ajan Günlüğü (mod rozetleri, ret örnekleri) → AI özeti.

**Acil durum anahtarları:** LLM yavaşsa ClockBar'dan `LLM ⏻ Kapalı` (greedy devreye girer, demo durmaz) · `.env.local` içinde `AGENT_EFFORT=low` · ajan bozuksa `agentMode: single` · Wi-Fi giderse telefondan hotspot, o da olmazsa video.

---

## 9. Doğrulama (PLAN §11 ile birebir)

1. `npm run dev` → `/demo` → Sıfırla.
2. `09:00` → sabah planı günlükte görünür. `scenario.ts` değişmezi: **DND odalarında açık görev yok**.
3. Ayşe metni doğru aralıklara ayrışır → A-205 kırmızı, 15:00 için `planned` görev talimatıyla oluşur (Bölüm 5.3 tablosu).
4. `10:50` → B-104 atanır, gerekçe Türkçe. Diğer personelin ekranında "temizleniyor".
5. "Odada" → yeniden planlama yapılır, görev başka bir odaya ya da sonraki pencereye geçer.
6. Kural denetimi: DND odasına atama denemesi `ROOM_NOT_AVAILABLE` ile reddedilir ve günlüğe yazılır. Ayrıca `npx vitest run` yeşil olmalı.
7. Yedek mekanizma: geçersiz `ANTHROPIC_API_KEY` ile sunucu yeniden başlatılır, saat ilerletilir → atamalar `fallback` rozetiyle devam eder (`AuthenticationError` yakalanır).
8. Yönetici özeti: sayılar KPI kartlarıyla tutar, `verified: true`.
9. Senaryo baştan sona 3 kez sorunsuz çalışır, ardından video kaydedilir. `npx tsx scripts/scenario.ts` her seferinde aynı çıktıyı verir (deterministik).
