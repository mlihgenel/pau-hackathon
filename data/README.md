# Veri

## `derslikler.json`: gerçek derslik programı (hoca adları kurgusal)

Kaynak: PAÜ Mühendislik Fakültesi A Blok "Derslik Kullanım Durumu" Excel çıktıları (26 derslik, 2025-26 Güz haftalık programı).
Hackathon kuralı gereği **hoca adları takma addır**. Sınıf, kapasite, gün/saat, ders, şube, öğrenci sayısı ve bölüm bilgileri gerçektir.

| Alan | İçerik |
|---|---|
| `slots` | 19 ders saati (45 dk ders, 10 dk ara; 08:00–08:45 … 23:40–00:25) |
| `rooms` | `id` (örn. `MUH-A-K2-36`), `floor` (Z=0, K2=2 …), `floorCode`, `number`, `capacity`, `examCapacity`, `type: "classroom"` |
| `instructors` | `id` (`H001`…), `name` (kurgusal) |
| `lectures` | Art arda slotlar birleştirilmiş ders blokları: `roomId`, `weekday` (1=Pazartesi … 7=Pazar), `start`, `end`, `courseCode`, `courseName`, `section`, `studentCount`, `instructorIds`, `instructor`, `department`, `departmentCode`, `unit` |

Özet: 26 derslik (Z:1, K2:12, K3:12, K4:1), 356 ders bloğu, 144 hoca. K4-41'de hiç ders yok.

## Yeniden üretme

Ham Excel'ler `data/raw/derslik-programlari/` altında durur ve **repoya girmez** (gerçek adlar içeriyor). Excel'ler elinizdeyse:

```bash
python3 scripts/derslik_donustur.py data/raw/derslik-programlari data/derslikler.json
```

Script sadece standart kütüphaneyi kullanır. Takma ad eşlemesi deterministiktir, aynı girdi her zaman aynı isimleri üretir.
