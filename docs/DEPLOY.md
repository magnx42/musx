# Deploying musX

This guide installs musX on a Linux server with Docker and exposes it on the Internet through **Cloudflare Tunnel + Access**. No port is opened on your router. The examples use a Debian 13 LXC container on Proxmox, but any x86_64 Linux machine with Docker works: skip step 1.

Allow 30 to 45 minutes the first time.

> **In short:** prepare a host → install Docker → clone → `.env` → tunnel + Access → `make deploy` → create accounts → schedule backups.

---

## Requirements

| | Minimum | Comfortable |
|---|---|---|
| CPU | 4 cores, **x86_64** (essentia has no ARM build; on ARM the image runs under emulation, slowly) | 6+ cores |
| Memory | 6 GB + 2 GB swap (the beat tracking model takes ~1.5 GB while analysing) | 8 GB |
| Disk | 20 GB for the system and images, plus ~5 MB per song (2,000 songs ≈ 10 GB) | a separate data volume |
| Network | outbound HTTPS only | |

You also need a domain managed by Cloudflare (free plan) for the tunnel. An SMTP account is optional, for invitation emails.

## 1. The host: Proxmox LXC (optional)

In the Proxmox UI → **Create CT**:

| Setting | Value |
|---|---|
| Template | `debian-13-standard` (download it from *local → CT Templates* if missing) |
| Unprivileged | **yes** |
| Cores / memory | see the table above |
| Network | DHCP or static, either is fine: nothing is exposed |

**Before starting it**, enable what Docker needs inside an unprivileged container:

```sh
# On the Proxmox host (replace 120 with the container ID)
pct set 120 --features nesting=1,keyctl=1
```

Recommended: keep the data on a separate mount, for backups and reinstalls.

```sh
# On the host: mount a host folder into the container at /srv/musx-data
mkdir -p /tank/musx-data
pct set 120 -mp0 /tank/musx-data,mp=/srv/musx-data
# Unprivileged LXC: uid 10001 inside the container (the app user) is 110001 on the host
chown -R 110001:110001 /tank/musx-data
```

Start the container and open its console.

## 2. Docker

```sh
apt update && apt install -y ca-certificates curl git make sqlite3
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
  https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  > /etc/apt/sources.list.d/docker.list
apt update && apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
docker info --format '{{.Driver}}'   # should print overlay2
```

If the driver is not `overlay2` inside an LXC, check `nesting=1` (step 1) and restart the container.

## 3. Code and configuration

```sh
git clone https://github.com/magnx42/musx.git /opt/musx && cd /opt/musx
cp .env.example .env && chmod 600 .env
```

Edit `.env`:

```ini
MUSIX_LANGUAGE=en                                   # interface, messages and emails: en or fr
MUSIX_PUBLIC_ORIGIN=https://music.your-domain.com   # exact public URL, no trailing slash
MUSIX_COOKIE_SECURE=true
MUSIX_DATA_PATH=/srv/musx-data                      # or ./data
MUSIX_HTTP_BIND=127.0.0.1                            # keep local: the tunnel connects from inside
MUSIX_HTTP_PORT=8088
MUSIX_CLOUDFLARED_TOKEN_FILE=./secrets/cloudflared_token
```

All settings are environment variables prefixed with `MUSIX_`. The full list, with defaults, is in [`backend/src/musix/config.py`](../backend/src/musix/config.py). Useful ones:

| Variable | Default | Purpose |
|---|---|---|
| `MUSIX_LOG_LEVEL` | `INFO` | `DEBUG` for more detail |
| `MUSIX_LOG_FORMAT` | `json` in prod | Logs go to `<data>/logs/musix.log` (5 × 10 MB) |
| `MUSIX_SESSION_DAYS` | `30` | Sliding session lifetime |
| `MUSIX_INVITATION_HOURS` | `48` | Lifetime of invitation links |
| `MUSIX_SMTP_*` | unset | Invitation emails, see §6 |

## 4. Cloudflare Tunnel + Access

In **Cloudflare Zero Trust**:

1. **Networks → Tunnels → Create a tunnel** (type *Cloudflared*). Copy the **token** it shows and store it next to the app; the `cloudflared` service of the compose file reads it:
   ```sh
   mkdir -p secrets && printf '%s' 'THE_TOKEN' > secrets/cloudflared_token && chmod 600 secrets/cloudflared_token
   ```
2. In the tunnel → **Public hostname**:
   - point `music.your-domain.com` to service `HTTP` → `caddy:80`;
   - under *Additional application settings → Access*, enable **Protect with Access**, so Cloudflare checks the Access token before forwarding anything.
3. **Access → Applications → Add → Self-hosted**:
   - domain: `music.your-domain.com`;
   - **Session duration: 1 month**, otherwise the app has to re-authenticate often (it shows "Cloudflare session expired, sign in again");
   - an **Allow** policy → *Emails*: your address and your friends' addresses.
4. Keep features that rewrite responses **disabled** (Rocket Loader, Email Obfuscation): they would break the app's Content Security Policy.

Cloudflare Access is the first barrier, and musX's own login is the second. Caddy reads the client IP only from `CF-Connecting-IP`, which Cloudflare sets itself, so per-IP rate limits cannot be bypassed with forged headers.

**iPhone.** Open the URL in Safari, pass the Access screen, sign in to musX, then **Share → Add to Home Screen**. If the installed app loops on the Access screen (Safari kept the cookie, the app did not), use the **Cloudflare WARP** client on the phone with an "enrolled device" Access policy: no login screen at all.

**Without Cloudflare.** Any HTTPS reverse proxy in front of `127.0.0.1:8088` works, for example Tailscale Serve or your own Caddy or nginx with a certificate. Then:
- remove the `client_ip_headers CF-Connecting-IP` line in `caddy/Caddyfile`, or replace it with your proxy's header;
- keep `MUSIX_COOKIE_SECURE=true`: cookies require HTTPS.

## 5. Start

```sh
make deploy
```

The script checks the environment, takes a backup if a database exists, builds the images, starts everything and waits for the health checks. The first build takes 10–20 minutes (PyTorch). Later updates reuse the cache. Database migrations run automatically when the API starts.

Check: `https://music.your-domain.com` → Access screen → musX login screen.

## 6. Accounts

There is no public sign-up. Create accounts from the server:

```sh
make create-user U=alice E=alice@example.com   # password asked interactively, 12+ characters
make invite E=bob@example.com                  # single-use sign-up link, valid 48 h
```

`make invite` emails a link where the person chooses a username and password, and is signed in right away. The email uses the app's colours and logo.

To send emails, configure an SMTP server in `.env`, then run `make deploy` again:

```ini
MUSIX_SMTP_HOST=smtp.example.com
MUSIX_SMTP_PORT=587
MUSIX_SMTP_SECURITY=starttls         # starttls (587) | ssl (465) | none (trusted local relay only)
MUSIX_SMTP_USERNAME=musix@example.com
MUSIX_SMTP_PASSWORD=app-password
MUSIX_SMTP_FROM=musX <musix@example.com>
```

Without SMTP settings, `make invite` prints the link for you to send yourself. The invited person also needs to be allowed by your Cloudflare Access policy (step 4).

Other commands, run with `docker compose exec api musix <command>`:

| Command | Purpose |
|---|---|
| `list-users` | Accounts, with email and state |
| `list-invitations` | Pending, used and expired invitations |
| `revoke-invitation <id>` | Disables a link that has not been used |
| `set-password <name>` | Resets a password and signs the account out on every device |
| `purge-sessions` | Deletes expired sessions |
| `analyze [--all]` | Re-analyses tracks after an algorithm update |

Users change their own password in **Settings → Password**. Changing it signs out every other device, including paired TVs.

## 7. Notifications and TV

**Push notifications** (friend requests, invitations to listen together) require HTTPS. On iPhone, the app must be **installed on the home screen** (iOS 16.4+). Then: Settings → Notifications → Enable. The signing key is created on first use in `<data>/secrets/vapid.pem`. Keep it in your backups: if you lose it, every device has to enable notifications again.

**TV.**
1. In the TV's browser, open `https://music.your-domain.com/tv` and pass the Access screen once.
2. A 6-digit code appears.
3. On the phone: player → Cast → Add a TV, then type the code.

Only ever type the code shown on *your* TV: pairing gives that screen access to your account.

## 8. Updates

```sh
cd /opt/musx && git pull && make deploy   # automatic backup first, migrations on start
```

yt-dlp updates itself every night (05:03) inside the worker. If the new version fails its smoke test, the worker rolls back automatically.

## 9. Backups and restore

```sh
make backup                           # backups/musx-YYYYMMDD-HHMM.tar.gz (14 kept)
./scripts/backup.sh --with-media      # also the music files (large)
make restore F=backups/musx-….tar.gz  # puts the database back (the current one is kept aside)
```

A backup contains:
- the database: accounts, library, playlists, analyses, artist catalogue;
- the notification key;
- `youtube-ids.tsv`, enough to download everything again through *Import a list*.

Archives are `chmod 600` because they contain password hashes.

Schedule it every night (`crontab -e` on the server):

```cron
30 3 * * * cd /opt/musx && ./scripts/backup.sh >> /var/log/musx-backup.log 2>&1
```

Then copy `backups/` somewhere else: another disk, a NAS, or Proxmox Backup Server for the whole container.

**Test a restore once.** It is the only way to know it works: run `make restore F=<latest archive>`, then check that you can sign in and that your playlists are there.

## 10. Troubleshooting

```sh
make logs                                                   # everything, live
docker compose logs api | grep '"level": "ERROR"'           # server errors
jq -c 'select(.request_id=="a1b2c3d4e5f6")' <data>/logs/musix.log   # one request
jq -c 'select(.logger=="musix.client")' <data>/logs/musix.log       # errors reported by phones
```

Every response carries an `X-Request-ID` header, the same ID as in the log. Playback and JavaScript errors on phones are reported to the server log under `musix.client`.

| Symptom | Fix |
|---|---|
| The iPhone app loops on the Cloudflare screen | WARP client with an enrolled-device policy (§4) |
| Downloads fail with "Sign in to confirm you're not a bot" | YouTube is blocking the server's IP: export your YouTube cookies to `<data>/secrets/youtube-cookies.txt` |
| Analysis is slow | `docker stats`: the worker uses half of the cores for analysis |
| No notifications | App installed on the home screen? HTTPS? Settings → Notifications |
| Invitation emails do not arrive | `make invite` prints the SMTP error; check `MUSIX_SMTP_*`, the spam folder, and that `MUSIX_SMTP_FROM` is allowed by your provider |

## Security checklist

Before giving access to anyone:

- [ ] Only strong passwords (12+ characters). Reset any weak test account with `set-password`.
- [ ] `MUSIX_HTTP_BIND=127.0.0.1`, so that only the tunnel reaches Caddy.
- [ ] Cloudflare Access application with an email allow-list, and **Protect with Access** on the tunnel hostname.
- [ ] `.env`, `secrets/` and `backups/` are `chmod 600` / `700` and never committed.
- [ ] Nightly backups copied off the machine, and a tested restore.

See [`SECURITY-AUDIT.md`](SECURITY-AUDIT.md) for what was tested and what is known to remain.
