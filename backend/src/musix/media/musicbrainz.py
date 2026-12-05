"""Croisement optionnel avec MusicBrainz (année, album, numéro de piste, MBID).

Règles d'usage MusicBrainz : 1 requête/s maximum et un User-Agent identifiable. Le UA est
générique ; un contact peut être ajouté via MUSIX_MUSICBRAINZ_CONTACT. On n'accepte une
correspondance que si elle est sûre (score, artiste et durée concordants) : sinon on garde
les métadonnées YouTube Music.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

from musix.library.dedupe import match_artist
from musix.search.ranking import normalize
from musix.youtube.throttle import MemoryThrottle

API = "https://musicbrainz.org/ws/2/recording"
MIN_SCORE = 90
MAX_DURATION_GAP_S = 3.0

# Un seul appelant (le worker) : un throttle de processus suffit pour respecter 1 req/s.
_throttle = MemoryThrottle(1.1)


@dataclass(frozen=True)
class MusicBrainzMatch:
    recording_id: str
    album: str | None
    year: int | None
    track_number: int | None


def user_agent(contact: str | None) -> str:
    base = "musix/0.1 (self-hosted private music player)"
    return f"musix/0.1 ( {contact} )" if contact else base


def _escape(value: str) -> str:
    # Syntaxe Lucene : on neutralise guillemets et antislashs dans la valeur citée.
    return value.replace("\\", " ").replace('"', " ")


def pick_match(
    recordings: list[dict[str, Any]], artist: str, duration_s: float | None
) -> MusicBrainzMatch | None:
    # Artiste principal, comparé mot à mot (« t jy » ne doit pas matcher « other »).
    wanted = set(match_artist(artist).split())
    for rec in recordings:
        if int(rec.get("score") or 0) < MIN_SCORE:
            continue
        credit = " ".join(
            str(c.get("name") or c.get("artist", {}).get("name") or "")
            for c in rec.get("artist-credit") or []
            if isinstance(c, dict)
        )
        if wanted and not wanted <= set(normalize(credit).split()):
            continue
        length_ms = rec.get("length")
        if duration_s and length_ms and abs(length_ms / 1000 - duration_s) > MAX_DURATION_GAP_S:
            continue
        releases = [r for r in rec.get("releases") or [] if isinstance(r, dict)]
        # Préfère un album officiel daté ; à défaut la première sortie.
        releases.sort(key=lambda r: (r.get("status") != "Official", str(r.get("date") or "9999")))
        album: str | None = None
        year: int | None = None
        track_number: int | None = None
        if releases:
            release = releases[0]
            album = release.get("title")
            date = str(release.get("date") or "")
            year = int(date[:4]) if date[:4].isdigit() else None
            media = release.get("media") or []
            if media and media[0].get("track"):
                number = str(media[0]["track"][0].get("number") or "")
                track_number = int(number) if number.isdigit() else None
        return MusicBrainzMatch(
            recording_id=str(rec["id"]), album=album, year=year, track_number=track_number
        )
    return None


async def lookup(
    client: httpx.AsyncClient,
    *,
    title: str,
    artist: str,
    duration_s: float | None,
    contact: str | None,
) -> MusicBrainzMatch | None:
    query = f'recording:"{_escape(title)}" AND artist:"{_escape(artist)}"'
    await _throttle.wait()
    try:
        response = await client.get(
            API,
            params={"query": query, "fmt": "json", "limit": "5"},
            headers={"User-Agent": user_agent(contact), "Accept": "application/json"},
            timeout=15,
        )
    except httpx.HTTPError:
        return None
    if response.status_code != 200:
        return None
    recordings = response.json().get("recordings") or []
    return pick_match([r for r in recordings if isinstance(r, dict)], artist, duration_s)
