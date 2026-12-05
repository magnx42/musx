# musX · conventions du projet

Lecteur musical **privé** auto-hébergé : recherche + téléchargement YouTube, bibliothèque, PWA, moteur **automix** façon DJ.
Spec complète et plan : `docs/` (DECISIONS, AUTOMIX, DESIGN, DEPLOY). App privée, pas un site marketing : aucune règle de site vitrine (brief, direction artistique d'agence) ne s'applique ici.

## Contraintes non négociables
- Usage privé : aucune route d'inscription, `noindex` partout, `robots.txt` en `Disallow: /`.
- Qualité audio : **jamais de réencodage inutile**. Trim et normalisation sont des métadonnées appliquées à la lecture.
- iPhone = cible prioritaire. Toute fonctionnalité audio/PWA est validée d'abord sur Safari iOS (projet Playwright `iphone-webkit`).
- Accès via Cloudflare Tunnel + Access : ne jamais mettre en cache une réponse redirigée ; une redirection API = `GatewayAuthError`.
- yt-dlp : toujours avec une **liste d'arguments**, jamais de shell, jamais de chaîne concaténée.

## Architecture
- `backend/` · FastAPI + SQLAlchemy 2 (sync, SQLite WAL) + Alembic, Python 3.13, uv. Worker arq + Redis.
  - `musix.main:create_app(settings)` : fabrique, testable. `musix.security.SecurityMiddleware` : CSRF double-submit + Origin + en-têtes (ASGI pur, compatible SSE).
  - Auth : argon2id, session opaque (SHA-256 en base), cookies `__Host-` en prod. `musix create-user`.
  - Image Docker unique api/worker, **linux/amd64** (essentia n'a pas de wheel aarch64).
- `frontend/` · React 19 + Vite 8 + TS 6 strict + Tailwind v4 (tokens OKLCH dans `src/styles.css`) + TanStack Query + Zustand + react-router 7.
  - `src/lib/api.ts` : seul point d'accès HTTP (CSRF, `redirect: 'manual'`).
- `caddy/Caddyfile` · sert le front, proxifie `/api`, sert `/media` après `forward_auth` sur `/api/auth/check`.

## Commandes
```
make install      # deps + navigateurs Playwright
make dev          # API :8000 + front :3000 (sans Docker, Redis en mémoire)
make check        # lint + typecheck + tous les tests (CI locale)
make e2e          # Playwright desktop Chromium + iPhone WebKit
make up / down    # stack Docker complète sur :8088
```
Ajouter une migration : `cd backend && uv run alembic revision --autogenerate -m "..."` (relire le fichier généré).

## Conventions
- Code en anglais, commentaires et messages utilisateur en français.
- Python : ruff (règles larges) + mypy `--strict` sur `src` et `tests`. Pas de `Any` sans raison.
- TS : `strictTypeChecked`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`. Pas de `any`.
- Pas de `transition-all`. Animations respectant `prefers-reduced-motion`. Cibles tactiles ≥ 44 px. Champs ≥ 16 px (zoom iOS).
- Commits conventionnels (`feat:`, `fix:`, `chore:`, `test:`, `docs:`…), un commit par étape logique, `make check` vert avant.
- Toute décision non triviale → une entrée dans `docs/DECISIONS.md`.
