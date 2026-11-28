// Giriş hesapları üretir: rastgele şifre + scrypt özeti + AUTH_SECRET.
//   npx tsx scripts/auth-kullanici.ts juri1@temisapp.com.tr:juri juri2@temisapp.com.tr:juri admin@temisapp.com.tr:admin
// Şifreler ekrana basılır (kullanıcılara iletmek için). Sunucu .env satırları deploy/.env.auth dosyasına yazılır
// (.env* gitignore'da). Şifre vermek için: email:rol:şifre
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { hashPassword } from "../lib/auth";
import { ROLES } from "../lib/session";

const args = process.argv.slice(2);
if (!args.length) {
  console.error("Kullanım: npx tsx scripts/auth-kullanici.ts email:rol[:şifre] ...  (rol: admin | juri)");
  process.exit(1);
}
const pick = (n: number) => {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return Array.from(randomBytes(n), (b) => abc[b % abc.length]).join("");
};
const users = args.map((a) => {
  const [email, role, password] = a.split(":");
  if (!email?.includes("@") || !(ROLES as readonly string[]).includes(role)) {
    console.error(`Geçersiz: ${a}`);
    process.exit(1);
  }
  return { email: email.trim().toLowerCase(), role, password: password || `${pick(4)}-${pick(4)}-${pick(4)}` };
});
const line = users.map((u) => `${u.email}|${u.role}|${hashPassword(u.password)}`).join(",");
writeFileSync("deploy/.env.auth", `AUTH_SECRET=${randomBytes(48).toString("base64url")}\nAUTH_USERS=${line}\n`, { mode: 0o600 });
console.log("Hesaplar:");
for (const u of users) console.log(`  ${u.role.padEnd(5)}  ${u.email.padEnd(30)}  ${u.password}`);
console.log("\nSunucu .env satırları deploy/.env.auth dosyasına yazıldı (git'e girmez).");
