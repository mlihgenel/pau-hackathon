// npm run db:init → SQLite dosyasını kurar/göç eder, taze demo durumunu kaydeder, gerçek derslik programını içe aktarır.
//   DB_PATH=/yol/kapikolu.db npm run db:init   (varsayılan data/kapikolu.db)
// Not: çalışan bir `next dev` kendi bellek içi durumunu bir sonraki mutasyonda yeniden yazar.
import { join } from "node:path";
import { createInitialState } from "../lib/seed";
import { classroomFreeWindows, DEFAULT_DB_PATH, DERSLIK_DATASET, dbStats, importDerslik, openDb, saveState } from "../lib/db";

const path = process.env.DB_PATH ?? DEFAULT_DB_PATH;
const db = openDb(path);
console.log(`DB: ${path}`);

saveState(db, createInitialState());
console.log("Demo durumu (seed) kaydedildi.");

const imp = importDerslik(db, join(process.cwd(), "data", "derslikler.json"));
console.log(`Derslik programı içe aktarıldı (${DERSLIK_DATASET}): ${imp.rooms} derslik, ${imp.users} hoca, ${imp.lectures} ders bloğu.`);

const st = dbStats(db);
console.log(`\nŞema sürümü: ${st.version}`);
console.table(st.tables);
console.table(st.byDataset);

const ROOM = "MUH-A-K2-36";
const [w] = classroomFreeWindows(db, DERSLIK_DATASET, 3, 15, ROOM);
console.log(`\n${ROOM} Çarşamba boş pencereler (08:00-18:00, en az 15 dk):`);
for (const x of w?.windows ?? []) console.log(`  ${x.start}-${x.end} (${x.minutes} dk)`);
db.close();
