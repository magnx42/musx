"""Mix générés (D-049) : découvertes de la semaine, mix quotidiens par artiste, classiques,
à redécouvrir, énergie, chill, set harmonique. Playlists automatiques (D-063) : en boucle, ton
top de l'année, mélancolie, plein soleil, nocturne, au réveil, décennies, ajoutés récemment,
jamais écoutés, il y a un an. Reproductibles (même mix toute la journée ou toute la semaine),
recalculés au plus une fois par heure et par compte."""

from __future__ import annotations

import asyncio
import dataclasses
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import desc, func, or_, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from musix.api.artists import build_suggestions
from musix.api.radio import Suggestion, eligible
from musix.api.recommendations import Recommendation, _prefetch, _seeds
from musix.automix.mixes import Tone, harmonic_order, seeded_rng, weighted_sample
from musix.automix.recommend import Seed, rank_recommendations
from musix.config import Settings
from musix.db.base import utcnow
from musix.db.models import Artist, PlayEvent, Track, User, UserTrack
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.i18n import t
from musix.jobs.context import JobContext
from musix.library import storage
from musix.library.artist_catalog import main_artist, songs_of
from musix.library.dedupe import match_artist
from musix.library.wrapped import MORNING_HOURS, NIGHT_HOURS, local_time

router = APIRouter(prefix="/api", tags=["mixes"])

CACHE_TTL_S = 3600
MIX_SIZE = 30
_cache: dict[int, tuple[float, str, list[MixOut]]] = {}


class MixOut(BaseModel):
    id: str
    title: str
    subtitle: str
    kind: str
    cover_urls: list[str]
    tracks: list[Suggestion]


@dataclasses.dataclass
class _Draft:
    id: str
    title: str
    subtitle: str
    kind: str
    items: list[dict[str, Any]]


def _item(track: Track) -> dict[str, Any] | None:
    if not track.youtube_id:
        return None
    return {
        "youtube_id": track.youtube_id,
        "title": track.title,
        "artists": [track.artist],
        "album": track.album,
        "duration_s": track.duration_s,
        "thumbnail": storage.media_url(storage.cover_variant(track.cover_path, 160)),
        "result_type": "song",
        "video_type": "MUSIC_VIDEO_TYPE_ATV",
        "channel": None,
        "source_rank": 0,
    }


def _items(tracks: list[Track]) -> list[dict[str, Any]]:
    return [i for t in tracks if (i := _item(t)) is not None]


def _tone(track: Track) -> Tone:
    return Tone(track.bpm, track.camelot)


def _week(now: datetime) -> str:
    year, week, _ = now.isocalendar()
    return f"{year}-W{week:02d}"


def _library_drafts(db: Session, user: User, now: datetime) -> list[_Draft]:
    day, week = now.date().isoformat(), _week(now)
    rows = db.execute(
        select(Track, UserTrack)
        .join(UserTrack, UserTrack.track_id == Track.id)
        .where(UserTrack.user_id == user.id, UserTrack.play_count > 0)
    ).all()
    listened = [(t, s) for t, s in rows]
    drafts: list[_Draft] = []

    classics = [t for t, s in sorted(listened, key=lambda r: -r[1].play_count) if s.play_count >= 2]
    if len(classics) >= 5:
        drafts.append(
            _Draft(
                "classics",
                t("Tes classiques", "Your classics"),
                t("Ce que tu écoutes le plus", "What you play the most"),
                "classics",
                _items(classics[:40]),
            )
        )

    cutoff = now - timedelta(days=45)
    forgotten = [
        (t, s)
        for t, s in listened
        if (s.play_count >= 3 or s.favorite) and s.last_played_at and s.last_played_at < cutoff
    ]
    if len(forgotten) >= 5:
        picked = weighted_sample(
            [t for t, _ in forgotten],
            [1.0 + s.play_count for _, s in forgotten],
            MIX_SIZE,
            seeded_rng(user.id, week, "rediscover"),
        )
        drafts.append(
            _Draft(
                "rediscover",
                t("À redécouvrir", "Rediscover"),
                t("Aimés, puis oubliés", "Loved, then forgotten"),
                "rediscover",
                _items(picked),
            )
        )

    # Énergie / chill : morceaux analysés de la bibliothèque et de tes écoutes, en set harmonique.
    mine = {t.id for t, _ in listened}
    pool = list(
        db.scalars(
            select(Track).where(
                Track.bpm.is_not(None), or_(Track.radio.is_(False), Track.id.in_(mine))
            )
        )
    )

    def energetic(t: Track) -> bool:
        bpm = t.bpm or 0
        return bpm >= 118 or 60 <= bpm < 75  # 60-75 : demi-tempo d'un morceau rapide

    def calm(t: Track) -> bool:
        return 75 <= (t.bpm or 0) <= 98

    def minor(t: Track) -> bool:
        return (t.camelot or "").endswith("A")

    def melancholic(t: Track) -> bool:
        return minor(t) and 60 <= (t.bpm or 0) <= 100

    def sunny(t: Track) -> bool:
        return (t.camelot or "").endswith("B") and 100 <= (t.bpm or 0) <= 132

    moods: list[tuple[str, str, str, Callable[[Track], bool]]] = [
        (
            "energy",
            t("Énergie", "Energy"),
            t("Tempo rapide, enchaîné comme un set", "Fast tempo, mixed like a set"),
            energetic,
        ),
        (
            "chill",
            "Chill",
            t("Tempo posé, tonalités voisines", "Laid-back tempo, close keys"),
            calm,
        ),
        (
            "melancholy",
            t("Mélancolie", "Melancholy"),
            t("Tonalités mineures, tempo lent", "Minor keys, slow tempo"),
            melancholic,
        ),
        (
            "sunny",
            t("Plein soleil", "Sunshine"),
            t("Tonalités majeures, tempo entraînant", "Major keys, upbeat tempo"),
            sunny,
        ),
    ]
    for mix_id, title, subtitle, keep in moods:
        chosen = [t for t in pool if keep(t)]
        if len(chosen) >= 8:
            rng = seeded_rng(user.id, day, mix_id)
            sample = weighted_sample(chosen, [1.0] * len(chosen), 60, rng)[:MIX_SIZE]
            drafts.append(
                _Draft(mix_id, title, subtitle, mix_id, _items(harmonic_order(sample, _tone, rng)))
            )

    recent = [
        t
        for t, s in sorted(
            listened,
            key=lambda r: r[1].last_played_at or datetime.min.replace(tzinfo=UTC),
            reverse=True,
        )
        if t.bpm
    ][:60]
    if len(recent) >= 8:
        rng = seeded_rng(user.id, day, "harmonic")
        ordered = harmonic_order(recent[:MIX_SIZE], _tone, rng)
        drafts.append(
            _Draft(
                "harmonic",
                t("Set harmonique", "Harmonic set"),
                t(
                    "Tes écoutes récentes, chaque enchaînement compatible (tonalité et tempo)",
                    "Your recent plays, every transition compatible (key and tempo)",
                ),
                "harmonic",
                _items(ordered),
            )
        )
    return drafts


def _ranked(events: list[tuple[PlayEvent, Track]], min_plays: int = 1) -> list[Track]:
    """Morceaux des écoutes, du plus écouté au moins écouté (ex æquo : le plus récent)."""
    plays: dict[int, int] = {}
    last: dict[int, datetime] = {}
    tracks: dict[int, Track] = {}
    for event, track in events:
        plays[track.id] = plays.get(track.id, 0) + event.plays
        last[track.id] = max(last.get(track.id, event.played_at), event.played_at)
        tracks[track.id] = track
    ids = [i for i in plays if plays[i] >= min_plays]
    ids.sort(key=lambda i: (-plays[i], -last[i].timestamp()))
    return [tracks[i] for i in ids]


def _auto_drafts(db: Session, user: User, now: datetime) -> tuple[list[_Draft], list[_Draft]]:
    """Playlists automatiques (D-063) : (en tête de l'accueil, après les mix de la bibliothèque)."""
    week = _week(now)
    head: list[_Draft] = []
    tail: list[_Draft] = []
    events = [
        (event, track)
        for event, track in db.execute(
            select(PlayEvent, Track)
            .join(Track, Track.id == PlayEvent.track_id)
            .where(PlayEvent.user_id == user.id, PlayEvent.played_at >= now - timedelta(days=400))
        ).all()
    ]

    def local(event: PlayEvent) -> datetime | None:
        return local_time(event.played_at, event.utc_offset_min, event.estimated)

    def add(into: list[_Draft], draft: _Draft, minimum: int) -> None:
        if len(draft.items) >= minimum:
            into.append(draft)

    recent = [(e, tr) for e, tr in events if e.played_at >= now - timedelta(days=30)]
    add(
        head,
        _Draft(
            "on-repeat",
            t("En boucle", "On repeat"),
            t(
                "Ce que tu passes en boucle ces 30 derniers jours",
                "What you've had on repeat lately",
            ),
            "on_repeat",
            _items(_ranked(recent, min_plays=2)[:40]),
        ),
        5,
    )
    year = [(e, tr) for e, tr in events if (local(e) or e.played_at).year == now.year]
    add(
        head,
        _Draft(
            "year-top",
            t(f"Ton top {now.year}", f"Your top {now.year}"),
            t("Tes sons les plus écoutés cette année", "Your most played tracks this year"),
            "year_top",
            _items(_ranked(year)[:50]),
        ),
        5,
    )

    season = [(e, tr) for e, tr in events if e.played_at >= now - timedelta(days=90)]
    for mix_id, title, subtitle, hours in (
        (
            "night",
            t("Nocturne", "After dark"),
            t("Ce que tu écoutes après 22 h", "What you play after 10 pm"),
            NIGHT_HOURS,
        ),
        (
            "morning",
            t("Au réveil", "Wake up"),
            t("Ce que tu écoutes le matin", "What you play in the morning"),
            MORNING_HOURS,
        ),
    ):
        moment = [(e, tr) for e, tr in season if (lt := local(e)) and lt.hour in hours]
        add(tail, _Draft(mix_id, title, subtitle, mix_id, _items(_ranked(moment)[:MIX_SIZE])), 8)

    # Décennies : les deux les plus représentées dans la bibliothèque et tes écoutes.
    played = {tr.id for _, tr in events}
    dated = list(
        db.scalars(
            select(Track)
            .where(
                Track.year.is_not(None),
                Track.year >= 1950,
                or_(Track.radio.is_(False), Track.id.in_(played)),
            )
            .order_by(Track.id)
        )
    )
    by_decade: dict[int, list[Track]] = {}
    for track in dated:
        by_decade.setdefault((track.year or 0) // 10 * 10, []).append(track)
    weight = {tr.id: 0 for tr in dated}
    for event, track in events:
        if track.id in weight:
            weight[track.id] += event.plays
    for decade, tracks in sorted(by_decade.items(), key=lambda kv: (-len(kv[1]), -kv[0]))[:2]:
        picked = weighted_sample(
            tracks,
            [1.0 + weight[tr.id] for tr in tracks],
            MIX_SIZE,
            seeded_rng(user.id, week, "decade", str(decade)),
        )
        add(
            tail,
            _Draft(
                f"decade-{decade}",
                t(f"Années {decade}", f"The {decade}s"),
                t(
                    f"Tes sons sortis entre {decade} et {decade + 9}",
                    f"Your tracks released between {decade} and {decade + 9}",
                ),
                "decade",
                _items(sorted(picked, key=lambda tr: (tr.year or 0, tr.title))),
            ),
            8,
        )

    fresh = list(
        db.scalars(
            select(Track)
            .where(Track.radio.is_(False), Track.created_at >= now - timedelta(days=30))
            .order_by(desc(Track.created_at))
            .limit(50)
        )
    )
    add(
        tail,
        _Draft(
            "fresh",
            t("Ajoutés récemment", "Recently added"),
            t("Les derniers sons arrivés dans la bibliothèque", "The latest tracks in the library"),
            "fresh",
            _items(fresh),
        ),
        5,
    )

    ever = select(UserTrack.track_id).where(UserTrack.user_id == user.id, UserTrack.play_count > 0)
    never = list(
        db.scalars(
            select(Track).where(Track.radio.is_(False), Track.id.not_in(ever)).order_by(Track.id)
        )
    )
    picked = weighted_sample(
        never, [1.0] * len(never), MIX_SIZE, seeded_rng(user.id, week, "unplayed")
    )
    add(
        tail,
        _Draft(
            "unplayed",
            t("Jamais écoutés", "Never played"),
            t("Dans la bibliothèque, jamais lancés", "In the library, never played"),
            "unplayed",
            _items(picked),
        ),
        5,
    )

    year_ago = [
        (e, tr)
        for e, tr in events
        if now - timedelta(days=395) <= e.played_at <= now - timedelta(days=335)
    ]
    add(
        tail,
        _Draft(
            "throwback",
            t("Il y a un an", "A year ago"),
            t(
                "Ce que tu écoutais à cette période l'an dernier",
                "What you were playing this time last year",
            ),
            "throwback",
            _items(_ranked(year_ago)[:MIX_SIZE]),
        ),
        5,
    )
    return head, tail


def _top_artists(db: Session, user: User, now: datetime, limit: int = 3) -> list[str]:
    rows = db.execute(
        select(func.min(Track.artist), func.sum(UserTrack.play_count).label("plays"))
        .join(UserTrack, UserTrack.track_id == Track.id)
        .where(UserTrack.user_id == user.id, UserTrack.last_played_at >= now - timedelta(days=60))
        .group_by(Track.match_artist)
        .order_by(desc("plays"))
        .limit(limit)
    ).all()
    return [main_artist(name) for name, _ in rows if name]


async def _daily_drafts(jc: JobContext, db: Session, user: User, now: datetime) -> list[_Draft]:
    """Un mix par artiste très écouté : ses titres (les tiens et son catalogue) mêlés à la
    radio YouTube Music de son titre que tu écoutes le plus."""
    day = now.date().isoformat()
    names = await run_in_threadpool(_top_artists, db, user, now)
    drafts: list[_Draft] = []
    for n, name in enumerate(names, start=1):
        key = match_artist(name)

        def local(key: str = key) -> tuple[list[Track], list[dict[str, Any]]]:
            mine = list(
                db.scalars(
                    select(Track)
                    .join(UserTrack, UserTrack.track_id == Track.id)
                    .where(UserTrack.user_id == user.id, Track.match_artist == key)
                    .order_by(desc(UserTrack.play_count))
                )
            )
            row = db.scalar(select(Artist).where(Artist.match_name == key))
            return mine, songs_of(row)[:15] if row and row.found else []

        mine, catalog = await run_in_threadpool(local)
        similar: list[dict[str, Any]] = []
        if mine and mine[0].youtube_id:
            try:
                radio = await jc.search.radio(mine[0].youtube_id)
                similar = [dataclasses.asdict(c) for c in radio if eligible(c)][1:20]
            except Exception:
                similar = []
        items: dict[str, dict[str, Any]] = {}
        for item in [*_items(mine[:10]), *catalog, *similar]:
            items.setdefault(item["youtube_id"], item)
        if len(items) < 8:
            continue
        rng = seeded_rng(user.id, day, "daily", key)
        pool = list(items.values())
        rng.shuffle(pool)
        others = sorted({a for i in similar for a in i["artists"][:1]} - {name})[:2]
        subtitle = ", ".join([name, *others]) + (t(" et plus", " and more") if others else "")
        drafts.append(_Draft(f"daily-{n}", f"Mix {name}", subtitle, "daily", pool[:MIX_SIZE]))
    return drafts


async def _weekly_draft(jc: JobContext, db: Session, user: User, now: datetime) -> _Draft | None:
    """30 sons jamais écoutés, proches de tes écoutes du mois, nouveaux chaque lundi."""
    seeds, exclude = await run_in_threadpool(_seeds, db, user.id)
    if not seeds:
        return None

    async def radio(seed: Seed) -> tuple[Seed, list[Any]]:
        try:
            return seed, [c for c in await jc.search.radio(seed.youtube_id) if eligible(c)]
        except Exception:
            return seed, []

    radios = await asyncio.gather(*(radio(s) for s in seeds))
    ranked = rank_recommendations(list(radios), exclude, 90)
    if len(ranked) < 10:
        return None
    picked = weighted_sample(
        ranked, [r.score for r in ranked], MIX_SIZE, seeded_rng(user.id, _week(now), "weekly")
    )
    return _Draft(
        "weekly",
        t("Découvertes de la semaine", "Weekly discoveries"),
        t(
            "Des sons jamais écoutés, proches de tes goûts · nouveau chaque lundi",
            "Tracks you've never played, close to your taste · new every Monday",
        ),
        "weekly",
        [dataclasses.asdict(r.candidate) for r in picked],
    )


def _finish(db: Session, user: User, settings: Settings, drafts: list[_Draft]) -> list[MixOut]:
    out: list[MixOut] = []
    for d in drafts:
        tracks, _ = build_suggestions(db, user, settings, d.items)
        covers: list[str] = []
        for suggestion in tracks:
            url = suggestion.track.cover_small_url if suggestion.track else suggestion.thumbnail
            if url and url not in covers:
                covers.append(url)
            if len(covers) == 4:
                break
        out.append(
            MixOut(
                id=d.id,
                title=d.title,
                subtitle=d.subtitle,
                kind=d.kind,
                cover_urls=covers,
                tracks=tracks,
            )
        )
    return out


async def build_mixes(jc: JobContext, db: Session, user: User, settings: Settings) -> list[MixOut]:
    now = utcnow()
    day = now.date().isoformat()
    cached = _cache.get(user.id)
    if cached and cached[1] == day and time.monotonic() - cached[0] < CACHE_TTL_S:
        return cached[2]
    weekly = await _weekly_draft(jc, db, user, now)
    daily = await _daily_drafts(jc, db, user, now)
    library = await run_in_threadpool(_library_drafts, db, user, now)
    head, tail = await run_in_threadpool(_auto_drafts, db, user, now)
    drafts = [*([weekly] if weekly else []), *daily, *head, *library, *tail]
    mixes = await run_in_threadpool(_finish, db, user, settings, drafts)
    _cache[user.id] = (time.monotonic(), day, mixes)
    # Découvertes de la semaine : téléchargées d'avance (comme les recommandations) pour se
    # lancer tout de suite ; hors bibliothèque tant qu'on ne les garde pas.
    for mix in mixes:
        if mix.kind == "weekly":
            missing = [
                Recommendation(**t.model_dump(), because="") for t in mix.tracks if t.track is None
            ]
            if missing:
                await _prefetch(db, user.id, jc, missing)
    return mixes


@router.get("/mixes")
async def list_mixes(
    db: DbDep, user: CurrentUserDep, jobs: JobsDep, settings: SettingsDep
) -> list[MixOut]:
    return await build_mixes(jobs, db, user, settings)


@router.get("/mixes/{mix_id}")
async def get_mix(
    mix_id: str, db: DbDep, user: CurrentUserDep, jobs: JobsDep, settings: SettingsDep
) -> MixOut:
    for mix in await build_mixes(jobs, db, user, settings):
        if mix.id == mix_id:
            return mix
    raise HTTPException(status.HTTP_404_NOT_FOUND, t("Mix introuvable", "Mix not found"))
