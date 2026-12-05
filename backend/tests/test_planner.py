"""Planificateur automix : tous les cas de la spec, sur des analyses synthétiques."""

from __future__ import annotations

import json
from typing import Any

import pytest

from musix.automix.planner import MixSettings, Plan, choose_pair, plan_transition, tempo_match


def analysis(
    bpm: float,
    bars: int = 96,
    camelot: str = "8A",
    *,
    mixable: bool = True,
    drop_bars: tuple[int, int] | None = None,
    mid: float = 0.5,
    energy_end: float = 0.4,
) -> dict[str, Any]:
    """Analyse factice : grille régulière, intro 16 mesures, outro sur les 16 dernières."""
    bar = 4 * 60 / bpm
    downbeats = [0.2 + i * bar for i in range(bars)]
    beats = [0.2 + i * bar / 4 for i in range(bars * 4)]
    energy = [0.3] * 16 + [0.9] * (bars - 32) + [energy_end] * 16
    sections = [
        {"label": "intro", "start_bar": 0, "end_bar": 16},
        {"label": "drop", "start_bar": 16, "end_bar": bars - 16},
        {"label": "outro", "start_bar": bars - 16, "end_bar": bars},
    ]
    if drop_bars:
        sections = [
            {"label": "intro", "start_bar": 0, "end_bar": 16},
            {"label": "verse", "start_bar": 16, "end_bar": drop_bars[0]},
            {"label": "drop", "start_bar": drop_bars[0], "end_bar": drop_bars[1]},
            {"label": "outro", "start_bar": drop_bars[1], "end_bar": bars},
        ]
    return {
        "version": 1,
        "duration": downbeats[-1] + bar,
        "bpm": bpm,
        "mixable": mixable,
        "camelot": camelot,
        "beats": beats,
        "downbeats": downbeats,
        "phrases": {"8": downbeats[::8], "16": downbeats[::16], "32": downbeats[::32]},
        "bars": {"energy": energy, "mid": [mid] * bars, "low": [0.8] * bars, "high": [0.5] * bars},
        "sections": sections,
        "cues": {
            "entries": [{"bar": 0, "kind": "start"}, {"bar": 16, "kind": "intro_end"}],
            "exits": [{"bar": sections[-1]["start_bar"], "kind": "outro_start"}],
        },
    }


SETTINGS = MixSettings(max_transition_seconds=40, crossfade_seconds=6, intensity=0.6)


def plan(a: dict[str, Any] | None, b: dict[str, Any] | None, **kw: Any) -> Plan:
    settings = kw.pop("settings", SETTINGS)
    a_duration = a["duration"] if a else 200.0
    return plan_transition(
        a, b, a_trim_end=None, a_duration=a_duration, b_trim_start=0.0, settings=settings
    )


def test_tempo_match_rules() -> None:
    assert tempo_match(124, 126) == pytest.approx((124 / 126, 1.0))
    ratio, multiple = tempo_match(174, 87) or (0, 0)
    assert (ratio, multiple) == pytest.approx((1.0, 2.0))
    ratio, multiple = tempo_match(87, 172) or (0, 0)
    assert multiple == 0.5
    assert ratio == pytest.approx(87 / 86)
    assert tempo_match(100, 140) is None  # +40 % : impossible sans dénaturer
    assert tempo_match(0, 120) is None


def test_close_bpm_bass_swap_beatmatched_on_phrase() -> None:
    a, b = analysis(124, camelot="8A"), analysis(126, camelot="9A")
    p = plan(a, b)
    assert p.type == "bass_swap"
    assert p.beatmatch
    assert p.tempo_ratio == pytest.approx(124 / 126, abs=1e-5)
    assert p.bars == 16  # tonalités voisines : transition longue
    # Départ sur un début de phrase de A, entrée sur le premier temps de B.
    assert p.a_start in [round(t, 4) for t in a["phrases"]["8"]]
    assert p.b_start == pytest.approx(b["downbeats"][0])
    # Les graves sont échangés sur un premier temps : une seule basse à la fois.
    low_a = next(x for x in p.automation_a if x.param == "low").points
    low_b = next(x for x in p.automation_b if x.param == "low").points
    swap_a, swap_b = low_a[1][0], low_b[1][0]
    assert swap_a == pytest.approx(swap_b)
    in_bars = (swap_a + 0.01) / p.bar_seconds
    assert in_bars == pytest.approx(round(in_bars), abs=1e-3)


def test_half_double_tempo_is_beatmatched() -> None:
    p = plan(analysis(174), analysis(87))
    assert p.beatmatch
    assert p.tempo_ratio == pytest.approx(1.0)
    assert any("demi/double" in r for r in p.reasons)


def test_far_tempos_use_echo_out() -> None:
    p = plan(analysis(100), analysis(140))
    assert p.type == "echo_out"
    assert not p.beatmatch
    assert p.tempo_ratio == 1.0
    assert any(x.param == "echo" for x in p.automation_a)


def test_harmonic_clash_short_and_filtered() -> None:
    p = plan(analysis(124, camelot="8A"), analysis(124, camelot="3B"))
    assert p.harmonic == "clash"
    assert p.bars == 4
    assert p.type == "filter_fade"


def test_no_beat_falls_back_to_equal_power() -> None:
    ballad = analysis(70, mixable=False)
    p = plan(analysis(124), ballad)
    assert p.type == "equal_power"
    assert not p.beatmatch
    assert p.duration == pytest.approx(6.0)
    assert plan(None, analysis(124)).type == "equal_power"


def test_very_short_track_keeps_short_fade() -> None:
    p = plan_transition(
        None, None, a_trim_end=9.0, a_duration=9.0, b_trim_start=0.0, settings=SETTINGS
    )
    assert p.duration == pytest.approx(3.0)
    assert p.a_start == pytest.approx(6.0)


def test_never_starts_during_a_drop() -> None:
    a = analysis(124, bars=96, drop_bars=(64, 88))
    p = plan(a, analysis(124))
    exit_bar = a["downbeats"].index(next(t for t in a["downbeats"] if round(t, 4) == p.a_start))
    assert not 64 <= exit_bar < 88
    # L'outro (8 mesures) est plus courte que la transition voulue : on raccourcit.
    assert exit_bar == 88
    assert p.bars == 8


def test_exit_is_in_last_part_and_fits_track() -> None:
    a = analysis(124)
    p = plan(a, analysis(124))
    assert p.a_start >= 0.6 * a["duration"]
    assert p.a_start + p.duration <= a["duration"] + 0.5


def test_respects_max_transition_seconds() -> None:
    p = plan(analysis(124), analysis(124), settings=MixSettings(max_transition_seconds=10))
    assert p.duration <= 10
    assert p.bars in (2, 4)


def test_two_vocals_shorten_overlap() -> None:
    p = plan(analysis(124, mid=0.9), analysis(124, mid=0.9))
    assert p.bars <= 8
    assert any("médiums" in r for r in p.reasons)


def test_energy_drop_uses_filter_fade() -> None:
    a = analysis(124, energy_end=0.9)
    b = analysis(124)  # intro calme (0.3)
    assert plan(a, b).type == "filter_fade"


def test_plan_is_deterministic_and_json_serializable() -> None:
    a, b = analysis(124), analysis(126, camelot="9A")
    first, second = plan(a, b).to_json(), plan(a, b).to_json()
    assert first == second
    assert json.loads(json.dumps(first)) == json.loads(json.dumps(second))


def test_plan_carries_beat_grids_for_phase_lock() -> None:
    a, b = analysis(124), analysis(126, camelot="9A")
    p = plan(a, b)
    assert p.beat_multiple == 1.0
    assert p.a_beats[0] <= p.a_start <= p.a_beats[-1]
    assert p.b_beats[0] <= p.b_start + 1e-6
    assert len(p.a_beats) >= p.bars * 4
    half = plan(analysis(174), analysis(87))
    assert half.beat_multiple == 2.0


def _fade_out(a: dict[str, Any], bars: int) -> dict[str, Any]:
    """Les `bars` dernières mesures de A plongent vers le silence (fondu de fin de master)."""
    energy = list(a["bars"]["energy"])
    n = len(energy)
    for i in range(bars):
        energy[n - bars + i] = 0.5 - 0.5 * (i + 1) / bars
    return {**a, "bars": {**a["bars"], "energy": energy}}


def _quiet_intro(b: dict[str, Any], bars: int) -> dict[str, Any]:
    energy = list(b["bars"]["energy"])
    energy[:bars] = [0.1] * bars  # -27 dB : décompte, souffle
    energy[bars:16] = [0.9] * (16 - bars)
    return {**b, "bars": {**b["bars"], "energy": energy}}


def test_echo_out_ends_before_the_fade_out_of_a() -> None:
    a = _fade_out(analysis(124), 12)
    p = plan(a, analysis(90))
    assert p.type == "echo_out"
    last_loud_end = a["downbeats"][len(a["downbeats"]) - 12]
    assert p.a_start + p.duration <= last_loud_end + 1e-6


def test_echo_out_skips_a_short_silent_intro_of_b() -> None:
    b = _quiet_intro(analysis(90), 2)
    p = plan(analysis(124), b)
    bar_a = 4 * 60 / 124
    # B devient audible une mesure après le début de l'écho, sur sa 3e mesure.
    assert p.b_start == pytest.approx(b["downbeats"][2] - bar_a, abs=1e-3)


def test_long_quiet_intro_is_kept() -> None:
    # 16 mesures à 90 BPM = 42 s : c'est le morceau, pas un décompte.
    b = analysis(90)
    b["bars"]["energy"][:16] = [0.1] * 16
    p = plan(analysis(124), b)
    assert p.b_start == pytest.approx(b["downbeats"][0] - 4 * 60 / 124, abs=1e-3)


def test_echo_out_b_lands_on_its_first_beat_even_at_the_very_start() -> None:
    # Premier temps de B à 0,2 s, une mesure de A = 1,94 s : B doit démarrer APRÈS T0 (b_start
    # négatif) pour que ce premier temps tombe pile à la coupure de A. Avant : borné à 0, B
    # devenait audible 1,9 s après son premier temps, au milieu d'une mesure.
    b = analysis(90)
    p = plan(analysis(124), b)
    bar_a = 4 * 60 / 124
    assert p.type == "echo_out"
    assert p.b_start == pytest.approx(b["downbeats"][0] - bar_a, abs=1e-3)
    assert p.b_start < 0


def test_echo_out_drops_b_on_a_phrase_at_the_level_of_a() -> None:
    # Intro de B plus légère (8 mesures à 0,6) puis pleine : B tombe sur sa phrase pleine (≤ 20 s),
    # pas dans le creux de son intro. Sa 9e mesure à 124 BPM arrive à 15,7 s.
    b = analysis(124)
    b["bars"]["energy"][:16] = [0.6] * 8 + [0.9] * 8  # audible (pas un décompte) mais en dessous
    a = analysis(90, energy_end=0.9)
    p = plan(a, b)
    assert p.type == "echo_out"
    assert p.b_start == pytest.approx(b["downbeats"][8] - 4 * 60 / 90, abs=1e-3)
    assert any("drop" in r for r in p.reasons)


def test_echo_out_keeps_a_cut_full_until_its_last_beat() -> None:
    p = plan(analysis(124), analysis(90))
    beat = p.bar_seconds / 4
    highpass = next(x for x in p.automation_a if x.param == "highpass").points
    # A plein (passe-haut neutre) jusqu'au dernier temps avant la coupure.
    assert highpass[1] == pytest.approx((p.bar_seconds - beat, 20.0), abs=1e-4)


def test_equal_power_with_analysis_avoids_the_fade_out() -> None:
    a = _fade_out(analysis(124, mixable=False), 12)
    p = plan(a, analysis(124, mixable=False))
    assert p.type == "equal_power"
    assert p.a_start + p.duration <= a["downbeats"][len(a["downbeats"]) - 12] + 1e-6


def _with_energy(
    base: dict[str, Any], energy: list[float], sections: list[dict[str, Any]]
) -> dict[str, Any]:
    return {**base, "bars": {**base["bars"], "energy": energy}, "sections": sections}


def test_exit_on_the_break_of_a_rather_than_a_loud_ending() -> None:
    # A : break calme mesures 64-80, puis fin pleine (pas d'outro qui redescend).
    energy = [0.3] * 16 + [0.9] * 48 + [0.4] * 16 + [0.9] * 16
    a = _with_energy(
        analysis(124),
        energy,
        [
            {"label": "intro", "start_bar": 0, "end_bar": 16},
            {"label": "verse", "start_bar": 16, "end_bar": 64},
            {"label": "break", "start_bar": 64, "end_bar": 80},
            {"label": "verse", "start_bar": 80, "end_bar": 96},
        ],
    )
    choice = choose_pair(a, analysis(124), 8, useful_end=a["duration"])
    assert choice.exit_bar == 64  # la baisse, pas la dernière phrase (88)
    assert choice.dip > 0.4


def test_b_enters_so_that_its_strong_part_lands_when_a_leaves() -> None:
    # Intro de B : 8 mesures presque vides, 8 mesures qui montent, puis le morceau à fond.
    energy = [0.2] * 8 + [0.5] * 8 + [0.95] * 80
    b = _with_energy(
        analysis(124),
        energy,
        [
            {"label": "intro", "start_bar": 0, "end_bar": 16},
            {"label": "drop", "start_bar": 16, "end_bar": 96},
        ],
    )
    choice = choose_pair(analysis(124), b, 8, useful_end=analysis(124)["duration"])
    assert choice.entry_bar == 8  # B décolle (mesure 16) pile à la fin des 8 mesures
    assert choice.rise > 0.4


def test_b_never_enters_past_its_intro() -> None:
    energy = [0.9] * 96  # pas de montée à viser : aucune raison de sauter quoi que ce soit
    b = _with_energy(analysis(124), energy, analysis(124)["sections"])
    choice = choose_pair(analysis(124), b, 8, useful_end=analysis(124)["duration"])
    assert choice.entry_bar == 0


def test_bass_swap_moves_to_the_take_off_of_b() -> None:
    energy = [0.2] * 8 + [0.5] * 8 + [0.95] * 80
    b = _with_energy(
        analysis(124, camelot="8A"),
        energy,
        [
            {"label": "intro", "start_bar": 0, "end_bar": 16},
            {"label": "drop", "start_bar": 16, "end_bar": 96},
        ],
    )
    p = plan(analysis(124, camelot="8A"), b, settings=MixSettings(16, 6, 0.6))
    assert p.type == "bass_swap"
    low_b = next(x for x in p.automation_b if x.param == "low")
    swap = low_b.points[1][0] + 0.01
    assert swap == pytest.approx(p.duration - p.bar_seconds, abs=0.02)  # une mesure avant la fin
    assert any("décollage" in r for r in p.reasons)


def _regrid(base: dict[str, Any], beats: list[float]) -> dict[str, Any]:
    """Remplace la grille (beats, mesures, phrases) d'une analyse factice."""
    downbeats = beats[::4]
    return {
        **base,
        "beats": beats,
        "downbeats": downbeats,
        "phrases": {"8": downbeats[::8], "16": downbeats[::16], "32": downbeats[::32]},
    }


def test_exit_avoids_a_grid_that_no_longer_follows_the_track() -> None:
    # « Blinding Lights » : sans batterie, la grille de l'outro part à 186 BPM au lieu de 171.
    a = analysis(171)
    beats = list(a["beats"])
    period = 60 / 171
    start = len(beats) - 40
    for i in range(start, len(beats)):
        beats[i] = beats[start - 1] + (i - start + 1) * period * 0.92
    a = _regrid(a, beats)
    p = plan(a, analysis(171))
    assert p.beatmatch
    assert p.a_start + p.duration <= beats[start - 1] + 1e-6


def test_tempo_ratio_follows_the_local_grids() -> None:
    # « Back in Black » : intro à 90,6 BPM, 94,1 en moyenne. A à 93,4 BPM.
    b = analysis(94.1)
    slow = 60 / 90.6
    beats = [0.2 + i * slow for i in range(64)]
    fast = 60 / 94.1
    beats += [beats[-1] + (i + 1) * fast for i in range(len(b["beats"]) - 64)]
    b = _regrid(b, beats)
    p = plan(analysis(93.4), b)
    assert p.beatmatch
    assert p.tempo_ratio == pytest.approx((60 / 90.6) / (60 / 93.4), abs=1e-4)  # 1,031
    assert tempo_match(93.4, 94.1) == pytest.approx((93.4 / 94.1, 1.0))  # 0,993 au global


def _erratic(b: dict[str, Any], bars: int) -> dict[str, Any]:
    """Les `bars` premières mesures de B sans pulsation régulière (un beat sur trois décalé)."""
    beats = list(b["beats"])
    period = 60 / float(b["bpm"])
    for i in range(bars * 4):
        beats[i] = 0.2 + i * period + (0.12 * period if i % 3 == 1 else 0.0)
    return _regrid(b, beats)


def test_b_enters_where_its_grid_is_reliable() -> None:
    # Les 8 premières mesures de B n'ont pas de pulsation fiable : il entre après.
    b = _erratic(analysis(124), 8)
    p = plan(analysis(124), b)
    assert p.beatmatch
    assert p.b_start >= b["downbeats"][8] - 1e-6


def test_no_reliable_grid_where_the_mix_would_land_uses_echo_out() -> None:
    # Aucune pulsation régulière dans toute l'intro de B : pas de beatmatch à l'aveugle.
    p = plan(analysis(124), _erratic(analysis(124), 40))
    assert p.type == "echo_out"
    assert any("grilles non fiables" in r for r in p.reasons)


def test_filter_fade_keeps_a_full_while_b_is_still_muffled() -> None:
    p = plan(analysis(124, energy_end=0.9), analysis(124))
    assert p.type == "filter_fade"
    gain_a = next(x for x in p.automation_a if x.param == "gain").points
    assert gain_a[1] == pytest.approx((p.duration * 0.25, 1.0), abs=1e-3)
    lowpass_b = next(x for x in p.automation_b if x.param == "lowpass").points
    assert lowpass_b[-1] == pytest.approx((p.duration * 0.6, 20000.0), abs=1e-3)


def test_without_time_stretch_no_beatmatch_between_different_tempos() -> None:
    """Télé (D-055) : changer la vitesse changerait la hauteur. Même tempo : calé à vitesse 1."""
    no_stretch = MixSettings(max_transition_seconds=40, crossfade_seconds=6, time_stretch=False)
    p = plan(analysis(124, camelot="8A"), analysis(126, camelot="9A"), settings=no_stretch)
    assert p.type == "echo_out"
    assert not p.beatmatch
    assert any("time-stretch" in r for r in p.reasons)
    same = plan(analysis(124, camelot="8A"), analysis(124, camelot="9A"), settings=no_stretch)
    assert same.beatmatch
    assert same.tempo_ratio == pytest.approx(1.0)
