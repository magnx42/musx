from __future__ import annotations

from musix.search.ranking import Candidate, classify, normalize, rank


def cand(
    youtube_id: str,
    title: str,
    *,
    artists: tuple[str, ...] = ("DJ Ramses",),
    result_type: str = "video",
    video_type: str | None = None,
    channel: str | None = None,
    rank_: int = 0,
) -> Candidate:
    return Candidate(
        youtube_id=youtube_id,
        title=title,
        artists=list(artists),
        album=None,
        duration_s=180,
        thumbnail=None,
        result_type=result_type,
        video_type=video_type,
        channel=channel,
        source_rank=rank_,
    )


def test_normalize_strips_accents_and_punctuation() -> None:
    assert normalize("  Beyoncé — Déjà Vu! ") == "beyonce deja vu"


def test_classify_official_audio_types() -> None:
    assert classify(cand("a", "Montoya", video_type="MUSIC_VIDEO_TYPE_ATV"))[0] == "official"
    assert classify(cand("b", "Montoya", channel="DJ Ramses - Topic"))[0] == "official"
    assert classify(cand("c", "Montoya", result_type="song"))[0] == "official"


def test_classify_clip_live_remix() -> None:
    assert classify(cand("a", "Montoya", video_type="MUSIC_VIDEO_TYPE_OMV"))[0] == "clip"
    assert classify(cand("b", "Montoya (Clip officiel)"))[0] == "clip"
    assert classify(cand("c", "Montoya - Live à Bercy"))[0] == "live"
    assert classify(cand("d", "Montoya (YANISS Remix)"))[0] == "remix"


def test_flags_detect_derived_versions() -> None:
    _, flags = classify(cand("a", "Montoya (sped up) [Lyrics] 8D audio"))
    assert set(flags) == {"sped up", "lyrics", "8d"}


def test_official_audio_beats_clip() -> None:
    results = rank(
        [
            cand("clip", "DJ Ramses - Montoya (Clip)", video_type="MUSIC_VIDEO_TYPE_OMV"),
            cand(
                "audio", "Montoya", result_type="song", video_type="MUSIC_VIDEO_TYPE_ATV", rank_=1
            ),
        ],
        "montoya dj ramses",
    )
    assert [r.candidate.youtube_id for r in results] == ["audio", "clip"]


def test_sped_up_penalized_unless_requested() -> None:
    plain = cand("plain", "Montoya", result_type="song", rank_=1)
    sped = cand("sped", "Montoya (sped up)", result_type="song")
    assert rank([sped, plain], "montoya")[0].candidate.youtube_id == "plain"
    assert rank([sped, plain], "montoya sped up")[0].candidate.youtube_id == "sped"


def test_remix_preferred_when_searched() -> None:
    original = cand("orig", "Montoya", result_type="song")
    remix = cand("remix", "Montoya (Remix)", result_type="song", rank_=1)
    assert rank([original, remix], "montoya")[0].candidate.youtube_id == "orig"
    assert rank([original, remix], "montoya remix")[0].candidate.youtube_id == "remix"


def test_live_preferred_when_searched() -> None:
    studio = cand("studio", "Bouge", result_type="song")
    live = cand("live", "Bouge (Live)", rank_=1)
    assert rank([studio, live], "bouge")[0].candidate.youtube_id == "studio"
    assert rank([studio, live], "bouge live")[0].candidate.youtube_id == "live"


def test_duplicates_merged_keeping_best() -> None:
    results = rank(
        [
            cand("x", "Montoya", result_type="video", video_type="MUSIC_VIDEO_TYPE_UGC"),
            cand("x", "Montoya", result_type="song", video_type="MUSIC_VIDEO_TYPE_ATV"),
        ],
        "montoya",
    )
    assert len(results) == 1
    assert results[0].kind == "official"


def test_text_match_matters() -> None:
    good = cand("good", "La vie que je mérite", artists=("T-Jy",), result_type="song", rank_=2)
    other = cand("other", "Autre chose", artists=("Quelqu'un",), result_type="song")
    assert rank([other, good], "la vie que je merite t-jy")[0].candidate.youtube_id == "good"


def test_other_song_of_same_artist_ranks_below_title_match() -> None:
    wanted = cand("wanted", "Montoya", result_type="song", rank_=3)
    other = cand("other", "Shatta Vay", result_type="song", rank_=0)
    results = rank([other, wanted], "montoya dj ramses")
    assert results[0].candidate.youtube_id == "wanted"
    assert results[0].title_match == 1.0
    assert results[1].title_match == 0.0


def test_import_never_picks_another_song_of_the_artist() -> None:
    from musix.search.service import pick_import_match

    other = cand("other", "Shatta Vay", result_type="song")
    assert pick_import_match(rank([other], "dj ramses titre absent")) is None
    wanted = cand("wanted", "La vie que je mérite", artists=("T-Jy",), result_type="song")
    match = pick_import_match(rank([wanted], "T-Jy - La vie que je mérite"))
    assert match is not None
    assert match.candidate.youtube_id == "wanted"


def test_cover_by_other_artist_ranks_below_original_clip() -> None:
    # YouTube Music FR ne propose que le clip de l'original : la reprise ne doit pas passer devant.
    cover = cand("cover", "One More Time", artists=("nilo",), result_type="song", rank_=0)
    original = cand(
        "orig", "One More Time", artists=("Daft Punk",), video_type="MUSIC_VIDEO_TYPE_OMV", rank_=1
    )
    results = rank([cover, original], "Daft Punk One More Time")
    assert results[0].candidate.youtube_id == "orig"
