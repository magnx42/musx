# musix : commandes du projet. `make help` pour la liste.
SHELL := /bin/bash
.DEFAULT_GOAL := help
COMPOSE := docker compose
BACKEND := cd backend &&
FRONTEND := cd frontend &&
DEV_ENV := set -a && . ../.env.dev && set +a && export MUSIX_DATA_DIR=$$PWD/../.dev-data \
	MUSIX_YTDLP_BIN=$$PWD/../.dev-data/tools/ytdlp/current/bin/yt-dlp

.PHONY: help install dev dev-api dev-web dev-lan migrate-dev create-user-dev invite-dev bench lint typecheck format test test-back test-front e2e \
        check build up down logs ps deploy create-user invite backup restore

help: ## Affiche cette aide
	@grep -hE '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*## "}{printf "  \033[35m%-14s\033[0m %s\n",$$1,$$2}'

install: ## Installe les dépendances (uv + pnpm + navigateurs Playwright)
	$(BACKEND) uv sync
	$(FRONTEND) pnpm install && pnpm exec playwright install chromium webkit

## --- Dev local (sans Docker) -------------------------------------------------
dev: ## Lance API (:8000) + front (:3000) en dev
	@test -f .env.dev || cp .env.dev.example .env.dev
	@trap 'kill 0' EXIT; $(MAKE) -s dev-api & $(MAKE) -s dev-web & wait

dev-api: migrate-dev
	$(BACKEND) $(DEV_ENV) && uv run uvicorn --factory musix.main:app_factory --host 127.0.0.1 --port 8000 --reload --reload-dir src --proxy-headers --timeout-graceful-shutdown 5

dev-web:
	$(FRONTEND) pnpm exec vite

dev-lan: ## Front accessible depuis le téléphone (même Wi-Fi) ; l'API reste locale
	@echo "Sur le téléphone : http://$$(ipconfig getifaddr en0 2>/dev/null || hostname -I | cut -d' ' -f1):3000"
	$(FRONTEND) pnpm exec vite --host 0.0.0.0

migrate-dev:
	@mkdir -p .dev-data
	$(BACKEND) $(DEV_ENV) && uv run alembic upgrade head

create-user-dev: ## Crée un compte sur la base de dev : make create-user-dev U=pseudo [E=email]
	$(BACKEND) $(DEV_ENV) && uv run musix create-user $(U) $(if $(E),--email $(E))

invite-dev: ## Invitation sur la base de dev : make invite-dev E=email
	$(BACKEND) $(DEV_ENV) && uv run musix invite $(E)

## --- Qualité -----------------------------------------------------------------
lint: ## ruff + eslint + prettier --check
	$(BACKEND) uv run ruff check . && uv run ruff format --check .
	$(FRONTEND) pnpm exec eslint . --max-warnings 0 && pnpm exec prettier --check .

typecheck: ## mypy strict + tsc strict
	$(BACKEND) uv run mypy
	$(FRONTEND) pnpm exec tsc -b --noEmit

format: ## Formate tout le code
	$(BACKEND) uv run ruff check --fix . && uv run ruff format .
	$(FRONTEND) pnpm exec eslint . --fix && pnpm exec prettier --write .

test-back:
	$(BACKEND) uv run pytest

test-front:
	$(FRONTEND) pnpm exec vitest run

e2e: ## Tests e2e Playwright (desktop Chromium + iPhone WebKit)
	$(FRONTEND) pnpm exec playwright test

test: test-back test-front e2e ## Tous les tests

check: lint typecheck test ## CI locale complète

## --- Banc d'essai automix (dev lancé : make dev) ---------------------------------
bench: ## Jeu de test via l'app, rendu de 19 transitions, métriques, REPORT.md
	cd bench && uv run --project ../backend python download.py
	caffeinate -i node bench/render.mjs --out test-renders 2>/dev/null || node bench/render.mjs --out test-renders
	uv run --project backend python bench/metrics.py test-renders
	uv run --project backend python bench/report.py test-renders

## --- Docker / prod -------------------------------------------------------------
build: ## Construit les images
	$(COMPOSE) build

up: ## Démarre la stack (http://localhost:8088 par défaut)
	@test -f .env || (echo "Crée .env depuis .env.example" && exit 1)
	$(COMPOSE) up -d --build

down: ## Arrête la stack
	$(COMPOSE) down

logs: ## Suit les logs
	$(COMPOSE) logs -f --tail=100

ps:
	$(COMPOSE) ps

deploy: ## Installe/MAJ sur la machine courante (Debian + Docker)
	./scripts/deploy.sh

create-user: ## Crée un compte en prod : make create-user U=pseudo [E=email]
	$(COMPOSE) exec api musix create-user $(U) $(if $(E),--email $(E))

invite: ## Invite par email (lien affiché sans SMTP) : make invite E=email
	$(COMPOSE) exec api musix invite $(E)

backup: ## Sauvegarde base + analyses (phase 6)
	./scripts/backup.sh

restore: ## Restaure une sauvegarde : make restore F=fichier (phase 6)
	./scripts/restore.sh $(F)
