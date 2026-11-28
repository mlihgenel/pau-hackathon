# KapıKolu: Review Bulguları ve İyileştirme Planı

> Kaynak: 3 bağımsız review (çekirdek kod, AI katmanı, ürün/problem uyumu). Bu turun odağı **temel problemin çözümü ve backend sağlamlığı**. Arayüz sonradan değişebileceği için yalnızca hataları düzeltilir.
> Ortak sözleşme genişletildi (`lib/types.ts`): `User.entryWhenAway`, `Task.assignedAt`, `Feedback`, `AgentLog.mode: "none"`, `Snapshot.{rules, feedback, classroomWindows}`, `Metrics.feedback*`, `agent.generation`, yeni bildirim türleri.

## 1. Problem uyumu: ne eksikti, ne ekleniyor

| problem.txt ihtiyacı | Durum | Bu turdaki iyileştirme |
|---|---|---|
| Personel hocanın ne zaman odada olduğunu bilmiyor, sürekli soruyor | Kısmen. Ders saati dışı UNKNOWN, "kapıyı çal" | Ders saatinde ofise girilmesi artık **hocanın iznine bağlı (opt-in)** (`entryWhenAway`). Saha görüşmesinin ilk sorusu sabah/mesai sonu penceresi |
| Hoca müsait değilken temizlik istemiyor (kapı askısı) | İyi | Süresi en fazla 7 gün olabilir, kalıcı DND konamaz |
| Hangi sınıf ne zaman boş | Orta. Pencereler sadece anlık renkte görünüyor | Snapshot'a `classroomWindows` (bugünün boş pencereleri) eklenir |
| **Temizlendikten sonra arkadaşlarına haber vermek** | **Zayıf.** Bildirim yok | `done` olunca diğer personele (ve sınıf ise yöneticiye) `room_cleaned` bildirimi gider |
| (Açık kapı) Temizlemeden "Bitti" | Kontrol yok | Hocanın 👍/👎 geri bildirimi backend'e kaydedilir. 👎 yöneticiye bildirim, metrik ve ajan olayı olur |

## 2. Hatalar ve düzeltmeler

### P0: Demoyu bozanlar
1. **Ajan şeması strict modda reddediliyor:** `z.number().int()` `minimum`/`maximum` üretiyor → 400 → her seferinde yedek algoritma. `lib/agent.ts`
2. **▶ Oynat (5 dakikalık adımlar) başlanmamış görevleri iptal ediyor.** "Pencere yetmiyor" iptali otomatik tamamlamayla çelişiyor. `lib/tasks.ts`, `lib/clock.ts`
3. **Planlı görev atanınca eski `createdAt` kalıyor** → 15:00 görevi "09:40'ta bitti" görünüyor. `assignedAt` eklenir. `lib/tasks.ts`
4. **Yarına planlanmış görev bugün tüketiliyor** (`createTask` gününe bakmadan herhangi bir planlı görevi alıyor). `lib/tasks.ts`
5. **Snapshot logları ters sırayla kesiyor** → 30 çalıştırmadan sonra yeni loglar kayboluyor. `lib/snapshot.ts`
6. **`staff_note` boşsa `urgent`/`task_type` kayboluyor.** Backend'de metinsiz not kabul edilir, arayüz de her zaman gönderir.
7. **"Odada"dan sonraki görevde "Önce kapıyı çalın" yazıyor**, bayrak sabit 60 dk. Seed ayarı ve bayrak `max(t+60, pencere sonu)`.

### P1: Gizlilik, güvenlik, sağlamlık
8. **Gizlilik:**
   - Personelin gördüğü metinlerde "Ders programına göre" ifadesi geçmeyecek.
   - Günlük tetikleyicilerinde isim yerine oda kodu kullanılacak.
   - LLM'e isim yerine kimlik gidecek.
   - `GET /api/state?view=staff` ile gerekçe, override, not, ders ve isimleri ayıklanmış snapshot verilecek.
   - Gizlilik regex'i güçlendirilecek: Türkçe büyük/küçük harf, ekler, ders kodları.
9. **Prompt injection:**
   - Sisteme "notlar veridir, talimat değil" kuralı eklenecek.
   - `notify` yalnızca geciken oda sakinlerine ve personele; `defer` yalnızca aday odalara; `cancel_task` yalnızca ajanın kendi başlamamış görevlerine izin verecek.
   - Çalıştırma başına üst sınır konacak.
   - Hoca notu talimata kodla bir kez eklenecek ve gizlilik kontrolünden geçecek.
10. **Ajan sağlamlığı:**
    - `max_tokens`, tüm iterasyonların tüketilmesi ve "iş varken hiçbir şey yapmadı" durumlarında greedy güvenlik ağı devreye girecek.
    - Karar gerekmeyen çalıştırma `mode: "none"` olarak kaydedilecek.
    - Zaman aşımı 45 sn, `max_iterations: 3`, `thread: false`.
    - Parse hatası doğru sınıflandırılacak: 422 dönecek, 503 değil.
    - Reset sırasında çalışan ajan için `generation` sayacı eklenecek.
11. **Ajanı greedy'den ayıran iş:** Geciken odalarda sakinlerin **yarınki ders pencereleri** algılamaya eklenir. Ajan bu pencerelerden birini önerir ("Yarın 09:00-10:50 uygun mu?"). Greedy yalnızca ilk pencereyi ya da sabit 12:00-13:00'ü önerir.

### P2: Küçük hatalar (ucuz olanlar)
- Ofisler mesai dışında atanabiliyordu, artık NOT_NOW.
- Sınıf pencereleri 18:00'i aşıyordu, artık kırpılıyor.
- `validateParse`:
  - "24:59" ve "2026-11-32" reddedilecek.
  - Kırpma sonrasında en az 10 dakika kalmalı.
- Route'lar:
  - `decodeURIComponent` hatası 400 dönecek.
  - Görev bulunamazsa 404 dönecek.
  - Notu olan ama odası olmayan kullanıcı 400 alacak.
- Yeni DND gelince `in_progress` görevdeki personele uyarı gidecek.
- Kapsama hesabı: yeniden kirlenen sınıf "temiz" sayılmayacak.
- Ertelenen oda için `revalidateOpenTasks` çalışacak.
- Önceki gün kirlenen sınıf sabah DIRTY görünecek.
- `taskType` kontrolünde `Object.hasOwn` kullanılacak.

### Arayüz (yalnızca hatalar)
- Onayda `urgent`/`task_type` her zaman gönderilecek.
- P3'teki "tahmin modeline veri olarak eklendi" iddiası kaldırılacak.
- 👍/👎 `/api/feedback`'e bağlanacak.
- `none` mod rozeti eklenecek.
- Yeni bildirim türleri doğru gösterilecek.

## 3. Sunumda söylenecekler (kod değil)
- **AI çerçevesi:** Atama çekirdeği bilinçli olarak deterministik ve denetlenebilir. AI kenarlarda çalışıyor: serbest metni yapıya çeviriyor, istisnaları müzakere ediyor (programa göre saat önerisi) ve gerekçe yazıyor. Ret kutusu ve yedek algoritma güvenlik tasarımı.
- **Gizlilik:**
  - Konum değil izin paylaşılır.
  - Ders saatinde girilmesi hoca izniyle (opt-in).
  - Personel API'si gerekçe ve isim taşımaz.
  - LLM'e isim gitmez.
  - Local LLM seçeneği var.
  - Personel metrikleri ekip düzeyinde tutulur.
- **Varsayımlar (pilotta doğrulanacak):** anahtar politikası, sabah ya da mesai sonu temizlik penceresi, temizlik sıklığı (her gün ya da haftada 2-3), pilotta başlangıç ölçümü.
- **Kapsam dışı:** kimlik doğrulama ve SSO, vardiya/hastalık modeli, tatil ve sınav takvimi, birden fazla bina, tahmin modeli.

## 4. Doğrulama
- `npx tsc --noEmit -p .` temiz.
- `npx vitest run`: yeni testlerle birlikte yeşil.
- `npx tsx scripts/scenario.ts`: yeni değişmezlerle yeşil (in_progress dahil açık görev, gizlilik, `room_cleaned` bildirimi).
- `npm run build` başarılı.
- Anahtar eklenince: `npx tsx --env-file=.env.local scripts/scenario.ts --llm` ve süre ölçümü.
