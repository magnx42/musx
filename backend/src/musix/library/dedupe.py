"""Détection des doublons : même ID YouTube, ou même artiste + titre + durée à ±3 s."""

from __future__ import annotations

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from musix.db.models import Track
from musix.search.ranking import normalize

DURATION_TOLERANCE_S = 3.0

# Mentions qui ne changent pas l'œuvre : « (Official Audio) », « [Clip officiel] », « feat. X »…
_NOISE = re.compile(
    r"[\(\[][^\)\]]*\b(official|officiel|audio|video|clip|lyrics?|paroles?|visuali[sz]er|hd|hq)"
    r"\b[^\)\]]*[\)\]]",
    re.IGNORECASE,
)
_FEAT = re.compile(r"\s*[\(\[]?\b(feat\.?|ft\.?|featuring|avec)\b.*$", re.IGNORECASE)


def match_title(title: str) -> str:
    return normalize(_FEAT.sub("", _NOISE.sub("", title)))


def match_artist(artist: str) -> str:
    # Artiste principal uniquement : « A, B & C » → « a ».
    main = re.split(r",|&| x | et |\bfeat\b|\bft\b", artist, maxsplit=1, flags=re.IGNORECASE)[0]
    return normalize(main)


def find_duplicate(
    db: Session, *, youtube_id: str | None, artist: str, title: str, duration_s: float | None
) -> Track | None:
    if youtube_id:
        existing = db.scalar(select(Track).where(Track.youtube_id == youtube_id))
        if existing is not None:
            return existing
    m_artist, m_title = match_artist(artist), match_title(title)
    if not m_artist or not m_title:
        return None
    candidates = db.scalars(
        select(Track).where(Track.match_artist == m_artist, Track.match_title == m_title)
    )
    for track in candidates:
        if duration_s is None or abs(track.duration_s - duration_s) <= DURATION_TOLERANCE_S:
            return track
    return None
