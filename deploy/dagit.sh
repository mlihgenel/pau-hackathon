#!/usr/bin/env bash
# KapıKolu dağıtımı — LAPTOPTA çalışır: temiz kopyada standalone build → sunucuya rsync → yeniden başlat.
#   SUNUCU=nisaba@89.252.132.122 SSH_ANAHTAR=~/.ssh/nisaba-sunucu deploy/dagit.sh
set -euo pipefail
SUNUCU=${SUNUCU:?SUNUCU=kullanici@ip verin}
ANAHTAR=${SSH_ANAHTAR:-$HOME/.ssh/nisaba-sunucu}
SSH="ssh -i $ANAHTAR"
KOK=$(cd "$(dirname "$0")/.." && pwd)
IS=$(mktemp -d)
trap 'git -C "$KOK" worktree remove --force "$IS/kod" 2>/dev/null || true; rm -rf "$IS"' EXIT

echo "→ Temiz kopya (HEAD: $(git -C "$KOK" rev-parse --short HEAD))"
git -C "$KOK" worktree add -q --detach "$IS/kod" HEAD
cd "$IS/kod"
npm ci --no-audit --no-fund >/dev/null
echo "→ Build (standalone)"
NEXT_OUTPUT=standalone npx next build >/dev/null
PAKET=.next/standalone
cp -r .next/static "$PAKET/.next/static"
[ -d public ] && cp -r public "$PAKET/public"
rm -f "$PAKET/.env" "$PAKET"/.env.*

echo "→ Sunucuya gönderiliyor"
$SSH "$SUNUCU" 'mkdir -p /opt/kapikolu/uygulama /opt/kapikolu/veri'
rsync -az --delete -e "$SSH" "$PAKET/" "$SUNUCU:/opt/kapikolu/uygulama/"
rsync -az -e "$SSH" "$KOK/deploy/compose.yaml" "$SUNUCU:/opt/kapikolu/compose.yaml"

echo "→ Yeniden başlatılıyor"
$SSH "$SUNUCU" 'cd /opt/kapikolu && docker compose up -d --force-recreate && sleep 8 && docker compose ps && docker exec kapikolu-app wget -qO- http://127.0.0.1:3000/api/state | head -c 120; echo'
echo "✓ Bitti"
