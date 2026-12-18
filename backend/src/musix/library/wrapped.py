"""Bilan de l'année (D-063), calcul pur à partir des écoutes datées.

Une écoute « estimée » (compteurs repris d'avant l'historique) compte dans les totaux, les tops,
le tempo et la tonalité, jamais dans ce qui dépend du moment (heures, jours, série, premier son) :
sa date n'est que celle de la dernière écoute."""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

TOP_SIZE = 5
NIGHT_HOURS = frozenset({22, 23, 0, 1, 2, 3})
MORNING_HOURS = frozenset({5, 6, 7, 8, 9})


@dataclass(frozen=True)
class Listen:
    track_id: int
    artist_key: str
    artist: str
    title: str
    duration_s: float
    bpm: float | None
    camelot: str | None
    plays: int
    played_at: datetime
    #: Heure locale de l'écoute ; None si elle est estimée (ou le décalage inconnu).
    local: datetime | None

    @property
    def minutes(self) -> float:
        return self.plays * self.duration_s / 60

    @property
    def year(self) -> int:
        return (self.local or self.played_at).year


def local_time(played_at: datetime, offset_min: int | None, estimated: bool) -> datetime | None:
    """Heure murale de l'écoute (naïve) ; None si on ne peut pas la situer dans la journée."""
    if estimated or offset_min is None:
        return None
    return (played_at + timedelta(minutes=offset_min)).replace(tzinfo=None)


@dataclass
class ArtistStat:
    key: str
    name: str
    plays: int
    minutes: int


@dataclass
class TrackStat:
    track_id: int
    plays: int


@dataclass
class TempoTrack:
    track_id: int
    title: str
    artist: str
    bpm: float


@dataclass
class Day:
    date: date
    minutes: int


@dataclass
class Wrapped:
    year: int
    plays: int = 0
    minutes: int = 0
    tracks: int = 0
    artists: int = 0
    #: Artistes écoutés pour la première fois cette année.
    new_artists: int = 0
    #: Première et dernière écoute de l'année (estimées comprises) : « depuis le 4 décembre ».
    since: date | None = None
    until: date | None = None
    top_artists: list[ArtistStat] = field(default_factory=list)
    top_tracks: list[TrackStat] = field(default_factory=list)
    #: Écoutes par heure locale (0-23), par jour de la semaine (lundi = 0), minutes par mois.
    hours: list[int] = field(default_factory=lambda: [0] * 24)
    weekdays: list[int] = field(default_factory=lambda: [0] * 7)
    months: list[int] = field(default_factory=lambda: [0] * 12)
    days: list[Day] = field(default_factory=list)
    top_day: Day | None = None
    #: Plus longue suite de jours consécutifs avec au moins une écoute.
    streak: int = 0
    #: Tempo moyen pondéré par les écoutes (morceaux analysés seulement).
    bpm: float | None = None
    fastest: TempoTrack | None = None
    slowest: TempoTrack | None = None
    #: Écoutes par tonalité Camelot (« 8A »), de la plus écoutée à la moins écoutée.
    keys: list[tuple[str, int]] = field(default_factory=list)
    #: Part des écoutes en mineur, parmi celles dont la tonalité est connue (0-1).
    minor_share: float | None = None
    first_track_id: int | None = None
    first_played: datetime | None = None
    #: Part des écoutes entre 22 h et 4 h / entre 5 h et 10 h (écoutes situées dans la journée).
    night_share: float | None = None
    morning_share: float | None = None


def _tempo(listen: Listen) -> TempoTrack:
    return TempoTrack(listen.track_id, listen.title, listen.artist, round(listen.bpm or 0, 1))


def longest_streak(days: Iterable[date]) -> int:
    ordered = sorted(set(days))
    best = run = 0
    previous: date | None = None
    for day in ordered:
        run = run + 1 if previous and day - previous == timedelta(days=1) else 1
        best = max(best, run)
        previous = day
    return best


def rank_tracks(listens: list[Listen]) -> list[TrackStat]:
    """Du plus écouté au moins écouté (ex æquo : le plus récent d'abord)."""
    plays: Counter[int] = Counter()
    last: dict[int, datetime] = {}
    for x in listens:
        plays[x.track_id] += x.plays
        last[x.track_id] = max(last.get(x.track_id, x.played_at), x.played_at)
    ranked = sorted(plays, key=lambda tid: (-plays[tid], -last[tid].timestamp()))
    return [TrackStat(tid, plays[tid]) for tid in ranked]


def compute(year: int, listens: list[Listen], names: dict[str, str] | None = None) -> Wrapped:
    """`listens` : toutes les écoutes du compte (toutes années : il faut savoir quels artistes
    sont nouveaux). `names` : nom propre d'un artiste par clé normalisée, s'il est connu."""
    names = names or {}
    first_seen: dict[str, int] = {}
    for listen in listens:
        first_seen[listen.artist_key] = min(first_seen.get(listen.artist_key, 9999), listen.year)

    mine = [x for x in listens if x.year == year]
    out = Wrapped(year=year)
    if not mine:
        return out

    out.plays = sum(x.plays for x in mine)
    out.minutes = round(sum(x.minutes for x in mine))
    out.tracks = len({x.track_id for x in mine})
    artist_keys = {x.artist_key for x in mine}
    out.artists = len(artist_keys)
    out.new_artists = sum(1 for key in artist_keys if first_seen.get(key) == year)
    dates = [(x.local or x.played_at).date() for x in mine]
    out.since, out.until = min(dates), max(dates)

    by_artist: dict[str, list[Listen]] = defaultdict(list)
    for x in mine:
        by_artist[x.artist_key].append(x)
    artists = [
        ArtistStat(
            key=key,
            name=names.get(key) or Counter(x.artist for x in rows).most_common(1)[0][0],
            plays=sum(x.plays for x in rows),
            minutes=round(sum(x.minutes for x in rows)),
        )
        for key, rows in by_artist.items()
    ]
    artists.sort(key=lambda a: (-a.plays, -a.minutes, a.name))
    out.top_artists = artists[:TOP_SIZE]

    out.top_tracks = rank_tracks(mine)[:TOP_SIZE]

    timed = [x for x in mine if x.local is not None]
    day_minutes: Counter[date] = Counter()
    for x in timed:
        assert x.local is not None
        out.hours[x.local.hour] += x.plays
        out.weekdays[x.local.weekday()] += x.plays
        out.months[x.local.month - 1] += round(x.minutes)
        day_minutes[x.local.date()] += round(x.minutes)
    out.days = [Day(d, m) for d, m in sorted(day_minutes.items())]
    if out.days:
        out.top_day = max(out.days, key=lambda d: (d.minutes, d.date))
    out.streak = longest_streak(day_minutes)
    in_day = sum(out.hours)
    if in_day:
        out.night_share = sum(out.hours[h] for h in NIGHT_HOURS) / in_day
        out.morning_share = sum(out.hours[h] for h in MORNING_HOURS) / in_day
    if timed:
        first = min(timed, key=lambda x: x.played_at)
        out.first_track_id, out.first_played = first.track_id, first.local

    analysed = [x for x in mine if x.bpm]
    weight = sum(x.plays for x in analysed)
    if weight:
        out.bpm = round(sum((x.bpm or 0) * x.plays for x in analysed) / weight, 1)
        out.fastest = _tempo(max(analysed, key=lambda x: (x.bpm or 0, x.plays)))
        out.slowest = _tempo(min(analysed, key=lambda x: (x.bpm or 0, -x.plays)))

    keys: Counter[str] = Counter()
    for x in mine:
        if x.camelot:
            keys[x.camelot] += x.plays
    out.keys = sorted(keys.items(), key=lambda kv: (-kv[1], kv[0]))
    known = sum(keys.values())
    if known:
        out.minor_share = sum(n for k, n in keys.items() if k.endswith("A")) / known
    return out
