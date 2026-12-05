"""Lecteur de sortie de yt-dlp : testé avec de faux processus Python (aucun réseau)."""

from __future__ import annotations

import sys

import pytest

from musix.config import Settings
from musix.youtube.ytdlp import YtDlp, YtDlpError


async def test_huge_single_line_is_read_entirely(settings: Settings) -> None:
    # `-J` sur une playlist : un JSON de plusieurs Mo sur une seule ligne (> 64 Ko d'asyncio).
    script = "import sys; sys.stdout.write('{' + 'x' * 3_000_000 + '}')"
    lines = await YtDlp(settings)._run([sys.executable, "-c", script], timeout_s=30)
    assert len(lines) == 1
    assert len(lines[0]) == 3_000_002


async def test_lines_streamed_in_order(settings: Settings) -> None:
    seen: list[str] = []

    async def on_line(line: str) -> None:
        seen.append(line)

    script = "print('a'); print('b'); print('c', end='')"
    lines = await YtDlp(settings)._run(
        [sys.executable, "-c", script], on_stdout_line=on_line, timeout_s=30
    )
    assert lines == seen == ["a", "b", "c"]


async def test_stalled_process_is_killed(settings: Settings) -> None:
    script = "import time; print('start', flush=True); time.sleep(30)"
    with pytest.raises(YtDlpError, match="aucune progression") as info:
        await YtDlp(settings)._run([sys.executable, "-c", script], timeout_s=60, stall_s=0.5)
    assert info.value.retryable


async def test_nonzero_exit_is_classified(settings: Settings) -> None:
    script = "import sys; sys.stderr.write('ERROR: Video unavailable'); sys.exit(1)"
    with pytest.raises(YtDlpError, match="indisponible") as info:
        await YtDlp(settings)._run([sys.executable, "-c", script], timeout_s=30)
    assert not info.value.retryable
