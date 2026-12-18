#!/usr/bin/env bash
# Démarre une API jetable pour les tests e2e : base temporaire, migrations, compte de test.
set -euo pipefail
cd "$(dirname "$0")/../backend"
DATA_DIR="$(mktemp -d -t musix-e2e.XXXXXX)"
trap 'rm -rf "$DATA_DIR"' EXIT
# Fixture audio (12 s AAC) : le downloader factice la copie, aucun appel à YouTube.
ffmpeg -nostdin -loglevel error -y -f lavfi -i "sine=frequency=330:duration=12" \
  -c:a aac -b:a 128k "$DATA_DIR/fixture.m4a"
export MUSIX_ENV=test MUSIX_DATA_DIR="$DATA_DIR" MUSIX_REDIS_URL=memory:// MUSIX_COOKIE_SECURE=false
export MUSIX_DOWNLOADER=fake MUSIX_FAKE_AUDIO_FIXTURE="$DATA_DIR/fixture.m4a"
export MUSIX_MUSICBRAINZ_ENABLED=false MUSIX_YOUTUBE_MIN_INTERVAL_S=0 MUSIX_ANALYSIS_ENABLED=false
export MUSIX_PUBLIC_ORIGIN="http://localhost:${E2E_WEB_PORT:-3100}"
export MUSIX_EXTRA_ALLOWED_ORIGINS="[\"http://127.0.0.1:${E2E_WEB_PORT:-3100}\",\"http://localhost:3101\"]"
uv run --quiet alembic upgrade head
uv run --quiet musix create-user e2e --password "e2e-password-solide"
# Comptes secondaires : invité de playlist, changement de pseudo, écoute à deux (un jeu par navigateur).
for name in e2e-ami profil-chromium profil-webkit ensemble-chromium ensemble-webkit ami-chromium ami-webkit cast-chromium cast-webkit social-chromium social-webkit ami-social-chromium ami-social-webkit ecoute-chromium ecoute-webkit pote-ecoute-chromium pote-ecoute-webkit retro-chromium retro-webkit; do
  uv run --quiet musix create-user "$name" --password "e2e-password-solide"
done
# Invitations (une par navigateur) : le lien est écrit là où les tests le lisent.
if [ -n "${E2E_INVITES_DIR:-}" ]; then
  mkdir -p "$E2E_INVITES_DIR"
  for browser in chromium webkit; do
    uv run --quiet musix invite "invite-$browser@example.com" --no-email > "$E2E_INVITES_DIR/$browser.txt"
  done
fi
exec uv run --quiet uvicorn --factory musix.main:app_factory --host 127.0.0.1 --port "${E2E_API_PORT:-8765}"
