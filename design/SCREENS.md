# Ekran spesifikasyonu

Her ekran için: amaç, yukarıdan aşağı bölümler, gösterilen veri (PLAN.md Bölüm 6 veri modeli alanları), aksiyonlar (→ API) ve durum varyasyonları. Görsel için `png/<Ad>.png`, birebir ölçü için `screens/<Ad>.html`.

Tüm saatler store'daki `simNow`'a göredir, gerçek saat kullanılmaz.

---

## Durum → görsel eşlemesi (tek fonksiyon)

Bir oda kartının ya da rozetin rengi iki bilgiden çıkar: müsaitlik çözümleyicinin sonucu (PLAN.md 2.2) ve temizlik durumu (Task yaşam döngüsü). Öncelik sırası:

| Koşul | Görsel durum | Token | Örnek etiket |
|---|---|---|---|
| Odada `ATANDI` ya da `TEMİZLENİYOR` görev var | `active` | mavi | "Fatma temizliyor", "Atandı · sen" |
| Bugün temizlendi (`Task.doneAt` bugün) | `clean` | beyaz zemin, yeşil çerçeve, yeşil tik | "Temiz 11:05 · Ali" |
| Müsaitlik `ŞİMDİ DEĞİL` (manuel DND, ofis saati, sınıfta ders, "Odada" bildirimi) | `dnd` | kırmızı | "Şimdi değil · 13:00'e kadar", "Ders var · 11:50" |
| Müsaitlik `ATLA` | `skip` | gri | "Bugün gerek yok" |
| Müsaitlik `UYGUN` / `MUHTEMELEN UYGUN` | `ok` | yeşil | "Uygun · 12:00'ye kadar", sınıfta "Boş · 12:00'ye kadar" |
| Müsaitlik `BİLİNMİYOR` | `unknown` | sarı | "Bilinmiyor · ortak oda" |
| Ek: 3+ gündür temizlenemedi | mevcut renk + 2 px koyu çerçeve | — | "3 gündür yapılamadı" |

Akademisyen tarafında aynı renkler hocanın kendi durumu için kullanılır: `CLEAN_OK` → ok, `DND` → dnd, `SKIP` → skip, hiçbiri yoksa → unknown ("Belirtilmedi").

---

## A1 · Akademisyen-1-Durum

**Amaç:** Hoca odasının durumunu tek dokunuşla ya da düz Türkçe cümleyle belirler.

Bölümler:
1. **Üst bar:** logo + "KapıKolu", sağda simüle gün/saat ve hocanın baş harfleri (avatar, 36 px).
2. **Şu anki durum kartı:** `ODA KODU · ŞU ANKİ DURUM` etiketi, sağda hoca adı. Büyük nokta + durum adı (display font, 24 px). Altında açıklama:
   - Manuel durum yoksa: "Belirtilmedi" (sarı) + o günkü dersten türetilen cümle: "Personel odanıza gelmeden bekler. 15:00–16:50 derstesiniz, o saatte oda kendiliğinden temizlenebilir olur."
   - Manuel durum varsa: durum adı + "HH:MM'e kadar" (A3'teki kırmızı kart gibi).
3. **Doğal dil kartı (AI, siyah 1.5 px çerçeveyle vurgulu):** ✦ "Düz Türkçe anlatın" etiketi, 3 satırlık `<textarea>` (placeholder örnek cümle), mikrofon butonu (48×48, işlevsiz olabilir), "AI'a anlat →" ana butonu.
4. **"YA DA TEK DOKUNUŞ":** üç satır buton, 56 px: Temizlenebilir (yeşil nokta) · Rahatsız Etmeyin (kırmızı) · Bugün Gerek Yok (gri). Seçili olanın sağında renkli tik.
5. **Süre çipleri:** "1 saat" · "Gün sonu" (varsayılan, seçili = siyah dolu) · "Özel…".
6. **Alt menü (72 px):** Durum · Bugün · Kurallar.

Veri: `Room.code`, `User.name`, aktif `StatusOverride`, o günkü `Lecture`'lar, `simNow`.

Aksiyonlar:
- Durum butonu → `POST /api/status { userId, status: CLEAN_OK|DND|SKIP, from: simNow, until: (1 saat | gün sonu | özel), source: 'button' }`. Başarılıysa durum kartı anında güncellenir.
- "AI'a anlat" → `POST /api/parse { userId, text }` → yükleniyor durumu (buton içinde spinner, "Anlıyorum…") → A2.

Durumlar: boş textarea'da "AI'a anlat" pasif. Parse hata verirse kartın altında kırmızı tek satır: "Anlayamadım, tekrar dener misiniz?".

---

## A2 · Akademisyen-2-Onay

**Amaç:** AI'ın anladığını hocaya gösterip onay almak. Onaysız kayıt yok.

Bölümler:
1. **Üst bar:** geri oku (→ A1) + "Durumu onayla".
2. **Kullanıcı balonu:** sağa yaslı, siyah zemin, hocanın yazdığı metin.
3. **"Şunu anladım" kartı:** ✦ başlık, sağda "Bugün · Gün".
   - `summary_tr` paragrafı.
   - **Zaman çubuğu:** 08:00–18:00 yatay bar (28 px), her `interval` kendi renginde, boşluklar `unknown` açık sarı ya da gri. Altında saat etiketleri 08 10 12 14 16 18.
   - **Liste:** her interval için satır (nokta · "08:40 – 13:00" display font · durum adı renkli). Ardından "Personele not" (`staff_note`, varsa) ve "Görev tipi" (`task_type` + `urgent` → "Normal · acil değil").
4. Esnek boşluk.
5. **Butonlar:** "✓ Onayla ve kaydet" (56 px, siyah) → A3. "Düzelt" (52 px, beyaz çerçeveli) → A1, metin korunur.
6. Dipnot: "Onaylamadan hiçbir şey kaydedilmez. Durumlar gün sonunda kendiliğinden kalkar."

Veri: `/api/parse` yanıtı (PLAN.md 3.1 şeması): `intervals[]`, `staff_note`, `task_type`, `urgent`, `summary_tr`.

Aksiyon: "Onayla ve kaydet" → her interval için `POST /api/status` (source: `'nl'`, note: `staff_note`). Ardından olay ajanı tetikler.

---

## A3 · Akademisyen-3-Bugun

**Amaç:** Kaydın onayı + hocanın günü + kurallar + geri bildirim.

Bölümler:
1. Üst bar (A1 ile aynı).
2. **Yeşil bildirim şeridi** (`role="status"`): "✓ Kaydedildi. 15:00 için temizlik planlandı." (ajanın oluşturduğu göreve göre, birkaç saniye sonra kaybolabilir).
3. **Durum kartı, kırmızı zemin:** "Rahatsız Etmeyin", "13:00'e kadar · kapınız çalınmaz", sağda "Erken bitir" butonu (→ override'ı `until = simNow` yapar).
4. **BUGÜN:** günün zaman dilimleri, solda 4 px renkli çubuk: "08:40 – 13:00 · Rahatsız Etmeyin · sınav okuma", "13:00 – 15:00 · Belirtilmedi · personel beklemede", "15:00 – 16:50 · BIL305, B-201 · Temizlik planlandı · notunuz iletildi". Kaynak: override'lar + `Lecture` + o odaya planlı `Task`.
5. **HAFTALIK KURAL:** `Rule` satırı ("Salı 13:30–15:00 · Ofis saati", altında kırmızı "Rahatsız Etmeyin") + açma/kapama checkbox'ı.
6. **Son temizlik nasıldı?** son `Task.doneAt` ("Dün 15:20") + 👍 / 👎 ikon butonları (`ThumbsUp` / `ThumbsDown`, 44×44).
7. Alt menü, "Bugün" seçili.

Personel adı hocaya gösterilmez ("Temizlik planlandı" yeterli).

---

## A4 · Akademisyen-4-QR (kodlanmayacak)

Kapı kolu kartı: üstte delik, logo, büyük oda kodu, QR, "Çıkarken okut, durumunu 1 saniyede ayarla", üç durumun açıklaması. Sadece sunum slaytında görsel olarak kullanılır.

---

## P1 · Personel-1-Gorevler

**Amaç:** "Şimdi nereye gideyim?" sorusuna tek bakışta cevap.

Bölümler:
1. **Üst bar:** "Merhaba {ad}" (display 24 px), altında "A Blok · Kat 2 · Gün HH:MM". Sağda zil butonu (48×48), okunmamış bildirim varsa kırmızı nokta.
2. **Bildirim şeridi (mavi):** en son `Notification.text`, ör. "A-208 artık temizlenebilir · 12:00'ye kadar".
3. **ŞİMDİ kartı** (personelin en yüksek öncelikli `ATANDI` görevi):
   - Oda kodu (display 36 px) + oda tipi ("Ofis" / "Sınıf" / "Ortak oda").
   - Sağda yeşil rozet: "`windowEnd`'e kadar".
   - İkonlu satır: `Clock` "~15 dk" (tahmini süre) · `Brush` görev tipi ("Normal temizlik", "Hızlı", "Derin").
   - Talimat varsa (`Task.instructions`) ayrı bir satır olarak gösterilir.
   - **AI gerekçesi kutusu** (açık mavi, ✦): `Task.reason`. Gizlilik kuralına uyar.
   - "Göreve git →" (56 px, siyah) → P2.
4. **SONRA:** sıradaki görevler, satır başına 60 px: nokta · oda kodu (display 18) · "Sınıf · hızlı · 10 dk" · sağda "12:00'ye kadar".
5. **ARKADAŞLAR:** diğer personelin anlık durumu, mavi çipler: baş harf avatarı + "Ali · B-104 temizliyor". Aynı odaya iki kişinin gitmesini engelleyen görünürlük bu.
6. **Alt menü:** Görevler · Kat · Sesli komut.

Veri: `Task` (staffId = ben), diğer personelin `TEMİZLENİYOR` görevleri, `Notification`, `Room`.

Durumlar: görev yoksa ŞİMDİ kartı yerine "Şu an uygun oda yok. Ajan yeni bir pencere açılınca haber verecek." Görev başkası tarafından üstlenildiyse satırda "Ali temizliyor" yazar ve tıklanamaz.

---

## P2 · Personel-2-Kapida

**Amaç:** Kapıdayken tek dokunuşla durum bildirmek. Büyük butonlar, az metin.

Bölümler:
1. Üst bar: geri (→ P1) + "Görev" + saat.
2. **Kahraman kart:** oda kodu (display **72 px**), "Ofis · A Blok, Kat 2", yeşil rozet "Temizlenebilir · 11:50'ye kadar", altında "Pencere · 53 dk kaldı" ilerleme çubuğu (kalan süre / toplam pencere).
3. Gizlilik notu: `Lock` "Hocanın nerede olduğu gösterilmez, yalnızca izin."
4. Esnek boşluk (butonlar başparmak bölgesinde, ekranın altında).
5. **2×2 buton ızgarası, her biri 120 px, ikon 32 px + 19 px kalın metin:**
   - **Başladım:** dolu mavi `#1E4FB8`, `Play` → `POST /api/tasks/{id} { action: 'start' }`
   - **Bitti:** dolu yeşil `#17663F`, `Check` → `{ action: 'done' }` → P1'e döner, oda herkes için "Temiz"
   - **Odada:** kırmızı açık zemin + 2 px kırmızı çerçeve, `DoorClosed` → `{ action: 'occupied' }` → P3
   - **Giremedim:** gri açık zemin + gri çerçeve, `Lock` → `{ action: 'blocked' }` → P3 benzeri ekran

Durum varyasyonu: "Başladım"dan sonra Başladım butonu pasifleşir ve kahraman kartın rozeti mavi "Temizleniyor · 10:58'den beri" olur.

---

## P3 · Personel-3-Yeniden

**Amaç:** "Odada" bildiriminden sonra ajanın yeniden planlamasını göstermek.

Bölümler:
1. Üst bar: "Görevlerim" + saat.
2. **Teşekkür kartı:** yeşil tik, "Teşekkürler {ad}", "A-210 sonraya alındı. 13:00'ten sonra kapı çalmadan tekrar sıraya girecek." (ajanın `defer` kararından).
3. **Ajan kartı, siyah zemin:** ✦ "AJAN YENİ GÖREV VERDİ" (açık mavi), oda kodu (display 44 px), yeşil pencere rozeti, gerekçe metni, beyaz "Göreve git →" butonu (→ P2, yeni görevle).
4. **SONRA:** listede ertelenen oda kırmızı nokta + "Ofis · ertelendi" + "13:00 sonrası".
5. Dipnot: `Info` "\"Odada\" bildirimin müsaitlik tahminine veri olarak eklendi."
6. Alt menü.

Ajan cevabı gelene kadar (LLM gecikmesi) ajan kartı yerine iskelet + "Ajan yeniden planlıyor…" gösterilir. Fallback modunda kart aynı, ✦ yerine etiket "PLAN GÜNCELLENDİ".

---

## P4 · Personel-4-Kat (SHOULD)

**Amaç:** Kattaki bütün oda ve sınıfların canlı rengi.

Bölümler:
1. Üst bar: "Kat görünümü" + "10:52 · canlı".
2. **Kat seçici:** iki parçalı segment (Kat 1 | Kat 2), personelin katı varsayılan.
3. **OFİSLER:** 4 sütun ızgara, kare 84 px yüksek `RoomTile`: üstte oda kodu (display 16), altta 11 px durum etiketi (iki satır olabilir). Renk "Durum → görsel eşlemesi" tablosundan. `active` kartta sağ üstte baş harf avatarı, kendine atanmışsa "Atandı · sen". `clean` kartta sağ üstte yeşil tik.
4. **SINIFLAR:** 3 sütun, aynı kart. Sınıf etiketleri: "Boş, temizlik gerekli · 12:00'ye kadar", "Ders var · 11:50'ye kadar", "Temiz 08:45 · Zeynep".
5. **Lejant:** Uygun · Şimdi değil · Bilinmiyor · Atandı/temizleniyor · Temiz.
6. Alt kart: diğer kattaki arkadaşlar ("Kat 1: Ali B-104'ü temizliyor · Zeynep A-104'te").
7. Alt menü, "Kat" seçili.

---

## Yonetici-Panel

**Amaç:** Canlı görünürlük, ölçüm ve ajanın şeffaflığı. Akışkan sayfa: `max-width: 1360px`, dar ekranda sütunlar alt alta.

Bölümler:
1. **Header:** logo + "Mühendislik Fakültesi · A Blok", sağda saat rozeti ("Salı · 11:05") ve "✦ Gün özeti oluştur" butonu (→ `POST /api/summary`).
2. **KPI ızgarası** (`repeat(auto-fit, minmax(220px, 1fr))`), her biri `KpiCard`:
   - Kapsama (bugün): "%32", yeşil çubuk, "22 oda ve sınıfın 7'si temiz"
   - Sürüyor / sırada: "2 / 6", "4 oda şu an rahatsız etmeyin ya da derste"
   - Boşa giden ziyaret: "1" (bugünkü `occupied` + `blocked` sayısı), son olayın açıklaması
   - Geciken (3+ gün): "1", kırmızı rakam, oda kodu
3. **İki sütun** (sol `flex: 999 1 560px`, sağ `flex: 1 1 380px`):
   - **Sol üst, Canlı kat planı:** başlık + lejant. Her kat için etiket (KAT 1, KAT 2) ve `RoomTile` ızgarası (`auto-fill, minmax(104px, 1fr)`, 64 px yükseklik). Ofisler ve sınıflar aynı ızgarada.
   - **Sol alt, yan yana iki kart:**
     - **AI günlük özeti:** ✦ başlık, "11:05 itibarıyla", `/api/summary` metni (2 paragraf, sonuncusu "**Öneri:** …"), dipnot "AI tarafından yazıldı · sayılar sistem verisiyle doğrulandı".
     - **Personel yükü:** her personel için ad + "3 bitti / 5" + iki parçalı çubuk (koyu yeşil = biten, açık mavi = atanmış bekleyen).
   - **Sağ, Ajan Günlüğü** (`AgentLog`): başlık + yeşil "canlı" noktası. Yeniden eskiye `LogEntry` listesi:
     - Satır 1: saat (display) · tetikleyici ("ders bitti · B-104", "\"Odada\" bildirimi · A-210", "periyodik tik", "hoca durumu değişti · A-212") · sağda mod rozeti: `llm` (mavi) ya da `fallback` (gri).
     - Gerekçe paragrafı (Türkçe, ajandan).
     - Araç çağrıları mono yazıyla: `assign_task(ali, B-104, normal)`, `defer(A-210, 13:00)`.
     - `AgentLog.rejected[]` doluysa kırmızı kutu, `Ban` ikonu: "**Reddedildi (kural denetimi):** assign_task(fatma, A-212). Oda 13:00'e kadar \"rahatsız etmeyin\". Ajan kararını düzeltti." Bu kutu jüriye "kararı LLM verir, garantiyi kod verir" ilkesini gösterir, mutlaka yap.

Veri: tüm store (`Room`, `Task`, `AgentLog`, `User`), `/api/summary`.

---

## Demo

**Amaç:** `/demo` ana ekranı. Jüri bir paneldeki değişikliğin diğerlerini nasıl etkilediğini görür.

Bölümler:
1. **`ClockBar`, siyah tam genişlik:** logo + "DEMO KONTROL" rozeti · "Simüle saat **Salı 10:52**" (display 28 px) · sağda: "+15 dk" · "Saate atla" `<select>` (09:00 · sabah planı / 10:50 · B-104 boşalır / 15:00 · Dr. Ayşe derste) · "Oynat" · "✦ Ajanı tetikle" (mavi dolu) · "LLM açık" checkbox (kapatınca ajan fallback'e geçer, demo adımı 7) · "Seed'e sıfırla". Bar dar ekranda satır kırar.
   - API: `POST /api/clock { addMinutes: 15 }` / `{ set: '10:50' }`, `POST /api/agent/run`, sıfırlama ve LLM anahtarı için clock ya da ayrı bir debug rotası.
2. **Üç sütun** (flex-wrap, ortalı, 28 px boşluk):
   - "Akademisyen · Dr. Ayşe, A-212" başlığı + `PhoneFrame` içinde `AcademicPanel`.
   - "Personel · Fatma, Kat 2" başlığı + `PhoneFrame` içinde `StaffPanel`.
   - "Yönetici · canlı görünüm" başlığı + beyaz kart: 3 mini KPI (Kapsama, Sürüyor, Boşa ziyaret), "Ajan Günlüğü" (son 3 kayıt, en yenisi açık mavi vurgulu), en altta "AKIŞ: OLAY → AJAN → EKRAN" şeridi (Olay → Algıla (kod) → **Karar ver (LLM)** → Doğrula (kod) → Uygula + günlüğe yaz).
3. **`PhoneFrame`:** 8 px siyah kenar, dış köşe 46 px, iç alan 390×844 ve köşe 38 px, `overflow: hidden`. Sahte durum çubuğu (pil, sinyal) yok.

Tüm paneller 2 sn'de bir `/api/state`'i sorgular (SWR). Değişiklik olunca ilgili kart kısa bir vurgu animasyonu alabilir (isteğe bağlı).

---

## Demo senaryosu → ekran eşlemesi (PLAN.md Bölüm 4)

| Adım | Ekranda ne görünmeli |
|---|---|
| 1. 09:00 sabah planı | P1'de görev listesi dolar. Ajan Günlüğü'ne "periyodik tik · sabah planı" kaydı düşer |
| 2. Dr. Ayşe'nin cümlesi | A1 → A2 (Şunu anladım) → Onayla → A3 kırmızı kart. Günlüğe "hoca durumu değişti · A-212" |
| 3. 10:50 B-104 boşalır | Günlükte "ders bitti · B-104 → Ali". Fatma'nın P1'inde "Ali · B-104 temizliyor" çipi |
| 4. Fatma "Odada" der (A-210) | P2 → P3. Günlükte defer + yeni assign_task (+ varsa reddedilen çağrı) |
| 5. Ali "Bitti" der | B-104 kat planında "Temiz 11:05 · Ali", kapsama yüzdesi artar |
| 6. Yönetici | KPI'lar, Ajan Günlüğü, "Gün özeti oluştur" → AI özeti |
| 7. LLM kapatılır | ClockBar'da "LLM açık" kaldırılır, sonraki kayıtlar `fallback` rozetiyle gelir |

Not: Tasarımda Dr. Ayşe'nin ofisi **A-212**, Fatma'nın "Odada" vakası **A-210**. PLAN.md ikisine de A-212 diyordu, seed verisinde bu ayrımı koru.
