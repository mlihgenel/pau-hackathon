# KapıKolu: Kampüste Oda ve Sınıf Temizliği Koordinasyonu (AI for Campus Hackathon)

> Çalışma adı. Alternatifler: "Askı", "TemizSinyal". Fikir: otel kapı askısının dijital hali ve arka planda çalışan bir AI temizlik koordinatörü.

## 0. Bağlam

- **Repo:** `mlihgenel/pau-hackathon`. Problem tanımı `problem.txt` dosyasında. Bu dosya ekibin ortak planı; kararlar değiştikçe güncellenir.
- **Süre:** Saat 11:20. Sunum dosyaları 15:00'te donuyor, yani molalar dahil yaklaşık 3 saat 40 dakika kaldı. Sunum 3 dakika, ardından 2 dakika jüri soruları.
- **Puanlama:** Problem · İnovasyon · Teknoloji/AI · Uygulanabilirlik · Ürünleştirme · Sunum. Çözüm AI kullanırsa ek puan var (GenAI şart değil: algoritma, Vector DB, local ya da cloud LLM de sayılıyor). `problem.txt`'ye göre "arka planda çalışan bir agent" daha çok puan getirir.
- **Kurallar:** Gerçek öğrenci ya da personel verisi kullanılmaz, sentetik veri üretiriz. AI çıktıları doğrulanmalı. Mock ekran serbest.
- **Sunumda cevaplanacak sorular:** (1) Hangi problemi çözüyorsunuz? (2) Çözüm nedir, nasıl çalışıyor? (3) AI'ı nasıl kullandınız? (4) Fotoğrafta kesik. Kâğıttan kontrol edin, büyük ihtimalle uygulanabilirlik ya da ürünleştirme.

---

## 1. Problem Analizi

### 1.1 Tek cümlede problem
"Bu oda şu an temizlenebilir mi?" bilgisi sadece akademisyenin aklında (bir kısmı da ders programında) duruyor. Personel bunu ancak kapı çalarak ya da sorarak öğreniyor. Sınıflarda da "hangisi boş, hangisi temizlendi" bilgisi personel arasında paylaşılmıyor.

### 1.2 Paydaşlar ve sorunları
| Paydaş | Bugün yaşadığı | İstediği |
|---|---|---|
| **Temizlik personeli** (çoğunlukla taşeron, kat/blok sorumlusu, dijital okuryazarlığı kişiden kişiye değişiyor) | Boşa yürüyor, kapı çalıp geri dönüyor, "hoca odada mı?" diye soruyor. Hangi sınıfın boş olduğunu takip edemiyor. Temizlediği sınıfı arkadaşına sözlü ya da WhatsApp'tan bildiriyor. Bazen aynı sınıfa iki kişi gidiyor, bazen hiç kimse gitmiyor | "Şimdi nereye gideyim?" sorusuna tek bakışta cevap |
| **Akademisyen** | Toplantı, online ders, öğrenci görüşmesi ya da sınav okuma sırasında kapısı çalınıyor. Bazen de odası günlerce temizlenmiyor. Masada sınav kâğıdı gibi hassas belgeler olabiliyor | Rahatsız edilmemek ama temiz bir oda. Tek dokunuşla sinyal verebilmek |
| **Arş. Gör. ortak odaları** (3-6 kişi) | Bir kişinin müsait olması odanın müsait olduğu anlamına gelmiyor | Ortak odaya özel kural |
| **İdari sorumlu** (fakülte sekreteri / temizlik şefi) | Kimin nereyi temizlediğini bilmiyor, şikayetler sözlü geliyor, kapsama ölçülmüyor | Canlı görünürlük ve rapor |
| Öğrenciler (dolaylı) | Kirli sınıf | — |

### 1.3 Kök nedenler
1. **Bilgi asimetrisi:** Müsaitlik bilgisi akademisyende, ihtiyaç personelde.
2. **Senkron iletişim:** Her bilgi yüz yüze soruyla alınıyor. Bu hem personeli hem akademisyeni bölüyor.
3. **Var olan veri kullanılmıyor:** Ders programı zaten var. Kim hangi saatte derste (yani ofisi boş), hangi sınıf hangi saatte boş belli. Ama bu bilgi temizlik planına bağlanmamış.
4. **Paylaşılan durum yok:** Bir sınıfın "temizlendi" ya da "temizleniyor" durumunu diğer personel göremiyor.
5. **Plan ve ölçüm yok:** Rota ve öncelik anlık kararlarla belirleniyor.

### 1.4 Fiziksel kapı askısı neden yetmez? (jüri büyük ihtimalle soracak)
Askıyı görmek için personelin yine kapıya kadar gitmesi gerekiyor, yani boşa yürüme sorunu çözülmüyor. Dijital askı uzaktan görünür, ders programıyla kendiliğinden güncellenir ve doğrudan bir plana dönüşür.

### 1.5 Ölçek (tahmini, sahada doğrulanmalı)
Örnek bir fakülte: yaklaşık 80 ofis, 30 sınıf, 4-6 personel. Ziyaretlerin %30'u "odada / müsait değil" diye boşa giderse ve her biri 4 dakika sürerse: personel başına günde yaklaşık 30 dakika, fakülte başına günde 2-3 saatlik iş gücü kaybı.
**Bu sayılar varsayım.** Hackathon zaten kampüste. Bir kişi 10 dakika ayırıp binadaki 1-2 temizlik personeline ve bir hocaya şunları sorsun: "Günde kaç kez boşuna kapı çalıyorsunuz? Odaları hangi saatlerde temizliyorsunuz? Sınıf temizliğini aranızda nasıl paylaşıyorsunuz?" Gerçek bir alıntı ve gerçek bir sayı Problem puanını artırır. "AI çıktısını doğruladık" kuralını da karşılar.

### 1.6 Uç durumlar ve tasarım kararları
| Durum | Karar |
|---|---|
| Hoca "rahatsız etmeyin"i kapatmayı unutursa | Her manuel durumun bir bitiş saati var (varsayılan: gün sonu). 3 gündür temizlenemeyen oda için ajan hocaya nazik bir zaman önerisi gönderir |
| Hoca uygulamayı hiç açmazsa | Sistem yine çalışır: ders programına göre "derste, ofisi temizlenebilir" sonucuna varır |
| Ders iptal olmuş, hoca beklenmedik şekilde odadaysa | Personel kapıda **"Odada"** butonuna basar. Ajan yeniden planlar. Bu bilgi tahmin modeline de veri olur |
| Ortak oda | Odadakilerden biri bile "rahatsız etmeyin" demişse oda müsait değil sayılır. Hepsi derste ya da dışarıdaysa temizlenebilir |
| Hassas oda notu ("sadece çöp", "masaya dokunmayın") | Görev talimatına dönüşür |
| Acil durum ("kahve döküldü") | Acil öncelik verilir |
| İki personel aynı sınıfa yönelirse | Görevi üstlenme atomik çalışır. Diğer personel "Ali temizliyor" yazısını görür |
| Gizlilik / KVKK | Personel **hocanın nerede olduğunu görmez**, sadece "oda temizlenebilir mi?" bilgisini görür. Bunu hocanın kendisi kontrol eder. Konum değil, izin paylaşılır |

---

## 2. Çözüm

**Tek cümle:** Akademisyen tek dokunuşla ya da düz Türkçe cümleyle odasının durumunu belirler. Sistem bunu ders programıyla birleştirip her oda ve sınıf için "şu an temizlenebilir mi?" sorusunu cevaplar. Arka plandaki AI ajanı bu bilgiyi personel için canlı ve öncelik sırasına konmuş bir görev listesine çevirir, durum değiştikçe planı kendisi günceller.

### 2.1 Arayüzler
1. **Akademisyen (mobil web / PWA)**
   - Üç büyük buton: 🟢 Temizlenebilir · 🔴 Rahatsız Etmeyin · ⚪ Bugün Gerek Yok. Her birinin süresi seçilebilir: 1 saat, gün sonu ya da özel.
   - **Doğal dil kutusu (AI):** "Bugün 14'e kadar sınav okuyorum, sonra çıkıyorum. Masadaki kâğıtlara dokunmasınlar." yazılır. Ekranda "Şunu anladım" başlıklı bir zaman çizelgesi çıkar, hoca onaylar.
   - Haftalık kurallar (örneğin ofis saatleri = rahatsız etmeyin). Ders programı otomatik görünür.
   - Personele not bırakma, temizlikten sonra 👍/👎 geri bildirimi.
   - Kapıda bir QR kod var. Okutunca aynı ekran açılır, hoca odadan çıkarken bir saniyede durumunu ayarlar.
2. **Temizlik personeli (mobil, büyük butonlar, ikonlar, az metin)**
   - "Sıradaki görevlerim" listesi: oda kodu, renk, zaman penceresi ("10:50'ye kadar boş, 35 dk"), talimat ve AI'ın gerekçesi.
   - Butonlar: **Başladım · Bitti · Odada / Müsait Değil · Giremedim**.
   - Kat görünümü: tüm odaların ve sınıfların canlı rengi, arkadaşların o an ne yaptığı.
   - Uygulama içi bildirim: "A-212 artık temizlenebilir (12:00'ye kadar)".
3. **Yönetici paneli**
   - Kat planı ızgarası (renkli oda kartları), kapsama yüzdesi, geciken odalar.
   - **Ajan Günlüğü:** Ajanın her kararı ve gerekçesi. Şeffaflık sağlar, jüriye de "ajan düşünüyor" kısmını gösterir.
   - AI günlük özeti ve öneriler.
4. **Demo Kontrol (sadece sunum için):** Simüle saat (+15 dk, belirli saate atla, oynat). Üç telefon ekranı tek sayfada yan yana. Jüri bir ekranda yapılan değişikliğin diğerlerini anında nasıl etkilediğini görür.

### 2.2 Çekirdek kavram: oda durumu = müsaitlik × temizlik durumu
**Müsaitlik çözümleyici** deterministiktir ve şu öncelik sırasıyla karar verir:
1. Manuel "Rahatsız Etmeyin" (süreli) → **ŞİMDİ DEĞİL**
2. Manuel "Bugün Gerek Yok" → **ATLA**
3. Manuel "Temizlenebilir" (süreli) → **UYGUN**
4. Haftalık kural (ofis saati) → **ŞİMDİ DEĞİL**
5. Ders programına göre odadakilerin hepsi derste → **UYGUN** (pencere ders bitişine kadar)
6. Tahmin modeli varsa → **MUHTEMELEN UYGUN (%p)**
7. Hiçbiri yoksa → **BİLİNMİYOR** (sarı)

Ortak odada en kısıtlayıcı durum geçerlidir.

**Temizlik durumu:** TEMİZ → KİRLİ-BEKLİYOR → ATANDI → TEMİZLENİYOR → TEMİZ (ya da ATLANDI).

**Sınıflar:** Ders programından en az 15 dakikalık boş pencereler çıkarılır. Her dersten sonra sınıf "temizlik gerekli" durumuna geçer.

---

## 3. AI Katmanı

**Tasarım ilkesi: "Kararı LLM verir, garantiyi kod verir."** Kesin kurallar kodda durur: "rahatsız etmeyin" diyen odaya asla görev atanmaz, zaman penceresi görev süresinden kısa olamaz, aynı odaya iki görev verilmez. LLM yalnızca yargı gerektiren işleri yapar: serbest metin notları anlamak, önceliklendirmek, yükü dengelemek, Türkçe gerekçe ve mesaj yazmak. Bu, jüriye "AI çıktısını nasıl doğruladınız?" sorusunun cevabıdır.

| # | Bileşen | Teknik | Öncelik | Katkı |
|---|---|---|---|---|
| A | Doğal dili yapılandırılmış duruma çevirme | LLM + structured output (JSON şema) + kullanıcı onayı | MUST | AI, canlı demoda "vay be" anı |
| B | **Arka planda çalışan Temizlik Koordinatör Ajanı** | Olaylarla tetiklenen tool-use ajanı + kodda kural denetimi + yedek greedy algoritma | MUST | AI ek puanı ("agent"), İnovasyon |
| C | Yönetici günlük özeti | Tek LLM çağrısı | SHOULD | Ürünleştirme |
| D | Müsaitlik tahmini | Sentetik 4 haftalık geçmişten saat×gün olasılık modeli (frekans / Bayes) | COULD | AI algoritma çeşitliliği |
| E | Personel için sesli komut | Web Speech API (tr-TR) → A'daki ayrıştırma | COULD | Erişilebilirlik |

Vector DB'ye bu problemde gerçek bir ihtiyaç yok. Zorla eklemiyoruz, gerekirse jüriye bunun bilinçli bir karar olduğunu söyleriz.

### 3.1 (A) Doğal dil ayrıştırma
- **Girdi:** Hocanın yazdığı metin, şimdiki tarih/saat/gün ve hocanın o günkü ders programı.
- **Çıktı şeması:** `{ intervals: [{date, start, end, status: DND|CLEAN_OK|SKIP}], staff_note: string|null, task_type: light|normal|deep, urgent: bool, summary_tr: string }`
- Kaydetmeden önce hocanın onayı zorunlu. Yanlış anlamaya karşı son söz insanda.

### 3.2 (B) Koordinatör Ajanı
```
 OLAYLAR                       AJAN DÖNGÜSÜ                           SONUÇ
 ─────────────────────         ───────────────────────────────        ─────────────────
 hoca durumu değişti ─┐        1. ALGILA (kod)                         personel görev listesi
 ders başladı/bitti  ─┤          uygun odalar + pencereler,            hocaya bildirim
 görev bitti         ─┼──────▶   boş sınıflar, personel yükü,  ──┐     yöneticiye uyarı
 "Odada" bildirimi   ─┤          son temizlik, hoca notları,     │     Ajan Günlüğü
 periyodik tik       ─┘          öncelik skoru                   │          ▲
                               2. KARAR VER (LLM + araçlar)  ◀───┘          │
                                 assign_task / notify /                     │
                                 defer / flag_admin                         │
                               3. DOĞRULA (kod)  ── ihlal varsa aracı hata ile geri döndür,
                                 kesin kurallar     ajan kararını düzeltsin
                               4. UYGULA + GÜNLÜĞE YAZ ─────────────────────┘
                               (LLM cevap vermezse / zaman aşımı → greedy yedek algoritma)
```
- **Araçlar:**
  - `assign_task(staff_id, room_id, priority, task_type, instructions, reason)`
  - `notify(user_id, message)`
  - `defer(room_id, until, reason)`
  - `flag_admin(message)`
- **Öncelik skoru** kodda hesaplanır ve ajana girdi olarak verilir. Etkenler: son temizlikten bu yana geçen süre, pencerenin kapanmasına kalan süre (az kaldıysa skor yükselir), sınıfta yaklaşan ders, acil not ve oda tipi.
- **Ajanın kendiliğinden yaptıkları:**
  - 3 gündür temizlenemeyen bir oda için hocaya "Yarın 12:00-13:00 uygun mu?" diye sorar.
  - Personel arasında yük dengesizliği görürse görevleri yeniden dağıtır.
  - Penceresi kısa olan sınıfı "hızlı temizlik" olarak atar.
  - Notta "kahve döküldü" yazıyorsa görevi acile çeker.
- **Yedek mekanizma:** LLM yoksa ya da zaman aşımına uğrarsa greedy algoritma devreye girer: en yüksek skorlu odayı en yakın ve en az yüklü personele verir. Böylece demo hiçbir durumda kırılmaz. Ajan Günlüğünde `mode: fallback` olarak görünür.
- **Zaman sınırı:** Tool-use ajanı 13:45'e kadar sağlam çalışmazsa tek bir structured-output çağrısına geçeriz (atamalar JSON olarak döner, kod denetleyip uygular). Olay tetikleme ve günlük aynen kalır.

### 3.3 Model ve sağlayıcı (karar: Claude API, TypeScript SDK `@anthropic-ai/sdk`)
- Varsayılan model `claude-opus-5-5`. Doğal dil ayrıştırma `effort: low`, ajan `effort: medium` ile çalışır.
- Model, `LLM_MODEL` ortam değişkeninden okunur. Demoda gecikme sorun olursa Haiku 5.5'e geçmek sizin kararınız.
- Doğal dil ayrıştırma için structured output (`output_config.format`, SDK'nın `messages.parse` yardımcısı) kullanılır.
- Ajan için SDK Tool Runner (`betaZodTool` + Zod) ve `strict: true` araçlar kullanılır. Opus 5.5 zorunlu `tool_choice` kabul etmiyor, bu yüzden `auto` ve prompt içinde yönlendirme yapılır.
- Refusal durumu için sunucu taraflı fallback açılır (`server-side-fallback-2026-07-01` beta, `fallbacks: "default"`). Her yanıtta önce `stop_reason` kontrol edilir.
- Ajan döngüsü kendi sunucumuzda Messages API üzerinden çalışır. Managed Agents bu iş için gereksiz: araçlar uygulamanın bellekteki durumuna dokunuyor ve canlı demoda düşük gecikme gerekiyor.
- Kimlik bilgisi: `ANTHROPIC_API_KEY`, `.env.local` dosyasında durur (repoya girmez).

---

## 4. Uçtan Uca Akış (demo senaryosu ve test senaryosu aynı)

**Sahne:** Sentetik "Mühendislik Fakültesi", A Blok, 2 kat. 16 ofis (3'ü ortak Arş. Gör. odası), 6 sınıf, 14 akademisyen, 3 personel (kurgusal: Fatma, Ali, Zeynep) ve 1 yönetici. Bütün isimler AI ile üretilir ve elle kontrol edilir.

1. **09:00:** Ajan sabah planını kurar: dersteki hocaların odaları ve ilk dersten önce temizlenecek sınıflar.
2. **Hoca:** Dr. Ayşe şunu yazar: *"Bugün 13'e kadar sınav okuyorum, rahatsız etmeyin. 15'te dersim var, o zaman temizlensin. Kâğıtlara dokunmasınlar."* AI "Şunu anladım" diye özetler, hoca onaylar. Oda kırmızıya döner. Saat 15:00 için talimatlı bir görev planlanır.
3. **Saat 10:50:** B-104'te ders bitti, sınıf 11:30'a kadar boş. Ajan görevi Ali'ye verir. Gerekçesi: "En yakın sensin, pencere 40 dakika." Fatma'nın ekranında "Ali temizliyor" yazar, kimsenin sözlü haber vermesine gerek kalmaz.
4. **Beklenmedik durum:** Fatma A-212'ye gider ama hoca odadadır. "Odada" butonuna basar. Ajan planı yeniden yapar ve Fatma'ya sıradaki odayı verir.
5. Ali "Bitti"ye basar. Sınıf herkes için yeşile döner: "Temizlendi 11:05, Ali".
6. **Yönetici:** Kapsama yüzdesini, Ajan Günlüğünü ve AI günlük özetini görür.
7. **Dayanıklılık:** LLM devre dışı bırakılır, greedy yedek algoritma atamaya devam eder.

---

## 5. MVP Kapsamı (MoSCoW, 2 kişilik ekibe göre daraltılmış)
- **MUST:**
  - Sentetik veri
  - Müsaitlik çözümleyici
  - Görev yaşam döngüsü (ata / başla / bitti / odada)
  - Sınıflar için boş pencere hesabı
  - Simüle saat
  - **Tek `/demo` sayfası.** Üç panel yan yana: akademisyen telefonu, personel telefonu, yönetici + Ajan Günlüğü. Bileşenler bir kez yazılır, ayrı rol rotaları da (`/akademisyen` vb.) aynı bileşenleri kullanır.
  - (A) Doğal dil ayrıştırma
  - (B) Ajan, kural denetimi ve yedek algoritma
  - (C) Yönetici günlük özeti
- **SHOULD (zaman kalırsa):** Personel ekranında kat görünümü (oda renkleri), hoca için 3 gündür temizlenmedi uyarısı, "giremedim" butonu
- **WON'T (slaytta mock olarak gösterilir):** QR kapı etiketi, e-ink kapı ekranı, tahmin modeli, sesli komut, SSO / OBS entegrasyonu, push bildirim, IoT sensörü, birden fazla bina. Mock görselleri slayta 5 dakikada eklenir.

---

## 6. Teknik Mimari
- **Next.js (App Router), TypeScript, Tailwind ve shadcn/ui.** Tek repo, tek `npm run dev`. Arayüz ve API aynı yerde, küçük ekip için en hızlı yol.
- **Durum:** Bellekte tutulan bir store, `data/seed.json`'dan yüklenir. Dev modunda HMR sırasında sıfırlanmaması için `globalThis` singleton olarak tutulur. Veritabanına gerek yok.
- **Gerçek zamanlılık:** İstemci 2 saniyede bir sorgular (SWR polling).
- **Simüle saat:** Bütün hesaplar store'daki `simNow` değerine göre yapılır. Bu sayede demo kontrol edilebilir ve her seferinde aynı sonucu verir.
- **API anahtarı:** `.env.local` dosyasında durur ve `.gitignore`'a eklenir.

```
app/
  page.tsx                  # /demo'ya yönlendirir
  demo/page.tsx             # ANA EKRAN: 3 panel + simüle saat kontrolü
  akademisyen/ personel/ yonetici/   # (zaman kalırsa) aynı bileşenler tek başına
  api/state/route.ts        # GET anlık görüntü
  api/status/route.ts       # POST manuel durum
  api/parse/route.ts        # POST doğal dil → JSON (A)
  api/tasks/[id]/route.ts   # POST start | done | occupied | blocked
  api/clock/route.ts        # POST saati ilerlet
  api/agent/run/route.ts    # ajanı manuel tetikle
  api/summary/route.ts      # (C)
components/
  AcademicPanel.tsx  StaffPanel.tsx  AdminPanel.tsx  AgentLog.tsx  PhoneFrame.tsx  ClockBar.tsx
lib/
  types.ts  store.ts  seed.ts
  availability.ts           # çözümleyici + ortak oda + sınıf pencereleri
  scoring.ts                # öncelik skoru
  dispatcher.ts             # greedy yedek algoritma
  agent.ts                  # LLM ajanı: araçlar + kural denetimi + günlük
  events.ts                 # olay → ajan tetikleme (debounce)
  llm.ts                    # istemci, model seçimi (env)
data/seed.json
```

**Veri modeli:**
- `Room{id, code, type: office|classroom, floor, x, y}`
- `User{id, name, role: academic|staff|admin, roomIds[], floor?}`
- `StatusOverride{userId, status, from, until, note, source: button|nl|qr}`
- `Rule{userId, weekday, start, end, status}`
- `Lecture{id, course, userId, roomId, weekday, start, end}`
- `Task{id, roomId, staffId, status, priority, taskType, instructions, reason, windowEnd, createdBy: agent|fallback|manual, startedAt, doneAt}`
- `AgentLog{ts, trigger, mode: llm|fallback, actions[], rejected[]}`
- `Notification{userId, text, ts}`

---

## 7. Zaman Planı (11:30 → 15:00), 2 Kişi
**Kişi A: Çekirdek ve Arayüz** (store, mantık, API, `/demo` ekranı)
**Kişi B: AI ve Sunum** (parse, ajan, yedek algoritma, özet, saha görüşmesi, slayt, video)
Kod yazımında AI asistanlarından yoğun şekilde yararlanılacak (kurallara uygun). Ama her çıktı çalıştırılıp kontrol edilecek.

| Saat | Kişi A: Çekirdek ve Arayüz | Kişi B: AI ve Sunum |
|---|---|---|
| 11:30–11:45 | `git pull`, Next.js + Tailwind + shadcn iskeleti, `types.ts` | API anahtarı (`.env.local`), `llm.ts`, seed verisini AI ile üretip elle kontrol etmek (`data/seed.json`) |
| 11:45–12:45 | `store.ts` (globalThis), `availability.ts` (çözümleyici + ortak oda + sınıf pencereleri), görev yaşam döngüsü, `/api/state`, `/api/status`, `/api/tasks/[id]`, `/api/clock` | (A) `/api/parse`: şema ve prompt, Türkçe örneklerle test. Arada **10 dk saha görüşmesi** (binadaki 1 personel ve 1 hoca) |
| 12:45–13:45 | `/demo` sayfası: üç panel, 2 sn polling, akademisyen butonları + doğal dil kutusu + onay ekranı, personel görev listesi + butonlar, yönetici kartları + Ajan Günlüğü listesi, saat kontrolü | (B) `scoring.ts`, `dispatcher.ts` (greedy yedek), `agent.ts` (araçlar, kural denetimi, günlük), `events.ts` (olay → ajan, debounce). **Zaman sınırı 13:45:** Tool-use sağlam değilse tek structured-output çağrısına geçilir |
| 13:45–14:15 | İkisi birlikte entegrasyon. Bölüm 4 senaryosu uçtan uca, hatalar düzeltilir. B ayrıca (C) `/api/summary` yazar (~15 dk) | |
| **14:15** | **ÖZELLİK DONDURMA** | |
| 14:15–14:40 | Senaryo 2 kez daha çalıştırılır, seed ayarı ve görsel cila. Demo sırasında tıklanacak adımlar not edilir | 5 slayt (Bölüm 8): saha alıntısı/sayısı, mimari diyagram, ürünleştirme, mock görseller |
| 14:40–14:55 | Birlikte **yedek demo videosu** kaydedilir ve slayta eklenir | |
| 14:55–15:00 | Dosyalar dondurulur | |
| 15:00 sonrası | 3 dakikalık sunum kronometreyle prova edilir: A demoyu yürütür, B anlatır. Jüri soruları çalışılır | |

---

## 8. Sunum (3 dk) ve Jüri Soruları
1. **Problem (30 sn):** Fatma Hanım'ın hikâyesi: 5 kapı çalıyor, 3'ü boşa gidiyor. Hoca online dersteyken kapısı çalınıyor. Bir sayı ve sahadan bir alıntı.
2. **Çözüm (20 sn):** "Otel kapı askısının dijital hali ve AI temizlik koordinatörü." Üç rol.
3. **Canlı demo (75 sn):** Bölüm 4'teki 2., 3. ve 5. adımlar. Ardından yöneticinin Ajan Günlüğü.
4. **AI nasıl kullanıldı (30 sn):** Bölüm 3.2'deki diyagram. "Kararı LLM verir, garantiyi kod verir." Yedek mekanizma. İnsan onayı.
5. **Uygulanabilirlik ve ürünleştirme (25 sn):** Bölüm 9.

Canlı demo bozulursa yedek demo videosu hazır.

**Muhtemel jüri soruları ve cevapları:**
- *"Hoca uygulamayı kullanmazsa?"* Sistem ders programıyla zaten çalışır. Durumlar süre dolunca kendiliğinden kalkar. Kapıdaki QR ile bir saniyede ayarlanır. Bu uygulamadan en çok hoca faydalanır, çünkü artık rahatsız edilmez.
- *"Personelin akıllı telefonu yoksa ya da teknolojiyle arası iyi değilse?"* Arayüz ikonlu ve büyük butonlu. Sesli komut eklenebilir. Kattaki ortak tablete kurulabilir. Yönetici planı çıktı olarak da verebilir.
- *"KVKK ve gizlilik?"* Konum değil, izin paylaşılır. Veri minimum tutulur. Kurum isterse local LLM (Ollama) ile kendi sunucusunda çalıştırabilir.
- *"LLM hata yaparsa?"* Kesin kurallar kodda, hatalı araç çağrısı reddedilir. Doğal dil ayrıştırmada hoca onaylamadan hiçbir şey kaydedilmez. LLM çökerse greedy yedek algoritma devreye girer.
- *"Maliyet?"* Ajan sadece olay olduğunda çalışır, gün içinde birkaç düzine çağrı yapar. Çok düşük bir maliyet.
- *"Rakipler?"* Otel housekeeping yazılımları var ama akademik ofise ve ders programına göre tasarlanmış bir çözüm yok.
- *"Neden fiziksel askı değil?"* Bölüm 1.4.

---

## 9. Uygulanabilirlik ve Ürünleştirme
- **Donanım gerekmiyor:** PWA olarak herhangi bir telefonda çalışır. QR etiketin maliyeti kuruşlar düzeyinde. Ders programı Excel/CSV olarak içe aktarılır (her fakültede zaten var).
- **Müşteri:** Üniversite idari ve mali işler birimleri ile taşeron temizlik firmaları. Aynı yapı hastanelerde (doktor odaları), plazalarda ve KYK yurtlarında da kullanılabilir.
- **Gelir modeli:** Bina ya da fakülte başına aylık SaaS lisansı, ya da kampüs lisansı.
- **Pilot:** 1 kat, 2 hafta. Ölçülecekler: boşa giden ziyaret sayısı, kapsama yüzdesi, hoca memnuniyeti (NPS), kesinti sayısı.
- **Yol haritası:** Üniversite SSO'su, OBS ve takvim (Google/Outlook) senkronizasyonu, e-ink kapı ekranı, isteğe bağlı doluluk sensörü, malzeme stok takibi, birden fazla bina.

---

## 10. Riskler ve Önlemler
| Risk | Önlem |
|---|---|
| Canlı demoda LLM gecikmesi ya da Wi-Fi sorunu | Greedy yedek algoritma, düşük effort, yedek video, mümkünse telefondan hotspot |
| Kapsamın büyümesi | MoSCoW listesi, 14:15'te özellik dondurma, ajan için 13:45 zaman sınırı |
| Dev modunda state'in sıfırlanması | `globalThis` singleton ve "seed'e sıfırla" butonu |
| Türkçe tarih/saat ayrıştırma hataları | Prompt'a şimdiki tarih, gün ve hocanın programı verilir. Onay ekranı var |
| API anahtarının sızması | `.env.local` kullanılır ve `.gitignore`'a eklenir |

---

## 11. Doğrulama (geliştirme bittiğinde)
1. `npm run dev` çalıştırılır, `/demo` açılır, "seed'e sıfırla" yapılır.
2. Simüle saat 09:00'a alınır. Ajan Günlüğünde sabah planı görünmeli ve **hiçbir "rahatsız etmeyin" odasına görev atanmamış olmalı.**
3. Bölüm 4'teki 2. adım: Doğal dille yazılan durum doğru zaman aralıklarına ayrışmalı. Onaydan sonra oda kırmızıya dönmeli ve 15:00 görevi talimatıyla birlikte oluşmalı.
4. Saat 10:50'ye ilerletilir. B-104 için bir atama yapılmalı ve gerekçesi Türkçe yazılmalı. Diğer personelin ekranında "temizleniyor" görünmeli.
5. "Odada" butonuna basılınca yeniden planlama yapılmalı, görev diğer personele ya da sonraki zaman penceresine geçmeli.
6. **Kural denetimi testi:** "Rahatsız etmeyin" diyen bir odaya elle ya da ajan üzerinden atama denenir. Reddedilmeli ve bu ret günlüğe yazılmalı.
7. **Yedek mekanizma testi:** Geçersiz bir API anahtarıyla saat ilerletilir. Atamalar `mode: fallback` olarak devam etmeli.
8. Yönetici özeti oluşturulmalı ve sayılar store'daki verilerle tutmalı.
9. Senaryo baştan sona 3 kez sorunsuz çalışmalı, ardından video kaydedilir.

---

## 12. Verilen Kararlar
- **Stack:** Next.js + TypeScript (Tailwind, shadcn/ui, veriler bellekte, polling)
- **LLM:** Claude API (`claude-opus-5-5`, env ile değiştirilebilir)
- **Ekip:** 2 kişi. Rol dağılımı Bölüm 7'de.
- **AI kapsamı:** (A) Doğal dil durum girişi, (B) arka plan koordinatör ajan, (C) yönetici günlük özeti. (D) ve (E) yalnızca slaytta yol haritası olarak.

## 13. Hâlâ ekibin kontrol etmesi gerekenler (kod dışı)
- Kâğıttaki 4. sunum sorusu (fotoğrafta kesik).
- Proje adı: KapıKolu mu, başka bir şey mi? (5 dakikalık karar, kodu etkilemez)
- Saha görüşmesi için binada kime sorulacağı.
