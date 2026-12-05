#!/usr/bin/env bash
# Installe ou met à jour musX sur la machine courante (Debian 13 + Docker), D-045.
#   make deploy      (première fois : crée .env depuis .env.example et s'arrête pour l'éditer)
# Étapes : vérifications → images → démarrage → attente de santé → résumé.
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '\033[1;35m→\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m✗\033[0m %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "Docker absent : voir docs/DEPLOY.md (installation)"
docker compose version >/dev/null 2>&1 || die "plugin « docker compose » absent"
driver="$(docker info --format '{{.Driver}}' 2>/dev/null || true)"
[[ "$driver" == "overlay2" ]] || say "attention : pilote de stockage « $driver » (overlay2 recommandé, voir DEPLOY.md)"
[[ "$(uname -m)" == "x86_64" ]] || say "attention : $(uname -m) — l'image d'analyse est x86_64 (essentia), elle tournera en émulation"

if [[ ! -f .env ]]; then
  cp .env.example .env
  chmod 600 .env
  die ".env créé depuis .env.example : renseigne MUSIX_PUBLIC_ORIGIN (et le reste), puis relance make deploy"
fi
grep -qE '^MUSIX_PUBLIC_ORIGIN=.*musix\.example\.com' .env && die "MUSIX_PUBLIC_ORIGIN vaut encore l'exemple dans .env"

data="$(grep -E '^MUSIX_DATA_PATH=' .env | cut -d= -f2- || true)"
data="${data:-./data}"
mkdir -p "$data"/{db,media,secrets,logs,tmp}
# Les conteneurs tournent en utilisateur non root (uid 10001, voir backend/Dockerfile).
chown -R 10001:10001 "$data" 2>/dev/null || say "chown impossible (lance en root pour ajuster les droits de $data)"

profiles=()
token="$(grep -E '^MUSIX_CLOUDFLARED_TOKEN_FILE=' .env | cut -d= -f2- || true)"
token="${token:-./secrets/cloudflared_token}"
if [[ -f "$token" ]]; then
  [[ "$(stat -c %a "$token" 2>/dev/null || stat -f %Lp "$token")" == "600" ]] || chmod 600 "$token"
  profiles=(--profile tunnel)
  say "tunnel Cloudflare : activé ($token)"
else
  say "tunnel Cloudflare : désactivé (pas de $token)"
fi

if [[ -f "$data/db/musix.db" ]]; then
  say "sauvegarde avant mise à jour"
  ./scripts/backup.sh || say "sauvegarde impossible (première installation ?)"
fi

say "construction des images"
docker compose "${profiles[@]}" build
say "démarrage (migrations appliquées au démarrage de l'API)"
docker compose "${profiles[@]}" up -d

say "attente de l'API"
for _ in $(seq 1 60); do
  status="$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q api)" 2>/dev/null || echo starting)"
  [[ "$status" == "healthy" ]] && break
  sleep 2
done
[[ "${status:-}" == "healthy" ]] || { docker compose logs --tail 50 api; die "l'API n'est pas en bonne santé"; }

port="$(grep -E '^MUSIX_HTTP_PORT=' .env | cut -d= -f2- || true)"
curl -fsS "http://127.0.0.1:${port:-8088}/api/health" >/dev/null || die "Caddy ne répond pas sur :${port:-8088}"
docker compose ps
printf '\033[1;32m✓\033[0m musX en ligne. Compte : make create-user U=pseudo · journaux : make logs\n'
