#!/usr/bin/env bash
# temisapp.com.tr site bloğunu nisaba'nın Caddy'sine ekler. LAPTOPTA çalışır.
#   [EK_ALAN=temis.mertkirgil.com.tr] SSH_AUTH_SOCK=/tmp/kapikolu-agent.sock deploy/caddy-ekle.sh
# EK_ALAN: temisapp.com.tr'ye ek olarak aynı uygulamayı sunan başka bir alan adı (A kaydı aynı IP'yi göstermeli).
# Güvenlik: yeni yapılandırma ÖNCE geçici dosyada doğrulanır; geçmezse asıl Caddyfile'a dokunulmaz.
# Blok zaten varsa tekrar eklemez. Asıl dosya tek dosya bind-mount olduğu için yerinde (>>) eklenir.
set -euo pipefail
SUNUCU=${SUNUCU:-root@89.252.132.122}
ANAHTAR=${SSH_ANAHTAR:-$HOME/.ssh/nisaba-sunucu}
SSH=(ssh -o IdentitiesOnly=yes -i "$ANAHTAR" "$SUNUCU")
KOK=$(cd "$(dirname "$0")/.." && pwd)

echo "→ Doğrulanıp ekleniyor"
ALANLAR="temisapp.com.tr, www.temisapp.com.tr${EK_ALAN:+, $EK_ALAN}"
sed -e "s|^temisapp.com.tr, www.temisapp.com.tr {|$ALANLAR {|" "$KOK/deploy/Caddyfile.temisapp" | "${SSH[@]}" 'set -e
C=/opt/nisaba/Caddyfile
if grep -q "^temisapp.com.tr" "$C"; then echo "Blok zaten var, eklenmedi."; exit 0; fi
cat > /tmp/kapikolu-blok
{ cat "$C"; printf "\n"; cat /tmp/kapikolu-blok; } > /tmp/Caddyfile.yeni
docker cp /tmp/Caddyfile.yeni nisaba-caddy:/tmp/Caddyfile.yeni
docker exec nisaba-caddy caddy validate --config /tmp/Caddyfile.yeni --adapter caddyfile
cp "$C" "$C.yedek-$(date +%Y%m%d-%H%M%S)"
{ printf "\n"; cat /tmp/kapikolu-blok; } >> "$C"
docker exec nisaba-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
rm -f /tmp/kapikolu-blok /tmp/Caddyfile.yeni
echo "Caddy yeniden yüklendi."'

echo "→ Sertifika ve erişim kontrolü (DNS yayılmadıysa sertifika birkaç dakika sürebilir)"
sleep 10
for A in temisapp.com.tr ${EK_ALAN:-}; do
  curl -s -o /dev/null -w "https://$A/login → %{http_code} (200 beklenir)\n" --max-time 20 "https://$A/login" || echo "https://$A → ulaşılamadı (DNS yayılmamış olabilir)"
  curl -s -o /dev/null -w "https://$A/demo  → %{http_code} (307: girişe yönlendirme)\n" --max-time 20 "https://$A/demo" || true
done
curl -s -o /dev/null -w 'https://nisaba.mertkirgil.com.tr        → %{http_code} (nisaba bozulmadı mı)\n' --max-time 20 https://nisaba.mertkirgil.com.tr || true
