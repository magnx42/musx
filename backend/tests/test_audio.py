from __future__ import annotations

import shutil
from pathlib import Path

from musix.media import audio
from musix.media.tagging import Tags, read_tags, write_tags


def test_parse_silences() -> None:
    stderr = (
        "[silencedetect @ 0x1] silence_start: 0\n"
        "[silencedetect @ 0x1] silence_end: 1.02 | silence_duration: 1.02\n"
        "[silencedetect @ 0x1] silence_start: 60.5\n"
        "[silencedetect @ 0x1] silence_end: 61.5 | silence_duration: 1\n"
        "[silencedetect @ 0x1] silence_start: 178.4\n"
    )
    assert audio.parse_silences(stderr) == [(0.0, 1.02), (60.5, 61.5), (178.4, None)]


def test_trim_bounds_keeps_internal_breaks() -> None:
    silences: list[tuple[float, float | None]] = [(0.0, 1.02), (60.5, 61.5), (178.4, None)]
    assert audio.trim_bounds(silences, 180.0) == (1.02, 178.4)


def test_trim_bounds_without_silence() -> None:
    assert audio.trim_bounds([], 180.0) == (0.0, None)


def test_trim_bounds_all_silent_is_not_trimmed() -> None:
    assert audio.trim_bounds([(0.0, 180.0)], 180.0) == (0.0, None)


async def test_probe_and_trim_on_real_file(audio_fixture: Path) -> None:
    info = await audio.probe(audio_fixture)
    assert info.codec == "aac"
    assert 11.5 < info.duration_s < 12.5
    assert not audio.needs_transcode(audio_fixture, info)
    start, end = await audio.detect_trim(audio_fixture, info.duration_s)
    assert 0.9 < start < 1.2
    assert end is not None
    assert 10.3 < end < 10.7


async def test_remux_is_stream_copy(audio_fixture: Path, tmp_path: Path) -> None:
    target = tmp_path / "out.m4a"
    await audio.remux_faststart(audio_fixture, target)
    before, after = await audio.probe(audio_fixture), await audio.probe(target)
    assert after.codec == before.codec == "aac"
    assert abs(after.duration_s - before.duration_s) < 0.05


async def test_opus_is_transcoded_once_to_aac(opus_fixture: Path, tmp_path: Path) -> None:
    info = await audio.probe(opus_fixture)
    assert audio.needs_transcode(opus_fixture, info)
    target = tmp_path / "out.m4a"
    await audio.transcode_to_aac(opus_fixture, target)
    out = await audio.probe(target)
    assert out.codec == "aac"
    assert out.bitrate_kbps is not None
    assert out.bitrate_kbps > 200


def test_tags_roundtrip(audio_fixture: Path, tmp_path: Path) -> None:
    target = tmp_path / "t.m4a"
    shutil.copyfile(audio_fixture, target)
    write_tags(target, Tags(title="Bouge", artist="Shannon, Leto", album="Single"), b"\xff\xd8x")
    tags = read_tags(target)
    assert tags == {"title": "Bouge", "artist": "Shannon, Leto", "album": "Single", "cover": "yes"}
