#!/usr/bin/env bash
# Sauvegarde musX (D-045) : base SQLite (copie à chaud cohérente : comptes, bibliothèque,
# playlists, analyses, catalogue), secrets générés (clé VAPID des notifications), et la liste
# des identifiants YouTube (de quoi tout retélécharger). La musique elle-même n'est incluse
# qu'avec --with-media (volumineux, et retéléchargeable).
#
#   ./scripts/backup.sh                 # → backups/musx-AAAAMMJJ-HHMM.tar.gz
#   ./scripts/backup.sh --with-media    # + audio et pochettes
# Rotation : les 14 sauvegardes les plus récentes sont gardées (MUSX_BACKUP_KEEP).
set -euo pipefail
cd "$(dirname "$0")/.."

with_media=false
[[ "${1:-}" == "--with-media" ]] && with_media=true
keep="${MUSX_BACKUP_KEEP:-14}"
data="$(grep -E '^MUSIX_DATA_PATH=' .env 2>/dev/null | cut -d= -f2- || true)"
data="${data:-./data}"
out_dir="${MUSX_BACKUP_DIR:-./backups}"
stamp="$(date +%Y%m%d-%H%M)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$out_dir" "$work/musx/secrets"

echo "→ copie cohérente de la base (sans arrêter l'app)"
# API SQLite « backup » : sûr pendant que l'app écrit (WAL), contrairement à un simple cp.
docker compose exec -T api python - <<'PY'
import sqlite3
src = sqlite3.connect("/data/db/musix.db")
dst = sqlite3.connect("/data/db/backup-tmp.db")
with dst:
    src.backup(dst)
dst.close()
src.close()
PY
mv "$data/db/backup-tmp.db" "$work/musx/musix.db"
sqlite3_check="$(docker compose exec -T api python -c "import sqlite3;print(sqlite3.connect('file:/data/db/musix.db?mode=ro',uri=True).execute('pragma quick_check').fetchone()[0])")"
echo "  intégrité de la base : ${sqlite3_check}"

echo "→ secrets générés et liste des morceaux"
[[ -f "$data/secrets/vapid.pem" ]] && cp "$data/secrets/vapid.pem" "$work/musx/secrets/"
docker compose exec -T api python - > "$work/musx/youtube-ids.tsv" <<'PY'
import sqlite3
db = sqlite3.connect("file:/data/db/musix.db?mode=ro", uri=True)
print("youtube_id\tartiste\ttitre")
for yt, artist, title in db.execute(
    "select youtube_id, artist, title from tracks where youtube_id is not null order by artist, title"
):
    print(f"{yt}\t{artist}\t{title}")
PY

if $with_media; then
  echo "→ musique et pochettes (peut être long)"
  tar -C "$data" -cf "$work/musx/media.tar" media
fi

archive="$out_dir/musx-$stamp.tar.gz"
tar -C "$work" -czf "$archive" musx
chmod 600 "$archive"   # contient la base (empreintes des mots de passe) et la clé VAPID
echo "✓ $archive ($(du -h "$archive" | cut -f1), $(($(wc -l < "$work/musx/youtube-ids.tsv") - 1)) morceaux)"

# Rotation
ls -1t "$out_dir"/musx-*.tar.gz 2>/dev/null | tail -n +"$((keep + 1))" | xargs -r rm -f
