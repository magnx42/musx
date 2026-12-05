"""Planificateur de transitions automix : fonction pure, déterministe, sérialisable.

Entrées : les analyses JSON de A (en cours) et B (suivant) + les réglages. Sortie : un plan JSON
que le client exécute à la lettre (moteur Web Audio). Aucune décision musicale côté client.

Temps : `a_start` / `b_start` sont des positions dans les fichiers ; les automations sont datées
en secondes **réelles** depuis le début de la transition.
"""

from __future__ import annotations

import itertools
from dataclasses import asdict, dataclass, field
from typing import Any, Literal

from musix.analysis.harmony import HARMONIC_SCORE, compatibility

PLAN_VERSION = 3  # v2 : sortie / entrée selon l'énergie ; v3 : tempo et grille locaux
MAX_TEMPO_ADJUST = 0.08  # ±8 % au maximum
LOW_CUT_DB = -26.0
TransitionType = Literal["bass_swap", "filter_fade", "echo_out", "equal_power"]


@dataclass(frozen=True)
class MixSettings:
    max_transition_seconds: float = 12.0
    crossfade_seconds: float = 6.0
    #: 0 = transitions sobres, 1 = effets marqués (filtres, écho, creux d'EQ).
    intensity: float = 0.6
    #: Le lecteur sait changer la vitesse sans changer la hauteur (faux sur la télé, D-055) :
    #: sinon, pas de beatmatch entre tempos différents (echo out).
    time_stretch: bool = True


#: Sans time-stretch, écart de tempo toléré pour un mix beatmatché à vitesse 1 (0,15 % : moins de
#: 50 ms de dérive sur 30 s de chevauchement).
NO_STRETCH_TOLERANCE = 0.0015


@dataclass
class Automation:
    """Points (temps réel depuis le début de la transition, valeur) d'un paramètre de deck.
    `gain` : 0..1 ; `low`/`mid`/`high` : dB ; `highpass`/`lowpass` : Hz ; `echo` : envoi 0..1."""

    param: str
    points: list[tuple[float, float]]
    curve: Literal["linear", "exponential", "equal_power_in", "equal_power_out"] = "linear"


@dataclass
class Plan:
    version: int
    type: TransitionType
    beatmatch: bool
    #: Vitesse de lecture de B pendant le chevauchement (1 = tempo d'origine).
    tempo_ratio: float
    #: Après la transition, B revient à son tempo d'origine sur ce nombre de mesures (0 = jamais).
    tempo_return_bars: int
    a_start: float
    b_start: float
    duration: float
    bars: int
    #: Durée d'une mesure de A (s), utile au client pour l'écho et la correction de phase.
    bar_seconds: float
    harmonic: str
    #: Nombre de beats de A par beat de B (2 : B au demi-tempo de A, 0.5 : au double).
    beat_multiple: float = 1.0
    #: Beats de A et de B autour du chevauchement : la correction de phase suit la grille réelle
    #: (un batteur qui accélère est suivi), pas un tempo supposé constant.
    a_beats: list[float] = field(default_factory=list)
    b_beats: list[float] = field(default_factory=list)
    automation_a: list[Automation] = field(default_factory=list)
    automation_b: list[Automation] = field(default_factory=list)
    reasons: list[str] = field(default_factory=list)

    def to_json(self) -> dict[str, Any]:
        return asdict(self)


# --- Tempo -------------------------------------------------------------------------------------


def tempo_match(bpm_a: float, bpm_b: float) -> tuple[float, float] | None:
    """(rapport de vitesse à appliquer à B, multiple de B) si un beatmatch est possible.

    Le multiple gère le demi/double tempo : B à 87 BPM sous A à 174 BPM se cale avec un
    multiple 2 (un temps de B pour deux temps de A), sans le passer à 174.
    """
    if bpm_a <= 0 or bpm_b <= 0:
        return None
    best: tuple[float, float] | None = None
    for multiple in (1.0, 2.0, 0.5):
        ratio = bpm_a / (bpm_b * multiple)
        if abs(ratio - 1) <= MAX_TEMPO_ADJUST and (
            best is None or abs(ratio - 1) < abs(best[0] - 1)
        ):
            best = (ratio, multiple)
    return best


# --- Grille locale ----------------------------------------------------------------------------
# Le mix se joue sur quelques mesures : c'est la grille LÀ qui compte, pas le tempo moyen.
# Mesuré au banc : l'intro de « Back in Black » est à 90,6 BPM (94,1 en moyenne) : B dérivait de
# 9 ms/s, au-delà de ce que la correction de phase rattrape ; l'outro de « Blinding Lights » n'a
# plus de batterie et sa grille y part à 186 BPM : B glissait d'un temps entier.

#: Écart maximal entre le tempo de la fenêtre et celui du morceau : au-delà, la grille ne suit plus
#: le morceau à cet endroit (passage sans batterie, autre pulsation détectée).
MAX_LOCAL_TEMPO_DEVIATION = 0.06
#: Écart maximal d'un intervalle entre beats à la médiane de la fenêtre (grille régulière).
MAX_BEAT_JITTER = 0.08


def local_period(beats: list[float], start: float, end: float) -> float | None:
    """Période médiane (s) des beats entre `start` et `end` ; None si la fenêtre est trop courte
    ou si la grille y est irrégulière (un intervalle s'écarte de plus de 8 % de la médiane)."""
    inside = [t for t in beats if start - 1e-6 <= t <= end + 1e-6]
    if len(inside) < 4:
        return None
    gaps = sorted(b - a for a, b in itertools.pairwise(inside))
    period = gaps[len(gaps) // 2]
    if period <= 0 or any(abs(g - period) > MAX_BEAT_JITTER * period for g in gaps):
        return None
    return period


def steady_period(analysis: dict[str, Any], start: float, end: float) -> float | None:
    """Période locale si la grille est fiable sur [start, end] : régulière et proche du tempo du
    morceau (sinon elle ne suit plus la musique à cet endroit)."""
    period = local_period(analysis.get("beats", []), start, end)
    bpm = float(analysis.get("bpm") or 0)
    if period is None or bpm <= 0:
        return None
    if abs(60.0 / bpm / period - 1) > MAX_LOCAL_TEMPO_DEVIATION:
        return None
    return period


# --- Points d'entrée / sortie ------------------------------------------------------------------


def _bar_index(downbeats: list[float], t: float) -> int:
    return min(range(len(downbeats)), key=lambda i: abs(downbeats[i] - t)) if downbeats else 0


def _section_at(analysis: dict[str, Any], bar: int) -> str:
    for s in analysis.get("sections", []):
        if s["start_bar"] <= bar < s["end_bar"]:
            return str(s["label"])
    return "unknown"


# Énergie par mesure normalisée sur 30 dB (1 = mesure la plus forte).
# Sans recouvrement rythmique (echo out, fondu), A finit seul : on veut qu'il soit encore plein
# (≤ 10 dB sous sa médiane). En mix beatmatché, B recouvre une outro DJ plus calme : seul un vrai
# fondu de fin (> 20 dB sous la médiane) est exclu.
QUIET_DB_ALONE = 10.0
QUIET_DB_OVERLAP = 20.0
MAX_INTRO_SKIP_S = 20.0


def _loud_bars(
    analysis: dict[str, Any], quiet_db: float = QUIET_DB_ALONE
) -> tuple[int, int] | None:
    """(première, dernière) mesure « audible » : à moins de `quiet_db` sous la mesure médiane.
    Au-delà, c'est un fondu de fin ou une intro quasi muette (décompte, souffle)."""
    energy: list[float] = analysis.get("bars", {}).get("energy", [])
    if len(energy) < 8:
        return None
    floor = sorted(energy)[len(energy) // 2] - quiet_db / 30.0
    loud = [i for i, e in enumerate(energy) if e >= floor]
    return (loud[0], loud[-1]) if loud else None


def _useful_end(
    analysis: dict[str, Any], trim_end: float | None, quiet_db: float = QUIET_DB_ALONE
) -> float:
    """Fin utilisable de A : avant le silence final ET avant son fondu de fin (mesuré au banc :
    une sortie dans le fondu de « Back in Black » laissait 1,35 s de quasi-silence)."""
    end = float(trim_end if trim_end is not None else analysis["duration"])
    loud = _loud_bars(analysis, quiet_db)
    downbeats: list[float] = analysis.get("downbeats", [])
    if loud and downbeats:
        end = min(end, _bar_end_time(downbeats, loud[1] + 1))
    return end


def _entry_time(analysis: dict[str, Any] | None, trim_start: float) -> float:
    """Entrée de B sans enchaînement rythmique (echo out, fondu) : sur le premier temps audible,
    en sautant une intro quasi muette si elle est courte (une longue intro calme fait partie du
    morceau : on la garde). Mesuré au banc : le décompte au charleston de « Back in Black »
    creusait le niveau de 10 dB."""
    if analysis is None or not analysis.get("downbeats"):
        return trim_start
    downbeats: list[float] = analysis["downbeats"]
    loud = _loud_bars(analysis)
    first = float(downbeats[0])
    if loud and downbeats[loud[0]] - first <= MAX_INTRO_SKIP_S:
        first = float(downbeats[loud[0]])
    return max(trim_start, first)


def _clean_exits(
    analysis: dict[str, Any], bars: int, useful_end: float, *, steady: bool = False
) -> list[int]:
    """Débuts de phrase où la transition peut démarrer proprement : hors drop, dans le dernier
    tiers du morceau, avec assez de musique après pour toute sa durée. `steady` : la grille doit
    aussi être fiable sur toute la fenêtre (beatmatch)."""
    downbeats: list[float] = analysis["downbeats"]
    n = len(downbeats)
    candidates = sorted(
        {c["bar"] for c in analysis["cues"]["exits"]}
        | {_bar_index(downbeats, t) for t in analysis["phrases"]["8"]}
    )
    return [
        b
        for b in candidates
        if b + bars <= n
        and _bar_end_time(downbeats, b + bars) <= useful_end + 0.5
        and _section_at(analysis, b) != "drop"
        and b >= 0.6 * n
        and (
            not steady
            or steady_period(analysis, downbeats[b], _bar_end_time(downbeats, b + bars)) is not None
        )
    ]


def choose_exit(analysis: dict[str, Any], bars: int, useful_end: float) -> tuple[int, int]:
    """(mesure de sortie, nombre de mesures). On raccourcit la transition (16 → 8 → 4) plutôt que
    de démarrer dans un drop ; en dernier recours, la dernière mesure où elle tient."""
    length = bars
    while length >= 4:
        clean = _clean_exits(analysis, length, useful_end)
        if clean:
            return max(clean), length  # le plus tard possible : on profite du morceau en cours
        length //= 2
    downbeats: list[float] = analysis["downbeats"]
    n = len(downbeats)
    last_fit = next(
        (i for i in range(n - 1, -1, -1) if i + bars <= n and downbeats[i] < useful_end), 0
    )
    return last_fit, bars


# --- Choix adaptatif (sortie de A, entrée de B) ----------------------------------------------
# Énergies par mesure normalisées 0..1 (30 dB). Un DJ sort de A quand il retombe (break,
# outro qui se calme) et fait arriver B sur son moment fort.
SCORE_DIP = 1.0  # A baisse au point de sortie
SCORE_RISE = 1.0  # B monte quand A disparaît
SCORE_B_AFTER = 0.5  # B est plein juste après la transition
SCORE_CLASH = 1.0  # deux passages très chargés superposés
SCORE_LATE = 0.5  # à qualité égale, sortir tard (ne pas couper A trop tôt)
SCORE_SKIP = 0.1  # entrer loin dans l'intro de B
CLASH_THRESHOLD = 1.4
#: Montée de B à partir de laquelle l'échange des basses se cale sur son décollage.
DROP_SWAP_RISE = 0.15


@dataclass(frozen=True)
class Choice:
    exit_bar: int
    entry_bar: int
    bars: int
    dip: float = 0.0
    rise: float = 0.0
    #: Vitesse de B mesurée sur les grilles des deux fenêtres (None : grilles non vérifiées).
    local_ratio: float | None = None


def _intro_end(analysis: dict[str, Any]) -> int:
    """Fin de l'intro de B (en mesures) : on n'entre jamais plus loin (pas de couplet sauté)."""
    n = len(analysis["downbeats"])
    for s in analysis.get("sections", []):
        if s["label"] != "intro":
            return int(min(s["start_bar"], 0.35 * n))
    return int(min(16, 0.35 * n))


def _entry_candidates(analysis: dict[str, Any], b_bars: int) -> list[int]:
    n = len(analysis["downbeats"])
    limit = _intro_end(analysis)
    starts = {0} | {
        _bar_index(analysis["downbeats"], t) for t in analysis.get("phrases", {}).get("8", [])
    }
    return sorted(k for k in starts if k <= limit and k + b_bars < n)


def _score(
    a: dict[str, Any], b: dict[str, Any], exit_bar: int, entry_bar: int, bars: int, b_bars: int
) -> tuple[float, float, float]:
    ea: list[float] = a["bars"]["energy"]
    eb: list[float] = b["bars"]["energy"]
    a_before = _mean(ea, exit_bar - 8, exit_bar)
    a_during = _mean(ea, exit_bar, exit_bar + bars)
    b_during = _mean(eb, entry_bar, entry_bar + b_bars)
    b_after = _mean(eb, entry_bar + b_bars, entry_bar + b_bars + 8)
    dip = max(0.0, a_before - a_during)
    rise = max(0.0, b_after - b_during)
    clash = max(0.0, a_during + b_during - CLASH_THRESHOLD)
    late = exit_bar / max(1, len(ea))
    skip = entry_bar / max(1, _intro_end(b))
    score = (
        SCORE_DIP * dip
        + SCORE_RISE * rise
        + SCORE_B_AFTER * b_after
        - SCORE_CLASH * clash
        + SCORE_LATE * late
        - SCORE_SKIP * skip
    )
    return score, dip, rise


def _local_ratio(
    a: dict[str, Any], b: dict[str, Any], choice: tuple[int, int, int, int], multiple: float
) -> float | None:
    """Vitesse de B qui cale sa grille sur celle de A dans les deux fenêtres du mix ; None si
    l'une des deux grilles n'y est pas fiable ou si l'écart dépasse ±8 %.
    `choice` : (mesure de sortie, mesure d'entrée, mesures de A, mesures de B)."""
    exit_bar, entry_bar, bars, b_bars = choice
    da: list[float] = a["downbeats"]
    db: list[float] = b["downbeats"]
    pa = steady_period(a, da[exit_bar], _bar_end_time(da, exit_bar + bars))
    pb = steady_period(b, db[entry_bar], _bar_end_time(db, entry_bar + b_bars))
    if pa is None or pb is None:
        return None
    ratio = pb / (pa * multiple)
    return ratio if abs(ratio - 1) <= MAX_TEMPO_ADJUST else None


def choose_pair(
    a: dict[str, Any],
    b: dict[str, Any],
    bars: int,
    useful_end: float,
    multiple: float = 1.0,
    *,
    steady: bool = False,
) -> Choice:
    """Meilleure combinaison (sortie de A, entrée de B) parmi les débuts de phrase propres de A
    et les débuts de phrase de l'intro de B ; durée raccourcie (16 → 8 → 4) plutôt que de
    démarrer dans un drop. Déterministe : égalités départagées par la sortie la plus tardive.
    `steady` (beatmatch) : seulement des fenêtres où les deux grilles sont fiables et où le
    tempo local reste conciliable (±8 %)."""
    length = bars
    while length >= 4:
        exits = _clean_exits(a, length, useful_end, steady=steady)
        if exits:
            b_bars = max(1, round(length / multiple))
            best: tuple[float, int, int, float, float, float | None] | None = None
            for e in exits:
                for k in _entry_candidates(b, b_bars) or [0]:
                    ratio = _local_ratio(a, b, (e, k, length, b_bars), multiple) if steady else None
                    if steady and ratio is None:
                        continue
                    score, dip, rise = _score(a, b, e, k, length, b_bars)
                    key = (round(score, 6), e, -k, dip, rise, ratio)
                    if best is None or key[:3] > best[:3]:
                        best = key
            if best is not None:
                _, e, neg_k, dip, rise, ratio = best
                return Choice(e, -neg_k, length, dip, rise, ratio)
        length //= 2
    if steady:
        raise NoSteadyWindowError
    exit_bar, length = choose_exit(a, bars, useful_end)
    return Choice(exit_bar, choose_entry_bar(b), length)


class NoSteadyWindowError(Exception):
    """Aucune fenêtre où les deux grilles sont fiables : pas de beatmatch possible."""


def choose_exit_bar(analysis: dict[str, Any], bars: int, useful_end: float) -> int:
    return choose_exit(analysis, bars, useful_end)[0]


def _bar_end_time(downbeats: list[float], bar: int) -> float:
    if bar < len(downbeats):
        return downbeats[bar]
    if len(downbeats) < 2:
        return downbeats[-1] if downbeats else 0.0
    return downbeats[-1] + (bar - len(downbeats) + 1) * (downbeats[-1] - downbeats[-2])


def choose_entry_bar(_analysis: dict[str, Any]) -> int:
    """B entre sur le premier temps de sa grille : son intro se superpose à la sortie de A, et
    son premier temps fort tombe quand A s'efface. (Point d'extension : entrer plus tard quand
    l'intro est trop longue pour la transition.)"""
    return 0


def _bars_by_harmony(harmonic_score: float) -> int:
    if harmonic_score >= 0.85:
        return 16
    if harmonic_score >= 0.6:
        return 8
    return 4  # tonalités qui clashent : chevauchement court


def _fit_bars(bars: int, bar_seconds: float, max_seconds: float) -> int:
    while bars > 2 and bars * bar_seconds > max_seconds:
        bars //= 2
    return bars


def _mean(values: list[float], start: int, end: int) -> float:
    window = values[max(0, start) : max(start + 1, end)]
    return sum(window) / len(window) if window else 0.0


# --- Plan --------------------------------------------------------------------------------------


def plan_transition(
    a: dict[str, Any] | None,
    b: dict[str, Any] | None,
    *,
    a_trim_end: float | None,
    a_duration: float,
    b_trim_start: float,
    settings: MixSettings,
) -> Plan:
    reasons: list[str] = []
    if a is None or b is None or not a.get("mixable") or not b.get("mixable"):
        reasons.append("analyse absente ou beat non fiable : fondu à puissance constante")
        a_end = (
            _useful_end(a, a_trim_end)
            if a is not None
            else (a_trim_end if a_trim_end is not None else a_duration)
        )
        return _equal_power(a_end, a_duration, _entry_time(b, b_trim_start), settings, reasons)

    harmonic = compatibility(a.get("camelot"), b.get("camelot"))
    h_score = HARMONIC_SCORE[harmonic]
    match = tempo_match(float(a["bpm"]), float(b["bpm"]))
    bar_a = 4 * 60.0 / float(a["bpm"])
    if match is None:
        reasons.append(f"tempos trop éloignés ({a['bpm']} / {b['bpm']} BPM) : echo out")
        return _echo_out(a, b, _useful_end(a, a_trim_end), bar_a, harmonic, reasons, b_trim_start)
    useful_end = _useful_end(a, a_trim_end, QUIET_DB_OVERLAP)

    ratio, multiple = match
    bars = _fit_bars(_bars_by_harmony(h_score), bar_a, settings.max_transition_seconds)
    if multiple != 1:
        reasons.append(f"demi/double tempo (B fois {multiple:g})")

    try:
        choice = choose_pair(a, b, bars, useful_end, multiple, steady=True)
        # Pas deux voix principales longtemps : médiums chargés des deux côtés → plus court.
        a_mid = _mean(a["bars"]["mid"], choice.exit_bar, choice.exit_bar + choice.bars)
        b_mid = _mean(b["bars"]["mid"], choice.entry_bar, choice.entry_bar + choice.bars)
        if a_mid > 0.75 and b_mid > 0.75 and choice.bars > 4:
            reasons.append("deux parties chargées en médiums (voix) : chevauchement raccourci")
            choice = choose_pair(a, b, max(4, choice.bars // 2), useful_end, multiple, steady=True)
    except NoSteadyWindowError:
        reasons.append("grilles non fiables là où le mix tomberait : echo out")
        return _echo_out(a, b, _useful_end(a, a_trim_end), bar_a, harmonic, reasons, b_trim_start)
    exit_bar, entry_bar, bars = choice.exit_bar, choice.entry_bar, choice.bars
    if choice.local_ratio is not None:
        ratio = choice.local_ratio
    if not settings.time_stretch and abs(ratio - 1) > NO_STRETCH_TOLERANCE:
        reasons.append("lecteur sans time-stretch (télé) et tempos différents : echo out")
        return _echo_out(a, b, _useful_end(a, a_trim_end), bar_a, harmonic, reasons, b_trim_start)
    reasons.insert(
        0, f"harmonie {a.get('camelot')} → {b.get('camelot')} : {harmonic}, {bars} mesures"
    )
    if choice.dip >= 0.1:
        reasons.append(f"sortie quand A redescend (-{choice.dip * 30:.0f} dB)")
    if choice.rise >= 0.1:
        reasons.append(f"B décolle à la fin de la transition (+{choice.rise * 30:.0f} dB)")
    if entry_bar > 0:
        reasons.append(f"B entre mesure {entry_bar + 1} de son intro")

    a_energy = _mean(a["bars"]["energy"], exit_bar, exit_bar + bars)
    b_energy = _mean(b["bars"]["energy"], entry_bar, entry_bar + bars)
    duration = bars * bar_a
    a_start = float(a["downbeats"][exit_bar])
    b_start = float(b["downbeats"][entry_bar]) if b["downbeats"] else b_trim_start

    kind: TransitionType
    if b_energy < a_energy - 0.2 or h_score < 0.6:
        kind = "filter_fade"
        reasons.append("l'énergie baisse ou les tonalités s'opposent : fondu filtré")
    else:
        kind = "bass_swap"
    # B décolle à la fin : les basses s'échangent une mesure avant son moment fort (« sur le
    # drop »), au lieu du milieu de la transition.
    drop_swap = kind == "bass_swap" and choice.rise >= DROP_SWAP_RISE and bars >= 4
    if drop_swap:
        reasons.append("échange des basses calé sur le décollage de B")
    automation_a, automation_b = (
        _bass_swap(duration, bar_a, settings, swap_at=duration - bar_a if drop_swap else None)
        if kind == "bass_swap"
        else _filter_fade(duration, settings)
    )
    margin = 2 * bar_a
    a_window = (a_start - margin, a_start + duration + margin)
    b_window = (b_start - margin * ratio, b_start + (duration + margin) * ratio)
    return Plan(
        version=PLAN_VERSION,
        type=kind,
        beatmatch=True,
        tempo_ratio=round(ratio, 5),
        tempo_return_bars=8 if abs(ratio - 1) > 0.002 else 0,
        a_start=round(a_start, 4),
        b_start=round(b_start, 4),
        duration=round(duration, 4),
        bars=bars,
        bar_seconds=round(bar_a, 5),
        harmonic=harmonic,
        beat_multiple=multiple,
        a_beats=[round(t, 4) for t in a["beats"] if a_window[0] <= t <= a_window[1]],
        b_beats=[round(t, 4) for t in b["beats"] if b_window[0] <= t <= b_window[1]],
        automation_a=automation_a,
        automation_b=automation_b,
        reasons=reasons,
    )


def _bass_swap(
    duration: float, bar: float, settings: MixSettings, swap_at: float | None = None
) -> tuple[list[Automation], list[Automation]]:
    """B entre sans graves ; les graves s'échangent d'un coup sur un premier temps (une seule
    ligne de basse à la fois) : la mesure du milieu, ou `swap_at` ; A s'efface ensuite."""
    swap = swap_at if swap_at is not None else round(duration / 2 / bar) * bar
    beat = bar / 4
    mid_dip = -6.0 * settings.intensity
    a = [
        Automation("low", [(0.0, 0.0), (swap - 0.01, 0.0), (swap + beat / 4, LOW_CUT_DB)]),
        Automation("gain", [(swap, 1.0), (duration, 0.0)], "equal_power_out"),
    ]
    b = [
        Automation("gain", [(0.0, 0.0), (swap, 1.0)], "equal_power_in"),
        Automation("low", [(0.0, LOW_CUT_DB), (swap - 0.01, LOW_CUT_DB), (swap + beat / 4, 0.0)]),
        Automation("mid", [(0.0, mid_dip), (swap, mid_dip), (duration, 0.0)]),
    ]
    return a, b


def _filter_fade(
    duration: float, settings: MixSettings
) -> tuple[list[Automation], list[Automation]]:
    """A s'éteint en passe-haut progressif ; B s'ouvre depuis un passe-bas. A reste à plein
    volume le premier quart (B, encore étouffé, ne compense pas sa baisse : mesuré au banc, creux
    de 2 à 3 dB quand A baissait dès le début) ; B est ouvert aux 60 %."""
    top = 600 + 1400 * settings.intensity
    a = [
        Automation("highpass", [(0.0, 20.0), (duration, top)], "exponential"),
        Automation(
            "gain", [(0.0, 1.0), (duration * 0.25, 1.0), (duration, 0.0)], "equal_power_out"
        ),
    ]
    b = [
        Automation("lowpass", [(0.0, 350.0), (duration * 0.6, 20000.0)], "exponential"),
        Automation("gain", [(0.0, 0.0), (duration * 0.6, 1.0)], "equal_power_in"),
    ]
    return a, b


def _echo_out(
    a: dict[str, Any],
    b: dict[str, Any],
    useful_end: float,
    bar_a: float,
    harmonic: str,
    reasons: list[str],
    b_trim_start: float = 0.0,
) -> Plan:
    """Tempos inconciliables : A part en écho calé sur son tempo, B entre seul sur un premier temps
    une mesure plus tard (pas de superposition rythmique)."""
    exit_bar = choose_exit_bar(a, 2, useful_end)
    a_start = float(a["downbeats"][exit_bar])
    duration = 2 * bar_a
    beat = bar_a / 4
    automation_a = [
        Automation("echo", [(0.0, 0.0), (bar_a - beat, 0.55), (bar_a, 0.55), (duration, 0.0)]),
        Automation("gain", [(0.0, 1.0), (bar_a - 0.05, 1.0), (bar_a, 0.0)]),
        # Passe-haut sur le dernier temps seulement : A reste plein jusqu'à la coupure (mesuré au
        # banc : un passe-haut à 400 Hz sur toute la mesure creusait le niveau de 4 à 6 dB).
        Automation("highpass", [(0.0, 20.0), (bar_a - beat, 20.0), (bar_a, 250.0)], "exponential"),
    ]
    entry = _echo_entry(a, b, exit_bar, b_trim_start)
    if entry > _entry_time(b, b_trim_start) + 0.01:
        reasons.append("B tombe sur une phrase de son intro au niveau de A (drop)")
    # B monte sur le dernier demi-temps avant la coupure de A : plein volume sur son premier
    # temps, pas de trou (mesuré : creux de 1,9 dB quand B montait après la coupure).
    automation_b = [Automation("gain", [(0.0, 0.0), (bar_a - beat / 2, 0.0), (bar_a, 1.0)])]
    return Plan(
        version=PLAN_VERSION,
        type="echo_out",
        beatmatch=False,
        tempo_ratio=1.0,
        tempo_return_bars=0,
        a_start=round(a_start, 4),
        # B devient audible une mesure après le début de l'écho : on recule son point d'entrée
        # d'autant. Négatif = B démarre après T0 (son premier temps arrive avant une mesure de A) ;
        # le client retarde alors son départ. Avant : borné à 0, B entrait au milieu d'une mesure.
        b_start=round(entry - bar_a, 4),
        duration=round(duration, 4),
        bars=2,
        bar_seconds=round(bar_a, 5),
        harmonic=harmonic,
        automation_a=automation_a,
        automation_b=automation_b,
        reasons=reasons,
    )


#: Une entrée d'echo out ne saute jamais plus loin que ça dans B (au-delà, c'est le morceau).
MAX_ECHO_ENTRY_S = 20.0
#: B doit arriver à moins de ~3 dB (énergie relative au maximum du morceau) du niveau de A.
ECHO_LEVEL_MARGIN = 0.1


def _echo_entry(a: dict[str, Any], b: dict[str, Any], exit_bar: int, b_trim_start: float) -> float:
    """Où B tombe après l'écho de A : son premier temps audible, ou, si celui-ci est nettement
    plus calme que la fin de A, le premier début de phrase de son intro (≤ 20 s) qui arrive au
    niveau de A — un DJ lâche B « sur le temps fort », pas dans un creux (mesuré au banc : creux
    de 2 à 6 dB quand B entrait dans une intro clairsemée)."""
    first = _entry_time(b, b_trim_start)
    ea: list[float] = a.get("bars", {}).get("energy", [])
    eb: list[float] = b.get("bars", {}).get("energy", [])
    downbeats: list[float] = b.get("downbeats", [])
    if not ea or not eb or not downbeats:
        return first
    a_level = _mean(ea, exit_bar - 2, exit_bar)

    def level(bar: int) -> float:
        return _mean(eb, bar, bar + 4)

    start_bar = _bar_index(downbeats, first)
    if level(start_bar) >= a_level - ECHO_LEVEL_MARGIN:
        return first
    limit = min(_intro_end(b), len(downbeats) - 1)
    phrases = sorted({_bar_index(downbeats, t) for t in b.get("phrases", {}).get("8", [])})
    for bar in phrases:
        t = float(downbeats[bar])
        if bar <= start_bar or bar > limit or t - first > MAX_ECHO_ENTRY_S:
            continue
        if level(bar) >= a_level - ECHO_LEVEL_MARGIN:
            return max(t, b_trim_start)
    return first


def _equal_power(
    a_end: float, a_duration: float, b_start: float, settings: MixSettings, reasons: list[str]
) -> Plan:
    useful = min(a_end, a_duration)
    duration = max(
        0.05, min(settings.crossfade_seconds, settings.max_transition_seconds, useful / 3)
    )
    return Plan(
        version=PLAN_VERSION,
        type="equal_power",
        beatmatch=False,
        tempo_ratio=1.0,
        tempo_return_bars=0,
        a_start=round(max(0.0, useful - duration), 4),
        b_start=round(b_start, 4),
        duration=round(duration, 4),
        bars=0,
        bar_seconds=0.0,
        harmonic="unknown",
        automation_a=[Automation("gain", [(0.0, 1.0), (duration, 0.0)], "equal_power_out")],
        automation_b=[Automation("gain", [(0.0, 0.0), (duration, 1.0)], "equal_power_in")],
        reasons=reasons,
    )
