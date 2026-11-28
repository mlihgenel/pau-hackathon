#!/usr/bin/env bash
# KapıKolu site bloklarını nisaba'nın Caddy'sine ekler ya da GÜNCELLER. LAPTOPTA çalışır.
#   [EK_ALAN=temis.mertkirgil.com.tr] SSH_AUTH_SOCK=/tmp/kapikolu-agent.sock deploy/caddy-ekle.sh
# EK_ALAN: temisapp.com.tr'ye kalıcı yönlenecek ek adres(ler), virgülle (A kaydı aynı IP'yi göstermeli).
# Güvenlik: eski KapıKolu blokları çıkarılıp yenisi eklenmiş tam dosya ÖNCE konteynerde doğrulanır; geçmezse
# asıl Caddyfile'a dokunulmaz. Yedek alınır. Dosya tek dosya bind-mount olduğu için yerinde (cat >) yazılır.
set -euo pipefail
SUNUCU=${SUNUCU:-root@89.252.132.122}
ANAHTAR=${SSH_ANAHTAR:-$HOME/.ssh/nisaba-sunucu}
SSH=(ssh -o IdentitiesOnly=yes -i "$ANAHTAR" "$SUNUCU")
KOK=$(cd "$(dirname "$0")/.." && pwd)

YON="www.temisapp.com.tr${EK_ALAN:+, ${EK_ALAN//,/, }}"
echo "→ Asıl adres: temisapp.com.tr · yönlenen: $YON"
sed "s|^www.temisapp.com.tr {|$YON {|" "$KOK/deploy/Caddyfile.temisapp" | "${SSH[@]}" 'set -e
C=/opt/nisaba/Caddyfile
cat > /tmp/kapikolu-blok
# Eski KapıKolu bloklarını çıkar: başlığında temisapp.com.tr ya da temis.mertkirgil.com.tr geçen blok ve
# kendi yorum satırları; blok, sütun 0daki ilk "}" ile biter. Nisaba bloğu bu adları içermez.
awk '"'"'
  /^# (KapıKolu|Giriş uygulamanın|Asıl adres temisapp|KAPIKOLU-YONLENDIRME)/ { next }
  !skip && /^[^#[:space:]].*(temisapp\.com\.tr|temis\.mertkirgil\.com\.tr).*\{[[:space:]]*$/ { skip=1; next }
  skip { if ($0 ~ /^\}[[:space:]]*$/) skip=0; next }
  { print }
'"'"' "$C" | cat -s > /tmp/Caddyfile.temel
grep -q "nisaba.mertkirgil.com.tr" /tmp/Caddyfile.temel || { echo "RED: nisaba bloğu bulunamadı, dokunulmadı" >&2; exit 3; }
{ cat /tmp/Caddyfile.temel; printf "\n"; cat /tmp/kapikolu-blok; } > /tmp/Caddyfile.yeni
docker cp /tmp/Caddyfile.yeni nisaba-caddy:/tmp/Caddyfile.yeni
docker exec nisaba-caddy caddy validate --config /tmp/Caddyfile.yeni --adapter caddyfile 2>&1 | grep -E "Valid configuration|Error" || true
docker exec nisaba-caddy caddy validate --config /tmp/Caddyfile.yeni --adapter caddyfile >/dev/null 2>&1
cp "$C" "$C.yedek-$(date +%Y%m%d-%H%M%S)"
cat /tmp/Caddyfile.yeni > "$C"
docker exec nisaba-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | grep -iE "error" || true
rm -f /tmp/kapikolu-blok /tmp/Caddyfile.yeni /tmp/Caddyfile.temel
echo "Caddy güncellendi. KapıKolu blokları:"; grep -nE "^[^#[:space:]].*\{" "$C"'

echo "→ Kontrol"
sleep 5
for A in temisapp.com.tr www.temisapp.com.tr ${EK_ALAN//,/ }; do
  curl -s -o /dev/null -w "https://$A/login → %{http_code} %{redirect_url}\n" --max-time 20 "https://$A/login" || echo "https://$A → ulaşılamadı"
done
curl -s -o /dev/null -w 'https://nisaba.mertkirgil.com.tr → %{http_code} (nisaba bozulmadı mı)\n' --max-time 20 https://nisaba.mertkirgil.com.tr || true
