from __future__ import annotations

import shutil
import subprocess
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from musix.auth.hashing import hash_password
from musix.config import Settings
from musix.db.base import Base, Database
from musix.db.fts import create_fts
from musix.db.models import User
from musix.main import create_app

ORIGIN = "http://testserver"
PASSWORD = "correct horse battery staple"


def _ffmpeg(*args: str) -> None:
    ffmpeg = shutil.which("ffmpeg")
    assert ffmpeg is not None, "ffmpeg est requis pour les tests"
    subprocess.run([ffmpeg, "-nostdin", "-loglevel", "error", "-y", *args], check=True)  # noqa: S603


@pytest.fixture(scope="session")
def audio_fixture(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """12 s en AAC : 1 s de silence, 9,5 s de son, 1,5 s de silence (pour tester le rognage)."""
    path = tmp_path_factory.mktemp("fixtures") / "tone.m4a"
    _ffmpeg(
        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=1",
        "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=44100:duration=9.5",
        "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo:d=1.5",
        "-filter_complex", "[1:a]aformat=channel_layouts=stereo[s];[0:a][s][2:a]concat=n=3:v=0:a=1",
        "-c:a", "aac", "-b:a", "128k", str(path),
    )  # fmt: skip
    return path


@pytest.fixture(scope="session")
def opus_fixture(tmp_path_factory: pytest.TempPathFactory) -> Path:
    path = tmp_path_factory.mktemp("fixtures") / "tone.webm"
    # Bruit rose stéréo : un signal assez riche pour que l'AAC 256k soit réellement utilisé.
    _ffmpeg(
        "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4:sample_rate=48000",
        "-ac", "2", "-c:a", "libopus", "-b:a", "160k", str(path),
    )  # fmt: skip
    return path


@pytest.fixture(scope="session")
def png_fixture(tmp_path_factory: pytest.TempPathFactory) -> Path:
    path = tmp_path_factory.mktemp("fixtures") / "cover.png"
    _ffmpeg("-f", "lavfi", "-i", "color=c=0x5B2A86:s=800x600", "-frames:v", "1", str(path))
    return path


@pytest.fixture
def settings(tmp_path: Path, audio_fixture: Path) -> Settings:
    return Settings(
        env="test",
        data_dir=tmp_path,
        redis_url="memory://",
        cookie_secure=False,
        public_origin=ORIGIN,
        login_max_attempts=3,
        downloader="fake",
        fake_audio_fixture=audio_fixture,
        musicbrainz_enabled=False,
        analysis_enabled=False,
        youtube_min_interval_s=0,
    )


@pytest.fixture
def database(settings: Settings) -> Iterator[Database]:
    database = Database(settings.db_url)
    Base.metadata.create_all(database.engine)
    with database.engine.begin() as connection:
        create_fts(connection)
    yield database
    database.engine.dispose()


@pytest.fixture
def db(database: Database) -> Iterator[Session]:
    with database.session_factory() as session:
        yield session


@pytest.fixture
def user(db: Session) -> User:
    user = User(username="alice", password_hash=hash_password(PASSWORD))
    db.add(user)
    db.commit()
    return user


@pytest.fixture
def client(settings: Settings, database: Database) -> Iterator[TestClient]:
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as test_client:
        yield test_client


def csrf_headers(client: TestClient) -> dict[str, str]:
    token = client.get("/api/auth/csrf").json()["csrf_token"]
    return {"X-CSRF-Token": token, "Origin": ORIGIN}


def login(client: TestClient, username: str = "alice", password: str = PASSWORD) -> int:
    response = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
        headers=csrf_headers(client),
    )
    return response.status_code
