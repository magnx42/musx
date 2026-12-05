# Contributing to musX

Thanks for your interest! musX is a personal project, but issues and pull requests are welcome.

## Getting started

```bash
make install                 # uv + pnpm dependencies, Playwright browsers
cp .env.dev.example .env.dev
make migrate-dev && make create-user-dev U=alice
make dev                     # API :8000, web app http://localhost:3000
```

You need [uv](https://docs.astral.sh/uv/), Node 24+, [pnpm](https://pnpm.io/) and ffmpeg. Development runs without Docker.

## Before you open a pull request

```bash
make check   # ruff, mypy --strict, eslint, prettier, tsc, pytest, vitest, Playwright (desktop + iPhone)
make format  # fixes formatting
```

- **One logical change per commit**, with [conventional commit](https://www.conventionalcommits.org/) messages (`feat:`, `fix:`, `docs:`…).
- **Tests.** Add or update them:
  - pytest for the backend;
  - Vitest for frontend logic;
  - Playwright for user flows.

  Never call YouTube in tests: the e2e backend uses a fake downloader.
- **Decisions.** Record any non-trivial decision in `docs/DECISIONS.md` (French is fine, English too).
- **Text shown to users** must exist in both languages:
  - `t('Texte', 'Text')` from `@/lib/i18n` in the frontend;
  - `t("Texte", "Text")` from `musix.i18n` in the backend.

## Conventions

| Area | Rule |
|---|---|
| Language | Code in English. Comments in French (existing convention); English is accepted |
| Python | ruff, mypy `--strict`, no `Any` without a reason |
| TypeScript | `strictTypeChecked`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, no `any` |
| Audio | Never re-encode audio files. Trimming and loudness are metadata applied at playback |
| yt-dlp / ffmpeg | Argument lists only, never a shell |
| UI | Touch targets ≥ 44 px, inputs ≥ 16 px (iOS zoom), respect `prefers-reduced-motion`, no `transition-all` |
| Target | iPhone Safari is the primary target. Check audio and PWA changes on WebKit (`iphone-webkit` Playwright project) |

## Automix changes

Changes to analysis or planning should come with numbers from the test bench (`make bench`, with `make dev` running): beat alignment, loudness and true peak, before and after. Ears matter too: say which transitions you listened to.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](LICENSE).
