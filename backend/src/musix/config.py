"""Configuration de l'application, lue depuis l'environnement (préfixe MUSIX_)."""

from __future__ import annotations

from functools import lru_cache
from ipaddress import ip_address
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MUSIX_", env_file=".env", extra="ignore")

    env: Literal["dev", "test", "prod"] = "prod"
    # Langue de l'interface, des messages et des emails : fr ou en.
    language: Literal["fr", "en"] = "fr"
    data_dir: Path = Path("/data")
    # Journal (D-035) : niveau, format (json par défaut en prod, texte ailleurs), fichier.
    log_level: str = "INFO"
    log_format: Literal["text", "json"] | None = None
    log_to_file: bool = True
    database_url: str | None = None
    # `memory://` active un limiteur en mémoire (dev local / tests sans Redis).
    redis_url: str = "redis://redis:6379/0"

    # Origine publique de l'app (ex : https://musix.example.com), utilisée pour le contrôle Origin.
    public_origin: str = "https://musix.localhost"
    extra_allowed_origins: list[str] = Field(default_factory=list)

    cookie_secure: bool = True
    session_days: int = 30
    # Rafraîchissement glissant de la session au plus une fois par intervalle.
    session_touch_seconds: int = 3600

    # Dev uniquement : accepte les origines http://<IP privée>:<port> (test sur téléphone en Wi-Fi).
    # Ignoré hors MUSIX_ENV=dev.
    dev_allow_private_origins: bool = False

    # Essais par couple (compte, adresse) : un inconnu se bloque lui-même, pas le vrai titulaire.
    login_max_attempts: int = 5
    # Essais par adresse, tous comptes confondus (pulvérisation de mots de passe).
    login_max_attempts_per_ip: int = 20
    # Essais par compte, toutes adresses confondues (attaque distribuée) : plafond haut, pour
    # qu'il faille beaucoup d'essais pour gêner le vrai titulaire.
    login_max_attempts_per_user: int = 50
    login_window_seconds: int = 900

    # --- Invitations par email (`musix invite`) -----------------------------------
    # Sans serveur SMTP, `musix invite` affiche le lien à transmettre soi-même.
    invitation_hours: int = 48
    smtp_host: str | None = None
    smtp_port: int = 587
    # starttls (port 587), ssl (port 465) ou none (relais local de confiance uniquement).
    smtp_security: Literal["starttls", "ssl", "none"] = "starttls"
    smtp_username: str | None = None
    smtp_password: SecretStr | None = None
    # Expéditeur, ex : « musX <musix@example.com> ».
    smtp_from: str | None = None

    # --- Téléchargement ---------------------------------------------------------
    # `ytdlp` en vrai ; `fake` copie une fixture audio (tests e2e, jamais YouTube en CI).
    downloader: Literal["ytdlp", "fake"] = "ytdlp"
    # Binaire yt-dlp. En prod : venv sur volume, mis à jour chaque jour (voir worker).
    ytdlp_bin: str = "yt-dlp"
    # Cible d'impersonation (`chrome`) : exige curl_cffi dans le venv de yt-dlp.
    ytdlp_impersonate: str | None = None
    # Délai minimal entre deux appels réseau vers YouTube (recherche ou téléchargement).
    youtube_min_interval_s: float = 2.0
    download_max_attempts: int = 3
    # Fixture utilisée par le downloader `fake`.
    fake_audio_fixture: Path | None = None

    # Analyse audio après téléchargement (désactivable pour les tests rapides).
    analysis_enabled: bool = True

    musicbrainz_enabled: bool = True
    # Contact optionnel ajouté au User-Agent MusicBrainz (leur règle d'usage le recommande).
    musicbrainz_contact: str | None = None

    def configure_logging(self) -> None:
        from musix.logs import configure_logging

        configure_logging(
            level=self.log_level,
            fmt=self.log_format or ("json" if self.env == "prod" else "text"),
            log_dir=self.data_dir / "logs" if self.log_to_file and self.env != "test" else None,
        )

    @property
    def media_dir(self) -> Path:
        return self.data_dir / "media"

    @property
    def cookies_file(self) -> Path:
        """Fichier de cookies YouTube optionnel (format Netscape), utilisé s'il existe."""
        return self.data_dir / "secrets" / "youtube-cookies.txt"

    @property
    def inline_jobs(self) -> bool:
        """Sans Redis (dev local, tests), les jobs tournent dans le processus de l'API."""
        return self.redis_url.startswith("memory://")

    @property
    def db_url(self) -> str:
        if self.database_url:
            return self.database_url
        return f"sqlite:///{self.data_dir / 'db' / 'musix.db'}"

    @property
    def session_cookie_name(self) -> str:
        # Le préfixe __Host- exige Secure + Path=/ + pas de Domain : on ne l'utilise qu'en HTTPS.
        return "__Host-musix_session" if self.cookie_secure else "musix_session"

    @property
    def csrf_cookie_name(self) -> str:
        return "__Host-musix_csrf" if self.cookie_secure else "musix_csrf"

    @property
    def allowed_origins(self) -> set[str]:
        extra = (origin.rstrip("/") for origin in self.extra_allowed_origins)
        return {self.public_origin.rstrip("/"), *extra}

    def origin_allowed(self, origin: str) -> bool:
        origin = origin.rstrip("/")
        if origin in self.allowed_origins:
            return True
        # Dev uniquement : un téléphone sur le même Wi-Fi (IP privée, qui change au gré du DHCP).
        return self.dev_allow_private_origins and self.env == "dev" and _is_private_http(origin)


def _is_private_http(origin: str) -> bool:
    parsed = urlsplit(origin)
    if parsed.scheme != "http" or parsed.hostname is None:
        return False
    try:
        return ip_address(parsed.hostname).is_private
    except ValueError:
        return False


@lru_cache
def get_settings() -> Settings:
    return Settings()
