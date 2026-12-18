<p align="center">
  <img src="frontend/public/icons/icon-512.png" width="112" height="112" alt="musX logo">
</p>

<h1 align="center">musX</h1>

<p align="center">
  A self-hosted music player that mixes your songs like a DJ.<br>
  Beatmatching, bass swaps and echo outs, planned on the server and played in the browser.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-c724b1" alt="License: AGPL-3.0"></a>
  <img src="https://img.shields.io/badge/python-3.13-5b2a86" alt="Python 3.13">
  <img src="https://img.shields.io/badge/react-19-5b2a86" alt="React 19">
  <img src="https://img.shields.io/badge/PWA-iPhone%20first-5b2a86" alt="PWA, iPhone first">
</p>

---

musX is a private music server for you and a few friends. You search YouTube Music and add songs to a shared library. musX analyses each song (tempo, beat grid, key, loudness, energy), and when one song ends the next one comes in like in a DJ set: tempos matched, phrases aligned, bass swapped, filters swept. It runs as an installable web app (PWA) designed for the iPhone first, and also works on desktop browsers and TVs.

> **Languages.** The interface, error messages and emails are available in English and French: set `MUSIX_LANGUAGE=en` or `fr` in `.env`. Code comments and the design notes (`DECISIONS.md`, `AUTOMIX.md`, `DESIGN.md`, `SECURITY-AUDIT.md`) are in French; this README and the guides in [`docs/`](docs) are in English.

## Highlights

- **DJ-style automix.** The server analyses every track once and plans each transition as a deterministic, versioned JSON plan. It picks one of four transitions:
  - *Beatmatch with bass swap*: tempo-matched, downbeats aligned on a phrase.
  - *Filter fade*.
  - *Echo out*, on the beat.
  - *Equal-power crossfade*.

  The browser executes the plan sample-accurately with Web Audio. A test bench renders real transitions and measures beat alignment, loudness and true peak.
- **Loudness without re-encoding.** Files are kept bit-exact as downloaded (AAC, usually 128–256 kb/s). Silence trimming and normalisation to −14 LUFS are applied at playback.
- **YouTube Music search and import.** Search and download songs, or import a Spotify, Deezer, Apple Music or YouTube playlist (a public link is enough, no API key) or a plain text list. Covers, tags, artist pages and albums come with them.
- **Radio that never stops.** Similar songs from YouTube Music, downloaded and analysed ahead of time, so even the radio is mixed. When a playlist ends, the music continues in the same style.
- **Made for the phone.**
  - Installable PWA with lock-screen controls (Media Session).
  - Offline playlists: the original files and mix plans are cached on the device.
  - Synced lyrics and a real karaoke mode: vocals removed with Hybrid Demucs.
- **Social, privately.** Accounts for you and your friends: friend requests, collaborative playlists, profiles with visibility settings, push notifications. *Listen together* keeps several devices on the same beat.
- **Cast to a TV.** Open `/tv` on a TV browser, pair it with a 6-digit code, and control it from your phone. Automix, lyrics and karaoke all play on the TV.
- **Private by design.**
  - No public sign-up: accounts are created from the command line or by single-use email invitation.
  - argon2id passwords, CSRF protection and a strict CSP.
  - `noindex` everywhere.
  - Built to sit behind Cloudflare Tunnel + Access. A security audit is documented in [`docs/SECURITY-AUDIT.md`](docs/SECURITY-AUDIT.md).

See **[docs/FEATURES.md](docs/FEATURES.md)** for a full tour.

## Quick start (Docker)

You need a Linux x86_64 machine with Docker; the analysis library, essentia, has no ARM build. The full step-by-step guide is in **[docs/DEPLOY.md](docs/DEPLOY.md)**. It covers Proxmox LXC, Cloudflare Tunnel + Access, backups and updates.

```bash
git clone https://github.com/magnx42/musx.git && cd musx
cp .env.example .env && chmod 600 .env   # set MUSIX_PUBLIC_ORIGIN (and MUSIX_LANGUAGE)
make deploy                              # build, migrate, start, wait for health checks
make create-user U=alice E=alice@example.com   # asks for a password (12+ characters)
make invite E=friend@example.com         # emails a sign-up link, or prints it without SMTP
```

The app listens on `127.0.0.1:8088`. Put it behind a tunnel or reverse proxy with HTTPS; see the deployment guide.

## Development

Requirements: [uv](https://docs.astral.sh/uv/), Node 24+, [pnpm](https://pnpm.io/), ffmpeg.

```bash
make install                      # Python + Node dependencies, Playwright browsers
cp .env.dev.example .env.dev
make migrate-dev
make create-user-dev U=alice      # password asked interactively
make dev                          # API on :8000, web app on http://localhost:3000
```

Development runs without Docker: Redis is replaced by an in-memory limiter, and the worker jobs run in-process. `make dev-lan` exposes the web app on your Wi-Fi to test on a phone.

```bash
make check    # ruff, mypy --strict, eslint, prettier, tsc, pytest, vitest, Playwright (desktop + iPhone)
make bench    # automix test bench: renders real transitions and writes test-renders/REPORT.md
```

## Architecture

```
Cloudflare Tunnel + Access
          │
        Caddy ─── serves the web app (SPA + service worker), security headers
          │       /api/*   → API
          │       /media/* → audio and covers, after forward_auth on the session
          │
   FastAPI (API, SSE) ── SQLite (WAL) ── Redis (job queue, pub/sub, rate limits)
          │
   arq worker ── yt-dlp downloads, essentia + beat_this analysis, Demucs karaoke
```

| Part | Stack |
|---|---|
| Backend | Python 3.13, FastAPI, SQLAlchemy 2 (SQLite WAL), Alembic, arq + Redis, essentia, beat_this, torchaudio, yt-dlp, ffmpeg |
| Frontend | React 19, TypeScript (strict), Vite, Tailwind CSS v4, TanStack Query, Zustand, Workbox |
| Audio | Web Audio graph per deck: normalisation gain, 3-band EQ, filter, deck gain, master limiter |
| Serving | Caddy (static files, HTTP Range for audio, `forward_auth`), Docker Compose, optional `cloudflared` |
| Quality | ruff, mypy `--strict`, ESLint `strictTypeChecked`, pytest, Vitest, Playwright (desktop Chromium + iPhone WebKit) |

The automix has a single brain: all musical decisions are taken by the Python planner (`backend/src/musix/automix/`), and the client only executes plans (`frontend/src/audio/`). Details in [`docs/AUTOMIX.md`](docs/AUTOMIX.md).

```
backend/    FastAPI app, worker, analysis, automix planner, CLI (musix …)
frontend/   React PWA, audio engine, e2e tests
caddy/      Caddyfile
bench/      automix test bench (renders transitions with the real engine, measures them)
docs/       deployment, features, automix, design, decisions, security audit
scripts/    deploy, backup, restore
```

## Managing accounts

There is no sign-up page. Accounts are created on the server:

| Command | What it does |
|---|---|
| `musix create-user <name> [--email <address>]` | Creates an account; the password is asked interactively |
| `musix invite <address>` | Sends a single-use link (valid 48 h) where the person picks a username and password. Without SMTP settings, prints the link instead |
| `musix list-invitations` / `musix revoke-invitation <id>` | Manage pending invitations |
| `musix set-password <name>` | Resets a password and signs the account out everywhere |
| `musix list-users` | Lists accounts |

In Docker, prefix the commands with `docker compose exec api`, or use `make create-user` / `make invite`. Users can change their own password in **Settings**.

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues privately ([SECURITY.md](SECURITY.md)).

## Disclaimer

musX is a personal project for private, non-commercial use. Downloading content from YouTube may breach YouTube's Terms of Service and copyright law where you live. You are responsible for what you download and who you share it with. musX is not affiliated with YouTube, Google, or any of the services it talks to.

## License

[GNU Affero General Public License v3.0](LICENSE). musX depends on [essentia](https://essentia.upf.edu/) (AGPL-3.0) and [mutagen](https://github.com/quodlibet/mutagen) (GPL-2.0+). If you run a modified version for other people, you must offer them its source code.
