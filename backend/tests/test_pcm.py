"""Extraits PCM pour la télé (D-055)."""

from __future__ import annotations

import struct
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from musix.api.pcm import fix_wav_sizes
from musix.config import Settings
from musix.db.models import User

from .conftest import _ffmpeg, login


def test_fix_wav_sizes_rewrites_riff_and_data() -> None:
    header = b"RIFF" + struct.pack("<I", 0xFFFFFFFF) + b"WAVE"
    fmt = b"fmt " + struct.pack("<I", 16) + bytes(16)
    data = b"data" + struct.pack("<I", 0xFFFFFFFF) + bytes(12)
    fixed = fix_wav_sizes(header + fmt + data)
    assert struct.unpack_from("<I", fixed, 4)[0] == len(fixed) - 8
    assert struct.unpack_from("<I", fixed, 12 + 24 + 4)[0] == 12
    with pytest.raises(ValueError, match="WAV invalide"):
        fix_wav_sizes(b"nope")


def test_pcm_chunk_is_exact_and_authenticated(
    client: TestClient, user: User, settings: Settings
) -> None:
    source = Path(settings.media_dir) / "audio" / "te" / "tone.m4a"
    source.parent.mkdir(parents=True, exist_ok=True)
    _ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=25", "-c:a", "aac", str(source))
    params: dict[str, str | int] = {"path": "/media/audio/te/tone.m4a", "start": 0}
    assert client.get("/api/pcm", params=params).status_code == 401
    assert login(client) == 200
    response = client.get(
        "/api/pcm",
        params={"path": "/media/audio/te/tone.m4a", "start": 10, "duration": 5, "rate": 48000},
    )
    assert response.status_code == 200
    body = response.content
    assert body[:4] == b"RIFF"
    assert float(response.headers["X-Media-Duration"]) == pytest.approx(25, abs=0.1)
    channels, rate = struct.unpack_from("<HI", body, 22)
    bits = struct.unpack_from("<H", body, 34)[0]
    assert (channels, rate, bits) == (2, 48000, 24)
    data_at = body.index(b"data")
    data_size = struct.unpack_from("<I", body, data_at + 4)[0]
    assert data_size == len(body) - data_at - 8
    frames = data_size // (2 * 3)
    assert frames == 5 * 48000  # extrait exact : raccords sans trou ni chevauchement
    # Sortie du dossier des médias refusée.
    assert client.get("/api/pcm", params={"path": "../secret", "start": 0}).status_code in (
        404,
        422,
    )
