"""Séparation voix / instrumental pour le karaoké (D-050), dans le processus d'analyse.

Hybrid Demucs (torchaudio, `HDEMUCS_HIGH_MUSDB_PLUS`) sépare batterie, basse, autres et voix ;
l'instrumental = tout sauf la voix. Traité par segments de 10 s qui se chevauchent (fondus
enchaînés) : mémoire bornée quelle que soit la durée. Sortie brute (float32 entrelacé, 44,1 kHz,
stéréo : torchaudio 2.11 ne sait plus écrire de WAV sans torchcodec), encodée ensuite une seule
fois en AAC (c'est un nouveau signal : aucun réencodage de l'original)."""

from __future__ import annotations

import os
from functools import cache
from pathlib import Path
from typing import Any

SEGMENT_S = 10.0
OVERLAP = 0.1
RATE = 44100


@cache
def _model() -> Any:
    import torch
    from torchaudio.pipelines import HDEMUCS_HIGH_MUSDB_PLUS

    # Même règle que l'analyse : la moitié des cœurs (le reste pour l'app et les téléchargements).
    torch.set_num_threads(max(1, (os.cpu_count() or 2) // 2))
    return HDEMUCS_HIGH_MUSDB_PLUS.get_model().eval()


def separate_instrumental(source: Path, target_raw: Path) -> float:
    """Écrit l'instrumental de `source` dans `target_raw` (f32le, 44,1 kHz, stéréo) ; renvoie la
    part d'énergie vocale retirée (0-1), utile pour repérer un morceau sans voix."""
    import torch
    import torchaudio

    from musix.analysis.analyze import _load

    stereo, rate = _load(source)
    wave = torch.from_numpy(stereo.T.copy())
    if wave.shape[0] == 1:
        wave = wave.repeat(2, 1)
    if rate != RATE:
        wave = torchaudio.functional.resample(wave, rate, RATE)
    model = _model()
    chunk = int(RATE * SEGMENT_S * (1 + OVERLAP))
    overlap = int(RATE * SEGMENT_S * OVERLAP)
    mono = wave.mean(0)
    mean, std = mono.mean(), mono.std().clamp_min(1e-8)
    normalized = (wave - mean) / std
    length = normalized.shape[-1]
    out = torch.zeros(4, 2, length)
    fade = torchaudio.transforms.Fade(fade_in_len=0, fade_out_len=overlap, fade_shape="linear")
    start, end = 0, chunk
    with torch.inference_mode():
        while start < length - overlap:
            piece = model(normalized[:, start:end][None])[0]
            piece = fade(piece)
            out[:, :, start : start + piece.shape[-1]] += piece
            if start == 0:
                fade.fade_in_len = overlap
                start += chunk - overlap
            else:
                start += chunk
            end += chunk
            if end >= length:
                fade.fade_out_len = 0
    out = out * std + mean
    sources = list(model.sources)
    vocals = out[sources.index("vocals")]
    instrumental = out.sum(0) - vocals
    instrumental.clamp(-1.0, 1.0).T.contiguous().numpy().astype("<f4").tofile(target_raw)
    total = float(wave.pow(2).mean()) or 1e-12
    return min(1.0, float(vocals.pow(2).mean()) / total)


def warm_separation() -> None:
    _model()
