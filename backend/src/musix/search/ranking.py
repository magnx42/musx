"""Classement des résultats de recherche : fonction pure, testée.

Objectif : faire remonter l'audio officiel (pas d'intro parlée ni de bruitages de clip)
et pénaliser les versions dérivées (live, sped up, 8D, lyrics…) sauf si on les cherche.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Literal

SourceKind = Literal["official", "clip", "live", "remix", "other"]

# Mots qui signalent une version dérivée. Clé = drapeau affiché, valeur = motif.
_DERIVED: dict[str, re.Pattern[str]] = {
    "live": re.compile(r"\b(live|en direct|concert|session live|unplugged|acoustic session)\b"),
    "sped up": re.compile(r"\b(sped ?up|speed ?up|nightcore)\b"),
    "slowed": re.compile(r"\b(slowed|reverb)\b"),
    "8d": re.compile(r"\b8d\b"),
    "lyrics": re.compile(r"\b(lyrics?|paroles?|lyric video)\b"),
    "karaoke": re.compile(r"\b(karaoke|instrumental)\b"),
    "cover": re.compile(r"\bcover\b"),
    "extended": re.compile(r"\b(1 ?hour|1h|10 hours|loop)\b"),
}
_REMIX = re.compile(r"\b(remix|edit|bootleg|rework|vip|flip)\b")
_CLIP = re.compile(r"\b(clip officiel|official (music )?video|music video|clip)\b")
_TOKEN = re.compile(r"\w+", re.UNICODE)


def normalize(text: str) -> str:
    """Minuscules, sans accents ni ponctuation superflue."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(_TOKEN.findall(stripped))


@dataclass
class Candidate:
    youtube_id: str
    title: str
    artists: list[str]
    album: str | None
    duration_s: float | None
    thumbnail: str | None
    # `song` (YouTube Music) ou `video`.
    result_type: str
    # videoType YouTube Music : MUSIC_VIDEO_TYPE_ATV (audio officiel), _OMV (clip), _UGC…
    video_type: str | None
    channel: str | None = None
    # Rang d'origine dans la source (0 = premier).
    source_rank: int = 0


@dataclass
class RankedResult:
    candidate: Candidate
    kind: SourceKind
    flags: list[str] = field(default_factory=list)
    score: float = 0.0
    # Part des mots « titre » de la requête (hors nom d'artiste) présents dans le titre, 0 à 1.
    title_match: float = 0.0


def classify(c: Candidate) -> tuple[SourceKind, list[str]]:
    text = normalize(f"{c.title} {c.album or ''}")
    flags = [name for name, pattern in _DERIVED.items() if pattern.search(text)]
    kind: SourceKind
    if "live" in flags:
        kind = "live"
    elif _REMIX.search(text):
        kind = "remix"
    elif c.video_type == "MUSIC_VIDEO_TYPE_ATV" or (c.channel or "").endswith(" - Topic"):
        kind = "official"
    elif c.video_type == "MUSIC_VIDEO_TYPE_OMV" or _CLIP.search(text):
        kind = "clip"
    elif c.result_type == "song":
        kind = "official"
    else:
        kind = "other"
    return kind, flags


_BASE: dict[SourceKind, float] = {
    "official": 100.0,
    "clip": 62.0,
    "remix": 55.0,
    "other": 40.0,
    "live": 30.0,
}


def score(c: Candidate, query: str) -> RankedResult:
    kind, flags = classify(c)
    q = normalize(query)
    q_tokens = set(q.split())
    haystack = set(normalize(f"{c.title} {' '.join(c.artists)} {c.album or ''}").split())

    value = _BASE[kind]
    # Ce que l'utilisateur demande explicitement n'est pas pénalisé.
    if kind == "remix" and _REMIX.search(q):
        value = _BASE["official"] + 5
    if kind == "live" and _DERIVED["live"].search(q):
        value = _BASE["official"] + 5
    for flag in flags:
        if not _DERIVED[flag].search(q):
            value -= 35.0

    title_tokens = set(normalize(f"{c.title} {c.album or ''}").split())
    artist_tokens = set(normalize(" ".join(c.artists)).split())
    # Ce que la requête dit du titre = ses mots qui ne sont pas le nom de l'artiste.
    title_part = q_tokens - artist_tokens
    title_match = len(title_part & title_tokens) / len(title_part) if title_part else 1.0
    artist_match = 1.0 if q_tokens & artist_tokens else 0.0
    if q_tokens:
        # Le titre pèse plus que l'artiste : un autre morceau du même artiste doit rester derrière.
        value += 45.0 * title_match + 15.0 * artist_match
        # Mots demandés absents du résultat (titre, artistes, album) : pénalité forte. Sans elle,
        # une reprise « audio officiel » d'un autre artiste passait devant le clip de l'original
        # (« Daft Punk One More Time » → reprise de « nilo », constaté).
        coverage = len(q_tokens & haystack) / len(q_tokens)
        value -= 60.0 * (1.0 - coverage)
    # Léger avantage à l'ordre de pertinence de la source.
    value += max(0.0, 10.0 - 1.5 * c.source_rank)
    return RankedResult(
        candidate=c,
        kind=kind,
        flags=flags,
        score=round(value, 2),
        title_match=round(title_match, 2),
    )


def rank(candidates: list[Candidate], query: str) -> list[RankedResult]:
    """Classe et dédoublonne (même ID YouTube) ; le meilleur score d'abord."""
    best: dict[str, RankedResult] = {}
    for c in candidates:
        result = score(c, query)
        current = best.get(c.youtube_id)
        if current is None or result.score > current.score:
            best[c.youtube_id] = result
    return sorted(best.values(), key=lambda r: r.score, reverse=True)
