from __future__ import annotations

from pathlib import Path

import pytest

from musix.library.dedupe import match_artist, match_title
from musix.library.metadata import clean_title, resolve_metadata
from musix.media.musicbrainz import pick_match
from musix.youtube.ytdlp import classify_error, download_args, is_playlist_url, parse_progress


def test_clean_title_removes_noise() -> None:
    assert clean_title("Montoya (Clip Officiel) [HD]") == "Montoya"
    assert clean_title("Bouge (Official Audio)") == "Bouge"
    assert clean_title("EDF (Riddim Remix)") == "EDF (Riddim Remix)"


def test_official_hint_wins() -> None:
    meta = resolve_metadata(
        {
            "title": "Montoya",
            "artists": ["DJ Ramses", "Section Pull Up"],
            "kind": "official",
            "album": "Montoya",
        },
        {"title": "DJ Ramses - Montoya (Audio)", "channel": "DJ Ramses - Topic"},
    )
    assert (meta.title, meta.artist, meta.album) == (
        "Montoya",
        "DJ Ramses, Section Pull Up",
        "Montoya",
    )
    assert meta.album_artist == "DJ Ramses"


def test_content_id_metadata_used_for_clips() -> None:
    meta = resolve_metadata(
        {"kind": "clip"},
        {
            "title": "T-Jy - La vie que je mérite (Clip officiel)",
            "track": "La vie que je mérite",
            "artist": "T-Jy",
            "release_year": 2024,
        },
    )
    assert (meta.title, meta.artist, meta.year) == ("La vie que je mérite", "T-Jy", 2024)


def test_artist_title_parsed_from_video_title() -> None:
    meta = resolve_metadata(
        {"kind": "clip"}, {"title": "Meryl - EDF (Riddim Remix) [Clip Officiel]"}
    )
    assert (meta.title, meta.artist) == ("EDF (Riddim Remix)", "Meryl")


def test_channel_fallback() -> None:
    meta = resolve_metadata({}, {"title": "Une prod sans tiret", "channel": "BeatmakerVEVO"})
    assert (meta.title, meta.artist) == ("Une prod sans tiret", "Beatmaker")


def test_match_keys() -> None:
    assert match_title("Montoya (Clip Officiel) feat. Section Pull Up") == "montoya"
    assert match_artist("DJ Ramses, Section Pull Up") == "dj ramses"
    assert match_artist("Shannon & Leto") == "shannon"


def test_classify_errors() -> None:
    assert classify_error("ERROR: HTTP Error 429: Too Many Requests").retryable
    unavailable = classify_error("ERROR: [youtube] x: Video unavailable")
    assert not unavailable.retryable
    assert "indisponible" in str(unavailable)
    bot = classify_error("Sign in to confirm you're not a bot")
    assert not bot.retryable
    assert "cookies" in str(bot)


def test_parse_progress() -> None:
    assert parse_progress("MUSIXP 500 1000 NA") == 0.5
    assert parse_progress("MUSIXP 500 NA 2000") == 0.25
    assert parse_progress("MUSIXP NA NA NA") is None


def test_playlist_url_validation() -> None:
    assert is_playlist_url("https://www.youtube.com/playlist?list=PLabc123")
    assert is_playlist_url("https://music.youtube.com/playlist?list=OLAK5uy_abc")
    assert is_playlist_url("https://www.youtube.com/watch?v=abcdefghijk&list=PLx")
    assert not is_playlist_url("https://evil.example/playlist?list=PL")
    assert not is_playlist_url("--exec rm https://www.youtube.com/playlist?list=PL")
    assert not is_playlist_url("https://www.youtube.com/watch?v=abcdefghijk")


def test_musicbrainz_requires_confident_match() -> None:
    recordings = [
        {"id": "low", "score": 70, "artist-credit": [{"name": "T-Jy"}], "length": 200000},
        {"id": "wrong-artist", "score": 100, "artist-credit": [{"name": "Other"}]},
        {"id": "wrong-length", "score": 100, "artist-credit": [{"name": "T-Jy"}], "length": 300000},
        {
            "id": "ok",
            "score": 98,
            "artist-credit": [{"name": "T-Jy"}],
            "length": 201000,
            "releases": [
                {
                    "title": "Album",
                    "date": "2024-03-01",
                    "status": "Official",
                    "media": [{"track": [{"number": "4"}]}],
                }
            ],
        },
    ]
    match = pick_match(recordings, "T-Jy", 200.0)
    assert match is not None
    assert (match.recording_id, match.album, match.year, match.track_number) == (
        "ok",
        "Album",
        2024,
        4,
    )
    assert pick_match(recordings[:3], "T-Jy", 200.0) is None


def test_download_args_keep_progress_and_never_reencode(tmp_path: Path) -> None:
    args = download_args("zrVU_tne4l4", tmp_path, remove_offtopic=False)
    # --print implique --quiet : sans --progress, aucune ligne de progression (bug constaté).
    assert "--progress" in args
    assert args[args.index("--format") + 1] == "bestaudio[ext=m4a]/bestaudio"
    assert not any(a in args for a in ("-x", "--extract-audio", "--audio-format", "--recode-video"))
    assert args[-2:] == ["--", "https://www.youtube.com/watch?v=zrVU_tne4l4"]
    assert "--sponsorblock-remove" not in args
    # Pas de --sleep-requests : notre throttle espace déjà les appels (cf. DECISIONS D-017).
    assert "--sleep-requests" not in args
    assert "--sponsorblock-remove" in download_args("zrVU_tne4l4", tmp_path, remove_offtopic=True)


def test_download_args_reject_injection(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="invalide"):
        download_args("--exec=rm", tmp_path, remove_offtopic=False)
