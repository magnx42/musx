# Security policy

musX is a self-hosted app meant to stay private. Security reports are very welcome.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private reporting instead:
**[Report a vulnerability](https://github.com/magnx42/musx/security/advisories/new)**.

Include what you found, how to reproduce it, and what an attacker could do with it. You should get an answer within a week. Once a fix is released, you will be credited in the advisory if you wish.

## Supported versions

Only the latest commit on `main` is supported. Update with `git pull && make deploy`.

## Scope

In scope:
- authentication, sessions, invitations and TV pairing;
- access control between accounts;
- injection: SQL, command (yt-dlp / ffmpeg), path traversal, SSRF;
- the Caddy configuration and the Docker setup shipped in this repository.

Out of scope:
- issues that require a compromised Cloudflare account or root on the server;
- denial of service by volume;
- YouTube's terms of service.

## Hardening already in place

See [docs/SECURITY-AUDIT.md](docs/SECURITY-AUDIT.md) (in French) for the last audit and its fixes. The [deployment guide](docs/DEPLOY.md#security-checklist) has a checklist for operators.
