#!/usr/bin/env python3
"""PAÜ "Derslik Kullanım Durumu" Excel dosyalarını KapıKolu için JSON'a çevirir.

Kullanım:
    python3 scripts/derslik_donustur.py data/raw/derslik-programlari data/derslikler.json

- Sadece standart kütüphane kullanır (.xlsx bir zip + XML dosyasıdır).
- Hackathon kuralı gereği gerçek hoca adları JSON'a yazılmaz. Her hocaya sabit bir
  kimlik (H001...) ve kurgusal bir isim verilir. Aynı girdi her zaman aynı eşlemeyi üretir.
- Sınıf kodu, kapasite, gün/saat, ders kodu/adı, şube, öğrenci sayısı ve bölüm gerçektir.
"""
import json
import random
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
SLOT_RE = re.compile(r"^(\d\d:\d\d) - (\d\d:\d\d)$")
COURSE_RE = re.compile(r"^(?P<code>.+?) - (?P<section>\d+) - (?P<students>\d+) \*\s*(?P<name>.*)$", re.S)
DEPT_RE = re.compile(r"^(?P<code>\d+) - (?P<name>.+?)(?: \((?P<unit>[^()]+)\))?$")
ROOM_RE = re.compile(r"^(?P<code>(?P<fac>[A-ZÇĞİÖŞÜ]+)-(?P<block>[A-Z])-(?P<floor>Z|K\d+)-(?P<no>\d+))")
DAYS = {"Pazartesi": 1, "Salı": 2, "Çarşamba": 3, "Perşembe": 4, "Cuma": 5, "Cumartesi": 6, "Pazar": 7}

FIRST = ["Ahmet", "Mehmet", "Elif", "Zeynep", "Murat", "Selin", "Burak", "Deniz", "Ece", "Kerem",
         "Aslı", "Emre", "Gizem", "Onur", "Pınar", "Serkan", "Tuba", "Umut", "Yasemin", "Cem",
         "Derya", "Erkan", "Feride", "Gökhan", "Hande", "İlker", "Melis", "Nihat", "Özge", "Sinan",
         "Tolga", "Ufuk", "Vildan", "Yiğit", "Berna", "Caner", "Dilan", "Ercan", "Figen", "Hakan",
         "Irmak", "Kaan", "Leyla", "Mert", "Nazlı", "Oğuz", "Rana", "Sevgi", "Taner", "Ülkü",
         "Bora", "Canan", "Doruk", "Ebru", "Ferhat", "Gamze", "Halil", "İpek", "Koray", "Merve"]
LAST = ["Akın", "Bayram", "Ceylan", "Doğru", "Erdem", "Gündüz", "Işık", "Kalkan", "Mutlu", "Oral",
        "Pekcan", "Sarı", "Tuna", "Uslu", "Yalın", "Zengin", "Altay", "Bilgin", "Coşkun", "Duman",
        "Ekinci", "Güven", "Karaca", "Kılıç", "Okur", "Önal", "Sezer", "Toprak", "Uysal", "Yüce",
        "Aksoy", "Bozkurt", "Çınar", "Demirel", "Erkan", "Gezer", "Kaplanoğlu", "Kurt", "Oktay", "Polat",
        "Sönmez", "Tekin", "Ünal", "Varol", "Yazıcı", "Arslan", "Başaran", "Çakır", "Dinç", "Eren"]


def read_sheet(path: Path):
    """İlk sayfayı satır listesi olarak döndürür. Boş satırlar atlanır, hücreler sütun indeksine göre hizalanır."""
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall(f"{NS}si"):
            shared.append("".join(t.text or "" for t in si.iter(f"{NS}t")))
    rows = []
    for r in ET.fromstring(z.read("xl/worksheets/sheet1.xml")).iter(f"{NS}row"):
        cells = {}
        for c in r.findall(f"{NS}c"):
            v, t = c.find(f"{NS}v"), c.get("t")
            if t == "s" and v is not None:
                val = shared[int(v.text)]
            elif t == "inlineStr":
                val = "".join(x.text or "" for x in c.iter(f"{NS}t"))
            else:
                val = v.text if v is not None else ""
            if val:
                letters = re.match(r"[A-Z]+", c.get("r")).group(0)
                idx = 0
                for ch in letters:
                    idx = idx * 26 + ord(ch) - 64
                cells[idx - 1] = val.strip()
        if cells:
            rows.append([cells.get(i, "") for i in range(max(cells) + 1)])
    return rows


def cell(row, i):
    return row[i] if i < len(row) else ""


def parse_file(path: Path):
    rows = read_sheet(path)
    m = ROOM_RE.match(cell(rows[1], 3))
    if not m:
        raise ValueError(f"{path.name}: derslik adı okunamadı")
    floor_code = m["floor"]
    room = {
        "id": m["code"], "code": m["code"], "type": "classroom",
        "block": m["block"], "floorCode": floor_code,
        "floor": 0 if floor_code == "Z" else int(floor_code[1:]),
        "number": m["no"],
        "capacity": int(float(cell(rows[2], 3) or 0)),
        "examCapacity": int(float(cell(rows[2], 8) or 0)),
    }
    header = next(r for r in rows if cell(r, 0).startswith("GÜN"))
    day_cols = sorted((i, DAYS[v]) for i, v in enumerate(header) if v in DAYS)

    def day_of(col):
        d = None
        for c, w in day_cols:
            if c <= col:
                d = w
        return d

    slots, entries = [], []
    for i, r in enumerate(rows):
        sm = SLOT_RE.match(cell(r, 0))
        if not sm:
            continue
        slots.append((sm[1], sm[2]))
        nxt = [rows[j] for j in (i + 1, i + 2) if j < len(rows) and not SLOT_RE.match(cell(rows[j], 0))]
        for col in range(1, len(r)):
            if not r[col]:
                continue
            cm = COURSE_RE.match(r[col])
            dept_raw = cell(nxt[1], col) if len(nxt) > 1 else ""
            dm = DEPT_RE.match(dept_raw)
            entries.append({
                "weekday": day_of(col), "start": sm[1], "end": sm[2],
                "courseCode": cm["code"].strip() if cm else r[col].split("\n")[0],
                "courseName": " ".join(cm["name"].split()) if cm else "",
                "section": int(cm["section"]) if cm else None,
                "studentCount": int(cm["students"]) if cm else None,
                "instructorRaw": cell(nxt[0], col) if nxt else "",
                "departmentCode": dm["code"] if dm else "",
                "department": dm["name"] if dm else dept_raw,
                "unit": (dm["unit"] or "") if dm else "",
            })
    return room, slots, entries


def merge_blocks(entries, slot_order):
    """Aynı gün, aynı ders/şube/hoca için art arda gelen slotları tek bir ders bloğunda birleştirir."""
    key = lambda e: (e["roomId"], e["weekday"], e["courseCode"], e["section"], e["instructorRaw"], e["department"])
    entries.sort(key=lambda e: (key(e), slot_order[e["start"]]))
    out = []
    for e in entries:
        last = out[-1] if out else None
        if last and key(last) == key(e) and slot_order[e["start"]] == slot_order[last["_lastStart"]] + 1:
            last["end"], last["_lastStart"] = e["end"], e["start"]
        else:
            out.append({**e, "_lastStart": e["start"]})
    for e in out:
        e.pop("_lastStart")
    return out


def pseudonymize(real_names):
    """Gerçek adı → (H001, kurgusal ad). Deterministik çalışır, gerçek adlarla çakışmaz."""
    real_set = {n.casefold() for n in real_names}
    combos = [f"{f} {l}" for f in FIRST for l in LAST]
    random.Random(2026).shuffle(combos)
    pool = (c for c in combos if c.casefold() not in real_set)
    return {n: (f"H{i:03d}", next(pool)) for i, n in enumerate(sorted(real_names), start=1)}


def main(src_dir, out_path):
    rooms, all_entries, slots = [], [], None
    for p in sorted(Path(src_dir).glob("*.xlsx")):
        room, s, entries = parse_file(p)
        rooms.append(room)
        slots = slots or s
        for e in entries:
            e["roomId"] = room["id"]
        all_entries += entries
    slot_order = {start: i for i, (start, _) in enumerate(slots)}
    lectures = merge_blocks(all_entries, slot_order)

    names = {n for e in lectures for n in re.split(r"\s*[\n,;]\s*", e["instructorRaw"]) if n}
    mapping = pseudonymize(names)
    for i, e in enumerate(sorted(lectures, key=lambda e: (e["roomId"], e["weekday"], slot_order[e["start"]])), 1):
        people = [n for n in re.split(r"\s*[\n,;]\s*", e.pop("instructorRaw")) if n]
        e["id"] = f"L{i:04d}"
        e["instructorIds"] = [mapping[n][0] for n in people]
        e["instructor"] = ", ".join(mapping[n][1] for n in people)
    lectures.sort(key=lambda e: e["id"])
    order = ["id", "roomId", "weekday", "start", "end", "courseCode", "courseName", "section",
             "studentCount", "instructorIds", "instructor", "departmentCode", "department", "unit"]
    data = {
        "source": "PAÜ Mühendislik Fakültesi A Blok, Derslik Kullanım Durumu (haftalık program, 2025-26 Güz)",
        "note": "Hoca adları kurgusaldır (takma ad). Sınıf, kapasite, gün/saat, ders ve bölüm bilgileri gerçektir.",
        "weekdays": {str(v): k for k, v in DAYS.items()},
        "slots": [{"start": a, "end": b} for a, b in slots],
        "rooms": rooms,
        "instructors": sorted(({"id": i, "name": n} for i, n in mapping.values()), key=lambda x: x["id"]),
        "lectures": [{k: e[k] for k in order} for e in lectures],
    }
    Path(out_path).write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(rooms)} derslik, {len(all_entries)} dolu slot → {len(lectures)} ders bloğu, "
          f"{len(mapping)} hoca (takma ad) → {out_path}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
