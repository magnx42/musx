from __future__ import annotations

from musix.automix.recommend import Seed, rank_recommendations
from musix.search.ranking import Candidate


def c(youtube_id: str) -> Candidate:
    return Candidate(
        youtube_id=youtube_id,
        title=youtube_id,
        artists=["A"],
        album=None,
        duration_s=180.0,
        thumbnail=None,
        result_type="song",
        video_type="MUSIC_VIDEO_TYPE_ATV",
        source_rank=0,
    )


def test_suggestion_shared_by_several_radios_comes_first() -> None:
    a, b = Seed("a", "Morceau A", 3), Seed("b", "Morceau B", 3)
    ranked = rank_recommendations(
        [(a, [c("x"), c("common")]), (b, [c("y"), c("common")])], exclude=set(), limit=10
    )
    assert ranked[0].candidate.youtube_id == "common"


def test_often_played_seed_weighs_more_and_explains_why() -> None:
    rare, often = Seed("r", "Écouté une fois", 1), Seed("o", "Écouté 40 fois", 40)
    ranked = rank_recommendations([(rare, [c("x")]), (often, [c("y")])], exclude=set(), limit=10)
    assert ranked[0].candidate.youtube_id == "y"
    assert ranked[0].because == "Écouté 40 fois"


def test_already_played_tracks_are_not_recommended() -> None:
    seed = Seed("s", "S", 2)
    ranked = rank_recommendations([(seed, [c("deja"), c("neuf")])], exclude={"deja"}, limit=10)
    assert [r.candidate.youtube_id for r in ranked] == ["neuf"]
