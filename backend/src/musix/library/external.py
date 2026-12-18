"""Playlists d'autres services (D-065) : Deezer, Spotify, Apple Music. Sans clé d'API ni compte.

On n'en lit que la liste « artiste - titre » : chaque morceau est ensuite cherché sur YouTube
Music comme une ligne d'import texte (même seuil de confiance, mêmes doublons ignorés).

- Deezer : API publique (`api.deezer.com/playlist|album/{id}`), pages de 100 via `next`.
- Spotify : lecteur intégré (`open.spotify.com/embed/…`), données `__NEXT_DATA__` ; ~100 premiers
  titres au plus (l'API complète exige une application déclarée et un compte).
- Apple Music : page publique, données `serialized-server-data` (100 premiers titres environ).

Sécurité : seuls ces hôtes sont contactés, en HTTPS ; les liens courts sont suivis à la main
(`follow_redirects=False`) en revérifiant l'hôte à chaque saut, sinon une redirection pourrait
viser le réseau interne (SSRF).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Literal
from urllib.parse import urljoin, urlsplit

import httpx

from musix.i18n import t

Service = Literal["deezer", "spotify", "apple"]

#: Les pages Spotify / Apple ne servent leurs données qu'à un navigateur.
BROWSER_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Safari/605.1.15"
)
MAX_TRACKS = 500
MAX_PAGE_BYTES = 8 * 1024 * 1024
MAX_REDIRECTS = 5
TIMEOUT_S = 20

#: Liens courts (partage depuis l'appli mobile) → lien complet après redirection.
SHORT_HOSTS = {"link.deezer.com", "deezer.page.link", "spotify.link", "spotify.app.link"}
FULL_HOSTS: dict[str, Service] = {
    "www.deezer.com": "deezer",
    "deezer.com": "deezer",
    "open.spotify.com": "spotify",
    "music.apple.com": "apple",
}

_DEEZER = re.compile(r"^/(?:[a-z]{2}(?:-[a-z]{2})?/)?(playlist|album)/(\d{1,20})/?$")
_SPOTIFY = re.compile(r"^/(?:intl-[a-z-]+/)?(?:embed/)?(playlist|album)/([A-Za-z0-9]{22})/?$")
_APPLE = re.compile(r"^/[a-z]{2}/(playlist|album)/[^/]+/((?:pl\.)?[A-Za-z0-9.-]{1,80})/?$")


class ExternalError(Exception):
    """Message lisible par l'utilisateur."""


@dataclass
class ExternalTrack:
    title: str
    artists: list[str] = field(default_factory=list)

    @property
    def query(self) -> str:
        """Requête de recherche « Artiste - Titre » (artiste principal : les invités sont
        presque toujours déjà dans le titre, « (feat. X) »)."""
        artist = self.artists[0] if self.artists else ""
        return f"{artist} - {self.title}" if artist else self.title


@dataclass
class ExternalPlaylist:
    service: Service
    title: str
    tracks: list[ExternalTrack]


def _host(url: str) -> str | None:
    parts = urlsplit(url.strip())
    if parts.scheme != "https" or parts.username or parts.password or parts.port:
        return None
    return (parts.hostname or "").lower()


def detect(url: str) -> Service | Literal["short"] | None:
    """Service d'un lien collé, « short » pour un lien court à résoudre, None si inconnu."""
    host = _host(url)
    if host is None:
        return None
    if host in SHORT_HOSTS:
        return "short"
    service = FULL_HOSTS.get(host)
    if service is None:
        return None
    path = urlsplit(url.strip()).path
    pattern = {"deezer": _DEEZER, "spotify": _SPOTIFY, "apple": _APPLE}[service]
    return service if pattern.match(path) else None


def service_name(service: Service) -> str:
    return {"deezer": "Deezer", "spotify": "Spotify", "apple": "Apple Music"}[service]


async def _get(client: httpx.AsyncClient, url: str, *, browser: bool = False) -> httpx.Response:
    headers = {"User-Agent": BROWSER_UA, "Accept-Language": "fr,en;q=0.8"} if browser else {}
    try:
        response = await client.get(url, headers=headers, follow_redirects=False, timeout=TIMEOUT_S)
    except httpx.HTTPError as exc:
        raise ExternalError(
            t("Service injoignable, réessaie plus tard.", "Service unreachable, try again later.")
        ) from exc
    if len(response.content) > MAX_PAGE_BYTES:
        raise ExternalError(t("Réponse trop lourde.", "Response too large."))
    return response


async def resolve_short(client: httpx.AsyncClient, url: str) -> str:
    """Suit un lien court jusqu'au lien complet d'un service connu, hôte vérifié à chaque saut."""
    current = url.strip()
    for _ in range(MAX_REDIRECTS):
        kind = detect(current)
        if kind not in (None, "short"):
            return current
        if kind is None:
            break
        response = await _get(client, current, browser=True)
        location = response.headers.get("location")
        if not response.is_redirect or not location:
            break
        current = urljoin(current, location)
    raise ExternalError(
        t(
            "Lien de partage introuvable ou expiré : colle le lien complet de la playlist.",
            "Share link not found or expired: paste the full playlist link.",
        )
    )


async def _deezer(client: httpx.AsyncClient, url: str) -> ExternalPlaylist:
    match = _DEEZER.match(urlsplit(url).path)
    assert match is not None
    kind, item_id = match.groups()
    base = f"https://api.deezer.com/{kind}/{item_id}"
    head = (await _get(client, base)).json()
    if not isinstance(head, dict) or "error" in head:
        # L'API répond 200 avec {"error": …} : playlist privée, supprimée ou mauvais lien.
        raise ExternalError(
            t(
                "Playlist Deezer introuvable : vérifie qu'elle est publique.",
                "Deezer playlist not found: check that it is public.",
            )
        )
    album_artist = (head.get("artist") or {}).get("name")
    tracks: list[ExternalTrack] = []
    next_url: str | None = f"{base}/tracks?limit=100"
    while next_url and len(tracks) < MAX_TRACKS:
        if _host(next_url) != "api.deezer.com":
            break
        page = (await _get(client, next_url)).json()
        for item in page.get("data") or []:
            if not isinstance(item, dict) or not item.get("title"):
                continue
            artist = str((item.get("artist") or {}).get("name") or album_artist or "").strip()
            tracks.append(ExternalTrack(str(item["title"]).strip(), [artist] if artist else []))
        next_url = page.get("next")
    return ExternalPlaylist("deezer", str(head.get("title") or "Deezer"), tracks)


def _next_data(html: str) -> dict[str, Any]:
    match = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
    if not match:
        return {}
    data = json.loads(match.group(1))
    return data if isinstance(data, dict) else {}


async def _spotify(client: httpx.AsyncClient, url: str) -> ExternalPlaylist:
    match = _SPOTIFY.match(urlsplit(url).path)
    assert match is not None
    kind, item_id = match.groups()
    response = await _get(client, f"https://open.spotify.com/embed/{kind}/{item_id}", browser=True)
    try:
        entity = _next_data(response.text)["props"]["pageProps"]["state"]["data"]["entity"]
    except (KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ExternalError(
            t(
                "Playlist Spotify illisible : vérifie qu'elle est publique.",
                "Can't read the Spotify playlist: check that it is public.",
            )
        ) from exc
    tracks: list[ExternalTrack] = []
    for item in entity.get("trackList") or []:
        if not isinstance(item, dict) or not item.get("title"):
            continue
        if item.get("entityType") not in (None, "track"):
            continue  # épisodes de podcast
        artists = [a.strip() for a in str(item.get("subtitle") or "").split(",") if a.strip()]
        tracks.append(ExternalTrack(str(item["title"]).strip(), artists))
    return ExternalPlaylist("spotify", str(entity.get("name") or "Spotify"), tracks)


def _apple_items(node: Any) -> list[dict[str, Any]]:
    """Lignes de morceaux dans les données de la page (elles ont un titre et un artiste)."""
    found: list[dict[str, Any]] = []
    stack = [node]
    while stack:
        current = stack.pop()
        if isinstance(current, dict):
            if isinstance(current.get("title"), str) and isinstance(current.get("artistName"), str):
                found.append(current)
                continue
            stack.extend(reversed(list(current.values())))
        elif isinstance(current, list):
            stack.extend(reversed(current))
    return found


async def _apple(client: httpx.AsyncClient, url: str) -> ExternalPlaylist:
    current = url.split("?", 1)[0]
    response = await _get(client, current, browser=True)
    # Lien au nom périmé (playlist renommée) : Apple redirige vers le bon, sur le même site.
    for _ in range(MAX_REDIRECTS):
        location = response.headers.get("location")
        if not response.is_redirect or not location:
            break
        current = urljoin(current, location)
        if detect(current) != "apple":
            break
        response = await _get(client, current, browser=True)
    html = response.text
    match = re.search(r'<script[^>]*id="serialized-server-data"[^>]*>(.*?)</script>', html, re.S)
    if response.status_code != 200 or not match:
        raise ExternalError(
            t(
                "Playlist Apple Music illisible : vérifie qu'elle est publique.",
                "Can't read the Apple Music playlist: check that it is public.",
            )
        )
    items = _apple_items(json.loads(match.group(1)))
    title = re.search(r'<meta property="og:title" content="([^"]*)"', html)
    name = (title.group(1) if title else "Apple Music").removesuffix(" sur Apple Music")
    tracks = [ExternalTrack(str(i["title"]).strip(), [str(i["artistName"]).strip()]) for i in items]
    return ExternalPlaylist("apple", name.removesuffix(" on Apple Music"), tracks)


async def fetch_playlist(client: httpx.AsyncClient, url: str) -> ExternalPlaylist:
    kind = detect(url)
    if kind == "short":
        url = await resolve_short(client, url)
        kind = detect(url)
    if kind is None or kind == "short":
        raise ExternalError(t("Lien de playlist non reconnu.", "Unrecognized playlist link."))
    reader = {"deezer": _deezer, "spotify": _spotify, "apple": _apple}[kind]
    playlist = await reader(client, url.strip())
    # Doublons retirés (même morceau deux fois dans la playlist), ordre conservé.
    seen: set[str] = set()
    unique: list[ExternalTrack] = []
    for track in playlist.tracks:
        key = track.query.casefold()
        if key not in seen:
            seen.add(key)
            unique.append(track)
    playlist.tracks = unique[:MAX_TRACKS]
    if not playlist.tracks:
        raise ExternalError(
            t(
                f"Aucun morceau lisible dans cette playlist {service_name(kind)}.",
                f"No readable track in this {service_name(kind)} playlist.",
            )
        )
    return playlist
