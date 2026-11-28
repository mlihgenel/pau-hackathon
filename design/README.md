# KapıKolu UI tasarımı (ajan için giriş noktası)

Bu klasör KapıKolu'nun arayüz tasarımını içerir. Tasarım `PLAN.md` Bölüm 2.1 (Arayüzler), 4 (Uçtan Uca Akış), 5 (MVP) ve 6 (Teknik Mimari) esas alınarak hazırlandı. Görevin bu tasarımı **Next.js (App Router) + TypeScript + Tailwind + shadcn/ui** ile UI katmanına çevirmek.

## Okuma sırası

1. `../PLAN.md`: ürün, veri modeli, API rotaları, AI katmanı. Tek doğru kaynak orası.
2. Bu dosya: kurallar, tokenlar, ekran → component → rota eşlemesi.
3. `SCREENS.md`: her ekranın bölümleri, gösterdiği veri, butonların çağırdığı API ve durum varyasyonları.
4. Her ekran için `png/<Ad>.png` (nasıl görünmeli) ve `screens/<Ad>.html` (birebir ölçü, renk, metin).

## Klasör yapısı

```
design/
  README.md        ← bu dosya
  SCREENS.md       ← ekran ekran spesifikasyon
  tokens.json      ← renk, font, ölçü tokenları
  screens/*.html   ← her ekranın statik HTML'i (inline stil). Tarayıcıda açılabilir.
  png/*.png        ← her ekranın görüntüsü
```

| Dosya | Ne | Boyut |
|---|---|---|
| `Akis` | Uçtan uca akış diyagramı (4 kulvar). Kod değil, bağlam için | 1840×1144 |
| `Akademisyen-1-Durum` | A1 · Ana durum ekranı | 390×844 |
| `Akademisyen-2-Onay` | A2 · "Şunu anladım" AI onay ekranı | 390×844 |
| `Akademisyen-3-Bugun` | A3 · Kaydedildi + günün planı + haftalık kural | 390×844 |
| `Akademisyen-4-QR` | A4 · Kapı QR kartı. **Sadece slayt mock'u, kodlanmayacak** | 390×844 |
| `Personel-1-Gorevler` | P1 · Sıradaki görevlerim | 390×844 |
| `Personel-2-Kapida` | P2 · Görev detayı ve 4 büyük buton | 390×844 |
| `Personel-3-Yeniden` | P3 · "Odada" sonrası ajanın yeni görevi | 390×844 |
| `Personel-4-Kat` | P4 · Kat görünümü (SHOULD) | 390×844 |
| `Yonetici-Panel` | Yönetici paneli + Ajan Günlüğü + AI özeti | akışkan, 1440'ta tasarlandı |
| `Demo` | `/demo` ana ekranı: saat kontrolü + 3 panel | akışkan, 1760'ta tasarlandı |

## HTML dosyalarını nasıl kullanmalı

- HTML'ler **görsel referans**. Kopyalayıp yapıştırma. Inline stilleri Tailwind sınıflarına, tekrar eden parçaları component'lere çevir.
- Ekrandaki isimler, oda kodları, saatler ve sayılar (Fatma, A-210, %32, 10:52 ...) **örnek seed verisi**. Bunları koda gömme, store'dan (`/api/state`) oku. Hangi alanın nereden geldiği `SCREENS.md`'de yazıyor.
- Linkler (`href="Personel-2-Kapida.html"`) ekranlar arası geçişi gösterir. Uygulamada bunlar panel içi state geçişi olacak, ayrı sayfa değil (aşağıya bak).
- `Demo.html` içindeki telefonlar `<iframe>` ile A1 ve P1'i gösteriyor. Uygulamada iframe kullanma, aynı component'leri doğrudan render et.

## Ekran → component → rota

`PLAN.md` Bölüm 6'daki component isimleri kullanılır.

| Component | İçerdiği ekranlar | Panel içi akış | Rota |
|---|---|---|---|
| `ClockBar` | Demo üst bar | — | `/demo` |
| `PhoneFrame` | Demo'daki siyah telefon çerçevesi (390×844 iç alan) | — | — |
| `AcademicPanel` | A1, A2, A3 | `view: 'status' \| 'confirm' \| 'today'`. A1 "AI'a anlat" → `/api/parse` → A2. A2 "Onayla" → `/api/status` → A3. A2 "Düzelt" → A1 | `/demo`, `/akademisyen` |
| `StaffPanel` | P1, P2, P3, P4 | `view: 'tasks' \| 'task' \| 'replanned' \| 'floor'`. P1 "Göreve git" → P2. P2 "Odada" → P3. Alt menü "Kat" → P4 | `/demo`, `/personel` |
| `AdminPanel` | Yönetici paneli (KPI + kat planı + AI özeti + personel yükü) | — | `/yonetici` (demo'da sıkıştırılmış hali) |
| `AgentLog` | Ajan Günlüğü listesi | — | AdminPanel ve Demo içinde |

Ortak küçük component'ler (öneri): `StatusDot`, `StatusPill`, `RoomTile`, `SectionLabel`, `TabBar`, `AiReason` (✦ ikonlu mavi kutu), `LogEntry`, `KpiCard`.

## Öncelik (PLAN.md Bölüm 5 ile uyumlu)

1. **MUST:** `Demo` sayfası, `ClockBar`, `PhoneFrame`, A1 + A2 (+ onay sonrası kırmızı durum), P1 + P2 + P3, `AgentLog`, yönetici KPI'ları.
2. **SHOULD:** A3'ün "Bugün" listesi ve haftalık kural, P4 kat görünümü, yönetici panelindeki kat planı ve personel yükü, `/akademisyen` `/personel` `/yonetici` rotaları.
3. **WON'T:** A4 QR kartı (yalnızca slaytta görsel), sesli komut butonu (görünür ama işlevsiz kalabilir).

## Değişmez kurallar

- **Gizlilik:** Personel ekranlarında (P1–P4) hocanın adı, konumu ya da "hoca derste" gibi bir ifade **hiç geçmez**. Sadece "oda temizlenebilir mi, ne zamana kadar" gösterilir. AI gerekçesi de bu kurala uyar: "Ders programına göre oda 11:50'ye kadar uygun" olur, "Hoca derste" olmaz. Ajan prompt'u da gerekçeyi buna göre yazmalı.
- **Durum renkleri tek bir yerden gelir.** `lib/status.ts` gibi bir yerde müsaitlik + temizlik durumunu görsel duruma çeviren tek bir fonksiyon yaz (`SCREENS.md` → "Durum → görsel eşlemesi"). Renkleri component'lere elle dağıtma.
- **Emoji yok.** İkonlar `lucide-react` (tablo aşağıda). PLAN.md'deki 🟢🔴⚪ yerine renkli nokta (`StatusDot`) kullanılır.
- **Metinler Türkçe ve aynen.** Buton etiketleri: "Temizlenebilir", "Rahatsız Etmeyin", "Bugün Gerek Yok", "AI'a anlat", "Onayla ve kaydet", "Düzelt", "Göreve git", "Başladım", "Bitti", "Odada", "Giremedim". Personel ekranında az metin, büyük yazı.
- **Dokunma alanı en az 44 px.** Ana butonlar 56 px, personelin 4 büyük butonu 120 px yüksek.
- **Erişilebilirlik:** gerçek `<button>`, `<a>`, `<label>` + `<textarea>`. İkon-tek butonlara `aria-label` ver.
- **Onay zorunlu:** A2'de hoca "Onayla ve kaydet"e basmadan `/api/status` çağrılmaz.
- Telefon panelleri sabit **390×844** tasarlandı. Demo'da `PhoneFrame` içinde, tek başına rotalarda (`/personel`) tam ekran mobil.

## Tokenlar → Tailwind

`tokens.json` tam liste. `tailwind.config.ts` için:

```ts
theme: {
  extend: {
    colors: {
      ink: { DEFAULT: '#111418', soft: '#2B303A' },
      muted: { DEFAULT: '#5A6170', strong: '#3A414D' },
      line: { DEFAULT: '#E3E6EB', strong: '#D5D9E0', soft: '#EEF0F3' },
      ground: '#F2F3F5',
      ai: { tint: '#F2F5FD', border: '#D6E0F5', text: '#24304A' },
      ok:      { fg: '#17663F', bg: '#E2F2E8', dot: '#22A05B' },
      dnd:     { fg: '#B42318', bg: '#FCE7E4', dot: '#E0442F', strong: '#8E1C13' },
      skip:    { fg: '#4B5361', bg: '#ECEEF1', dot: '#9AA1AD' },
      unknown: { fg: '#7A4E00', bg: '#FCF0D3', dot: '#E3A008' },
      active:  { fg: '#1E4FB8', bg: '#E3EBFC', dot: '#3B6FE0' },
    },
    fontFamily: {
      sans: ['var(--font-inter)', 'system-ui', 'sans-serif'],
      display: ['var(--font-space-grotesk)', 'var(--font-inter)', 'sans-serif'],
    },
    borderRadius: { card: '18px', 'card-lg': '22px', btn: '14px', tile: '12px' },
  },
}
```

Fontlar `next/font/google` ile: `Inter` (400/500/600/700) ve `Space_Grotesk` (500/600/700), `subsets: ['latin', 'latin-ext']` (Türkçe karakterler için `latin-ext` şart).

## İkonlar (lucide-react)

| Tasarımda | lucide |
|---|---|
| ✦ AI / ajan | `Sparkles` |
| Onay tiki | `Check` |
| Süre | `Clock` |
| Mikrofon / sesli komut | `Mic` |
| Bildirim | `Bell` |
| Geri | `ChevronLeft` |
| İleri ok | `ArrowRight` |
| Başladım | `Play` |
| Giremedim, gizlilik notu | `Lock` |
| Odada | `DoorClosed` |
| Temizlik tipi | `Brush` |
| Personele not | `MessageSquare` |
| Görev tipi / kurallar | `List` |
| Bugün | `Calendar` |
| Görevler sekmesi | `ListChecks` |
| Kat sekmesi | `LayoutGrid` |
| Reddedildi | `Ban` |
| Seed'e sıfırla | `RotateCcw` |
| Geri bildirim | `ThumbsUp`, `ThumbsDown` |
| Bilgi notu | `Info` |
| Logo | Özel SVG: yuvarlak köşeli dikdörtgen + üstte delik (kapı askısı). `screens/*.html` içindeki `<rect x="6" y="2" width="12" height="20" rx="3"/><circle cx="12" cy="7.5" r="2.2"/>` |

## Kaynak

Düzenlenebilir tasarım tuvali: https://claude.ai/artifact/KTG8QKxiFhsWtVLeU656xW (özel, erişim için tasarımı hazırlayan ekip arkadaşından paylaşım iste). Bu klasördeki dosyalar o tuvalden üretildi. Tuval değişirse bu klasör yeniden üretilir.
