# musX features

A tour of what musX does and how it works under the hood. For installation see [DEPLOY.md](DEPLOY.md); for the automix internals see [AUTOMIX.md](AUTOMIX.md), in French.

- [Library](#library)
- [Automix](#automix)
- [Playback](#playback)
- [Radio, recommendations and mixes](#radio-recommendations-and-mixes)
- [Lyrics and karaoke](#lyrics-and-karaoke)
- [Offline](#offline)
- [Accounts and social](#accounts-and-social)
- [Listen together](#listen-together)
- [Cast to a TV](#cast-to-a-tv)
- [Languages](#languages)
- [Privacy and security](#privacy-and-security)
- [Known limitations](#known-limitations)

---

## Library

**One shared library, personal state.** Tracks are stored once and shared by every account on the server. Favorites, play counts and playlists belong to each account.

**Search.** Searching queries YouTube Music, with a plain YouTube search as fallback. Results are ranked so that official audio comes first:

- "Topic" channels and official uploads get a bonus;
- live versions, sped up, slowed, 8D, lyric videos and karaoke versions get a penalty, unless you typed those words yourself.

Badges show which version each result is.

**Downloads.**
- A download job fetches the best audio stream, usually AAC: 128 kb/s, or 256 kb/s with YouTube Premium cookies. The file is never re-encoded; only Opus-only sources are converted once to AAC 256k.
- Tags are written into the container. A high-resolution square cover is saved, and metadata can be completed from MusicBrainz.
- Duplicates are detected by YouTube ID, or by artist + title + duration.
- Progress is shown live (server-sent events).
- Downloads are rate-limited and retried with backoff.
- yt-dlp runs as a subprocess with an argument list (never a shell) and updates itself nightly.

**Imports.** Paste a list of "artist – title" lines, or a YouTube / YouTube Music playlist URL.

**Browse.** Tracks, artists, albums and playlists, with full-text search over your library.

- *Artist pages* use YouTube Music data: photo, top tracks, albums and singles, description. They are prepared in the background for the artists you listen to, so they open instantly.
- *Album pages* list every track. You can play any of them even if it is not downloaded yet; it is fetched on demand.

**Playlists.**
- Drag and drop to reorder.
- Covers: a mosaic of the first tracks, or your own image.
- Visibility: *public* (everyone on the server), *friends* or *private*.
- Collaborative: invite friends to add, remove and reorder tracks.

**Editing.** Fix a track's metadata or replace its cover from the app.

**Housekeeping.** A daily job removes tracks nobody has played for a year. Favorites and tracks from recently played playlists are kept.

## Automix

The automix is the heart of musX. One rule drives it: **the server decides, the client executes.**

### 1. Analysis (once per track, in the worker)

| What | How |
|---|---|
| Beats and downbeats | [beat_this](https://github.com/CPJKU/beat_this), snapped to onsets, missing beats filled in, grid smoothed. 4/4 downbeat phase by majority vote |
| Tempo | Global and local BPM, stability, variation, half/double-time aware |
| Key | essentia `KeyExtractor`, shown as Camelot (8A, 9B…) |
| Loudness | EBU R128 integrated loudness and true peak (4× oversampling). Gain towards −14 LUFS, capped so that the true peak stays under −1 dBTP |
| Energy | Per bar, in three bands: lows < 200 Hz (for the bass swap), mids 300 Hz–3 kHz (vocals), highs |
| Structure | Phrases of 8, 16 and 32 bars, sections (intro, verse, drop, break, outro), entry and exit cue points |
| Mixability | Whether the beat grid is reliable enough to beatmatch |

The analysis runs in a separate process on half of the CPU cores. The track you are about to play is analysed first.

### 2. Planning (`GET /api/mix/plan`)

For each pair *A → B*, the Python planner produces a deterministic, versioned JSON plan with:

- **start points**: A leaves at the start of its outro or last phrase; B comes in on its first downbeat, or on a phrase start of its intro;
- **the transition type**:
  - **beatmatch + bass swap** when both beat grids are reliable and tempos are within ±8%, half/double included. Tempo is matched on the local grids, downbeats are aligned on a phrase start, and the lows are swapped on the downbeat;
  - **filter fade** for close tempos without a reliable grid, or for clashing keys;
  - **echo out** on A's last beat when tempos are too far apart;
  - **equal-power crossfade** as the safe fallback.
- **duration**, from the Camelot distance between the keys (compatible keys get longer blends);
- **automation curves** for gains, EQ, filters and playback rate.

The planner also avoids musical mistakes:
- cutting a phrase;
- starting B in the middle of a drop;
- overlapping two vocals (from the mid-band energy).

### 3. Execution (browser)

Each deck is an `<audio>` element feeding a Web Audio graph:

```
normalisation gain → 3-band EQ → filter → deck gain ─┐
                                                      ├→ master → limiter → output
                          (second deck, same chain) ─┘
```

The client schedules every automation on the `AudioContext` clock. It corrects phase drift with tiny playback-rate adjustments, using the real beat grid, and compensates the latency of the browser's time-stretch. On Safari, B's speed is fixed before it starts, because WebKit cuts the sound whenever the playback rate changes during playback.

Skipping, seeking or editing the queue during a transition cancels it cleanly.

### 4. Measuring it

`make bench` downloads a test set through the app and renders real transitions with the real engine in Chromium. It then measures them:

- beat alignment between decks (median and max, in ms);
- short-term loudness dips;
- true peak;
- silences.

The results go to `test-renders/REPORT.md`. The `/debug/transitions` page lets you listen to each rendered transition and rate it.

**Transition modes.** In Settings, choose between *Automix*, *Crossfade* (equal power, 1–12 s) and *Gapless*.

## Playback

- **Gapless** preloading and **equal-power crossfades** even without analysis.
- **Queue**: reorder, remove, play next, add to queue; long-press or right-click any track for its actions.
- **Shuffle and repeat**, and playback that resumes where you left it, on any of your devices.
- **Lock screen and headphones**: Media Session with artwork and controls.
- **Keyboard shortcuts** on desktop: space, arrows, M (mute), N/P (next/previous), S (shuffle), R (repeat), F (full screen).
- **Ambient background**: the current cover, blurred, behind the player.
- **Loudness normalisation** with a master limiter as a safety net.

## Radio, recommendations and mixes

**Radio.** Playing a single track without context starts a radio of similar songs from YouTube Music.

- The next three suggestions are downloaded and analysed ahead of time, so even the radio gets real DJ transitions.
- The radio drifts with the current track, like YouTube Music's own radio.
- If nothing is ready in time, a similar track from your library takes over: there is never silence.
- Suggestions stay out of your library unless you keep them.

**When a playlist ends**, the music continues in the same style. Recommendations are drawn from up to six tracks spread over the playlist; the section is labelled *Up next, in the same style*. You can turn this off in Settings.

**Home recommendations.** They come from what you played in the last 30 days, crossing the radios of your most played tracks; *Because you listen to …* tells you why. They are downloaded ahead of time so they start instantly. **Discover** plays a random recommendation.

**Generated mixes** ("Your mixes"):

| Mix | What it holds |
|---|---|
| Discover Weekly | 30 tracks you have never played |
| Daily mixes | One per top artist |
| Your classics | Your most played tracks |
| Rediscover | Old favorites |
| Energy | 118+ BPM |
| Chill | 75–98 BPM |
| Harmonic set | Your recent plays |

Energy, Chill and the harmonic set are **ordered like a DJ set**: each step minimises the distance on the Camelot wheel, then the tempo gap.

## Lyrics and karaoke

- **Synced lyrics** from [LRCLIB](https://lrclib.net/) scroll with the music; plain lyrics when no synced version exists.
- **Karaoke mode**: musX really removes the vocals. It does not use a centre-channel trick. The server separates the stems with Hybrid Demucs, on demand, and plays the instrumental with the lyrics.
  - It takes about 2 minutes for a 3-minute track on a laptop CPU.
  - The instrumental is a new file next to the original, which is never modified.

## Offline

- **Download a playlist, an album, or your Favorites** to keep them on the device. The original audio files, covers, mix plans and lyrics are cached, so offline playback still gets the full automix.
- This is a per-device choice: each phone keeps its own selection. Kept playlists sync their new tracks on start-up.
- Persistent storage is requested so that iOS does not evict the cache.
- A storage gauge shows the space used.
- The app shell works offline. A banner tells you when the Cloudflare session has expired and you need to sign in again.

## Accounts and social

- **No public sign-up.** Accounts are created with `musix create-user`, or with `musix invite <email>`.
  - An invitation is a single-use link, valid 48 hours, sent by email (SMTP) in the app's style, or printed for you to share.
  - The invited person chooses a username and password, and is signed in right away.
- **Profiles**: photo, editable username, favorite artists of the last six months. Visibility can be public, friends or private.
- **Friends**: requests, accepts, and a list of the other accounts on the server. Only friends can be invited to a playlist or to listen together.
- **Push notifications** (Web Push): friend requests, accepted requests, invitations to listen together. On iPhone, they require the app installed on the home screen (iOS 16.4+).
- **Settings → Password**: change your password. This signs you out on every other device, including paired TVs.

## Listen together

Several accounts hear the same thing at the same moment: play, pause, skip and seek included.

- The session lives on the server, with the position anchored to the server clock. Each device estimates its clock offset and resyncs when it drifts by more than 250 ms, but never in the middle of a transition.
- Everyone can control the music.
- Automatic transitions are not sent over the network: every device runs the same automix plan.

## Cast to a TV

Web apps cannot drive a Chromecast from an iPhone, and a Chromecast could not run the automix anyway. So the TV runs musX itself:

1. Open `https://<your-server>/tv` in the TV's browser (smart-TV browser, Android TV, Fire TV, or a computer on HDMI). A 6-digit code appears.
2. On your phone: player → **Cast** → **Add a TV** → type the code. The TV is signed in to your account.
3. Press OK on the remote to enable sound. The TV plays with the full automix and the app's design, and your phone becomes the remote:
   - play, pause, seek, queue, volume;
   - lyrics, karaoke, cover or queue view on the TV.

Some TV browsers cannot play anything through an `<audio>` element. On those, musX streams the audio as 10-second PCM chunks decoded by the server and plays them with Web Audio. No time-stretch is available there, so transitions between different tempos use echo out instead of beatmatching.

## Languages

The whole app is available in **English** and **French**: interface, server error messages, invitation emails, notifications and CLI messages. Set it once for the instance:

```ini
MUSIX_LANGUAGE=en   # or fr
```

Devices pick up the server's language on start-up.

## Privacy and security

| Area | What musX does |
|---|---|
| Visibility | Private by design: `noindex` everywhere, `robots.txt` disallows everything, no public sign-up |
| Network | Meant to sit behind **Cloudflare Tunnel + Access**: two barriers, Access then musX's own login. Caddy only trusts the client IP that Cloudflare sets |
| Passwords | argon2id, 12 characters minimum, constant work for unknown usernames (no user enumeration) |
| Login limits | Per account + IP, per IP and per account, so a stranger cannot lock you out |
| Sessions | Random 256-bit tokens stored hashed; `__Host-` cookies, HttpOnly, Secure, SameSite=Strict |
| Requests | CSRF double-submit token + Origin check, strict Content Security Policy, request size limits |
| Media | Audio and covers are served only to signed-in sessions (Caddy `forward_auth`) |
| Containers | Non-root, no Linux capabilities, `no-new-privileges` |

The 2026 security audit (OWASP ZAP, nuclei, semgrep, trivy and others, plus a code review) is documented in [SECURITY-AUDIT.md](SECURITY-AUDIT.md), in French.

## Known limitations

- **Server architecture.** The analysis image is x86_64 only, because essentia has no ARM wheels.
- **iPhone background playback.** Playback and transitions with the screen locked were validated by hand: about 5 minutes on a locked iPhone, in the installed app. iOS stays free to suspend web apps, so very long background sessions depend on the system.
- **Cloudflare Access and the iPhone PWA.** An installed app may loop on the Access login screen; the WARP client solves it ([DEPLOY.md §4](DEPLOY.md#4-cloudflare-tunnel--access)).
- **TV sessions** have the same rights as the account. There is no "connected devices" page yet: change your password to sign out every device.
- **Shared library.** Any account can edit or delete a track for everyone.
- **YouTube.** It can block a server IP (use your YouTube cookies). Downloading may also breach its Terms of Service; see the disclaimer in the [README](../README.md#disclaimer).
