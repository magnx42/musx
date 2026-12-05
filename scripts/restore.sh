#!/usr/bin/env bash
# Restaure une sauvegarde musX (D-045) : base, secrets, et la musique si l'archive la contient.
#   ./scripts/restore.sh backups/musx-AAAAMMJJ-HHMM.tar.gz
# La base actuelle est d'abord mise de côté (musix.db.avant-restauration-<date>).
set -euo pipefail
cd "$(dirname "$0")/.."

archive="${1:?usage : ./scripts/restore.sh <archive.tar.gz>}"
[[ -f "$archive" ]] || { echo "archive introuvable : $archive" >&2; exit 1; }
data="$(grep -E '^MUSIX_DATA_PATH=' .env 2>/dev/null | cut -d= -f2- || true)"
data="${data:-./data}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

tar -C "$work" -xzf "$archive"
[[ -f "$work/musx/musix.db" ]] || { echo "archive invalide (pas de musix.db)" >&2; exit 1; }

echo "→ arrêt de l'API et du worker"
docker compose stop api worker

mkdir -p "$data/db" "$data/secrets"
if [[ -f "$data/db/musix.db" ]]; then
  aside="$data/db/musix.db.avant-restauration-$(date +%Y%m%d-%H%M)"
  mv "$data/db/musix.db" "$aside"
  rm -f "$data/db/musix.db-wal" "$data/db/musix.db-shm"
  echo "  base actuelle mise de côté : $aside"
fi
cp "$work/musx/musix.db" "$data/db/musix.db"
if [[ -f "$work/musx/secrets/vapid.pem" ]]; then
  cp "$work/musx/secrets/vapid.pem" "$data/secrets/vapid.pem"
  chmod 600 "$data/secrets/vapid.pem"
fi
if [[ -f "$work/musx/media.tar" ]]; then
  echo "→ musique et pochettes"
  tar -C "$data" -xf "$work/musx/media.tar"
fi

echo "→ redémarrage (les migrations s'appliquent au démarrage de l'API)"
docker compose up -d api worker
echo "✓ restauré depuis $archive"
echo "  Morceaux absents du disque : ils restent listés ; retélécharge-les depuis la liste"
echo "  youtube-ids.tsv de l'archive (Importer une liste) si la musique n'était pas sauvegardée."
