"""Modèles de données."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from musix.db.base import Base, UTCDateTime, utcnow


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    # Facultatif (comptes créés avant les invitations) ; en minuscules, unique s'il est connu.
    email: Mapped[str | None] = mapped_column(String(254), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    # Photo de profil : jeu AVIF (comme les pochettes), null = initiale sur un dégradé.
    avatar_path: Mapped[str | None] = mapped_column(String(512))
    # Qui voit le profil (artistes préférés, écoutes) : public | friends | private (D-039).
    profile_visibility: Mapped[str] = mapped_column(
        String(16), default="friends", server_default="friends"
    )
    # Ses amis voient ce qu'il écoute en ce moment (D-064). Désactivable dans les réglages.
    share_listening: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")

    sessions: Mapped[list[AuthSession]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class AuthSession(Base):
    """Session de connexion. On ne stocke que le SHA-256 du jeton envoyé en cookie."""

    __tablename__ = "auth_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    user_agent: Mapped[str] = mapped_column(String(255), default="")

    user: Mapped[User] = relationship(back_populates="sessions")


class Invitation(Base):
    """Invitation à créer un compte (`musix invite`), à usage unique. Comme pour les sessions, on
    ne stocke que le SHA-256 du jeton envoyé par email."""

    __tablename__ = "invitations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(254))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class Track(Base):
    """Un morceau de la bibliothèque (partagée entre les comptes).

    Le fichier n'est jamais réencodé : rognage des silences et normalisation sont des
    métadonnées appliquées à la lecture."""

    __tablename__ = "tracks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    youtube_id: Mapped[str | None] = mapped_column(String(32), unique=True, index=True)
    source_kind: Mapped[str] = mapped_column(String(16), default="other")

    title: Mapped[str] = mapped_column(String(512))
    artist: Mapped[str] = mapped_column(String(512), index=True)
    album: Mapped[str | None] = mapped_column(String(512), index=True)
    album_artist: Mapped[str | None] = mapped_column(String(512))
    year: Mapped[int | None] = mapped_column(Integer)
    track_number: Mapped[int | None] = mapped_column(Integer)
    musicbrainz_recording_id: Mapped[str | None] = mapped_column(String(36))
    # Clés normalisées pour la détection des doublons (minuscules, sans accents ni ponctuation).
    match_artist: Mapped[str] = mapped_column(String(512), index=True, default="")
    match_title: Mapped[str] = mapped_column(String(512), index=True, default="")

    duration_s: Mapped[float] = mapped_column(Float)
    trim_start_s: Mapped[float] = mapped_column(Float, default=0.0)
    trim_end_s: Mapped[float | None] = mapped_column(Float)

    # Chemins relatifs à `media_dir` ; versionnés : un fichier n'est jamais réécrit en place.
    audio_path: Mapped[str] = mapped_column(String(512))
    cover_path: Mapped[str | None] = mapped_column(String(512))
    file_size: Mapped[int] = mapped_column(Integer, default=0)
    codec: Mapped[str] = mapped_column(String(32), default="")
    bitrate_kbps: Mapped[int | None] = mapped_column(Integer)
    sample_rate: Mapped[int | None] = mapped_column(Integer)
    transcoded: Mapped[bool] = mapped_column(Boolean, default=False)

    analysis_version: Mapped[int | None] = mapped_column(Integer)
    # Karaoké (D-050) : instrumental (voix retirée par Hybrid Demucs), même durée et même
    # calage que l'original ; créé à la demande.
    karaoke_path: Mapped[str | None] = mapped_column(String(512))
    # Arrivé par la radio (suggestion YouTube Music téléchargée d'avance) : hors de la
    # bibliothèque tant qu'on ne l'a pas gardé (favori, playlist) — voir D-029.
    radio: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0", index=True)
    # Résumé de l'analyse (le détail est dans `track_analyses`).
    bpm: Mapped[float | None] = mapped_column(Float)
    musical_key: Mapped[str | None] = mapped_column(String(16))
    camelot: Mapped[str | None] = mapped_column(String(4))
    lufs: Mapped[float | None] = mapped_column(Float)
    gain_db: Mapped[float | None] = mapped_column(Float)
    mixable: Mapped[bool | None] = mapped_column(Boolean)

    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)


class UserTrack(Base):
    """État d'un morceau propre à un compte : favori, écoutes."""

    __tablename__ = "user_tracks"
    __table_args__ = (UniqueConstraint("user_id", "track_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), index=True)
    favorite: Mapped[bool] = mapped_column(Boolean, default=False)
    favorited_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    play_count: Mapped[int] = mapped_column(Integer, default=0)
    last_played_at: Mapped[datetime | None] = mapped_column(UTCDateTime())


class PlayEvent(Base):
    """Une écoute datée (D-063) : base du bilan de l'année et des playlists automatiques qui
    dépendent du moment (« En boucle », « Nocturne », « Il y a un an »).

    `utc_offset_min` : décalage horaire de l'appareil au moment de l'écoute (heure locale =
    `played_at` + décalage), null s'il est inconnu. `estimated` : reprise des compteurs d'avant
    l'historique, une ligne pour `plays` écoutes datées de la dernière ; elles comptent dans les
    totaux, jamais dans les heures ni les jours."""

    __tablename__ = "play_events"
    __table_args__ = (Index("ix_play_events_user_played", "user_id", "played_at"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), index=True)
    played_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    utc_offset_min: Mapped[int | None] = mapped_column(Integer)
    plays: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    estimated: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")


class Playlist(Base):
    __tablename__ = "playlists"
    # Une seule playlist de rétro par compte et par année (les null ne comptent pas).
    __table_args__ = (
        Index("ix_playlists_user_wrapped_year", "user_id", "wrapped_year", unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    offline: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)
    # Dernière lecture de la playlist : ses morceaux échappent à la purge d'un an (D-033).
    last_played_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    # Photo choisie (jeu AVIF) ; null = mosaïque des pochettes.
    cover_path: Mapped[str | None] = mapped_column(String(512))
    # Qui la voit sur le profil du créateur : public | friends | private (D-039).
    visibility: Mapped[str] = mapped_column(String(16), default="private", server_default="private")
    # « Mix <année> » créée depuis la rétro (D-066) : l'année ; null pour les autres playlists.
    wrapped_year: Mapped[int | None] = mapped_column(Integer)

    items: Mapped[list[PlaylistItem]] = relationship(
        back_populates="playlist",
        cascade="all, delete-orphan",
        order_by="PlaylistItem.position",
    )


class PlaylistItem(Base):
    """Position fractionnaire : déplacer un élément ne réécrit qu'une ligne."""

    __tablename__ = "playlist_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    playlist_id: Mapped[int] = mapped_column(
        ForeignKey("playlists.id", ondelete="CASCADE"), index=True
    )
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id", ondelete="CASCADE"), index=True)
    position: Mapped[float] = mapped_column(Float)
    added_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    # Playlist collaborative : qui a ajouté ce son (null : compte supprimé, ou avant D-036).
    added_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    playlist: Mapped[Playlist] = relationship(back_populates="items")
    track: Mapped[Track] = relationship()
    adder: Mapped[User | None] = relationship()


class PlaylistMember(Base):
    """Invité d'une playlist collaborative (D-036) : ajoute, retire, réordonne des sons. Le
    créateur (playlists.user_id) seul renomme, change la photo, supprime, gère les invités."""

    __tablename__ = "playlist_members"
    __table_args__ = (UniqueConstraint("playlist_id", "user_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    playlist_id: Mapped[int] = mapped_column(
        ForeignKey("playlists.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    added_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)

    user: Mapped[User] = relationship()


class DownloadJob(Base):
    """Un téléchargement demandé. `status` : queued → downloading → processing → done,
    ou duplicate / error (avec un message lisible)."""

    __tablename__ = "download_jobs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    youtube_id: Mapped[str] = mapped_column(String(32), index=True)
    # Métadonnées connues à la recherche (titre, artistes, album, pochette, type), en JSON.
    hint: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    playlist_id: Mapped[int | None] = mapped_column(ForeignKey("playlists.id", ondelete="SET NULL"))
    status: Mapped[str] = mapped_column(String(16), default="queued", index=True)
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    error: Mapped[str | None] = mapped_column(String(1000))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    track_id: Mapped[int | None] = mapped_column(ForeignKey("tracks.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)


class PlayerState(Base):
    """Dernier état de lecture d'un compte (file, position, réglages) : reprise après fermeture,
    y compris depuis un autre appareil. Le client reste maître ; le serveur ne fait que stocker."""

    __tablename__ = "player_states"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    state: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)


class Lyrics(Base):
    """Paroles LRCLIB en cache (`found=False` mémorise une absence : on ne redemande pas)."""

    __tablename__ = "lyrics"

    track_id: Mapped[int] = mapped_column(
        ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True
    )
    found: Mapped[bool] = mapped_column(Boolean, default=False)
    synced: Mapped[str | None] = mapped_column(Text)
    plain: Mapped[str | None] = mapped_column(Text)
    instrumental: Mapped[bool] = mapped_column(Boolean, default=False)
    fetched_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class TrackAnalysis(Base):
    """Analyse complète d'un morceau (JSON versionné, voir `musix.analysis.analyze`)."""

    __tablename__ = "track_analyses"

    track_id: Mapped[int] = mapped_column(
        ForeignKey("tracks.id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer)
    data: Mapped[dict[str, Any]] = mapped_column(JSON)
    analyzed_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Friendship(Base):
    """Demande d'ami (D-039) : `pending` tant que le destinataire n'a pas accepté. Une seule
    ligne par paire, quel que soit le sens (contrainte sur (min, max) côté code)."""

    __tablename__ = "friendships"
    __table_args__ = (UniqueConstraint("requester_id", "addressee_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    requester_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    addressee_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(16), default="pending")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    accepted_at: Mapped[datetime | None] = mapped_column(UTCDateTime())


class PushSubscription(Base):
    """Abonnement aux notifications (Web Push) d'un appareil (D-040)."""

    __tablename__ = "push_subscriptions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    endpoint: Mapped[str] = mapped_column(String(1024), unique=True)
    p256dh: Mapped[str] = mapped_column(String(256))
    auth: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Artist(Base):
    """Fiche d'artiste en cache (D-043) : photo (jeu AVIF local), titres avec leurs identifiants
    YouTube, albums et singles. Rafraîchie au plus une fois par semaine."""

    __tablename__ = "artists"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    #: Nom normalisé (comme Track.match_artist) : la clé de rapprochement avec la bibliothèque.
    match_name: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(255))
    browse_id: Mapped[str | None] = mapped_column(String(64))
    photo_path: Mapped[str | None] = mapped_column(String(512))
    #: {"songs": [...], "releases": [...], "description": ...} ; `found` faux : inconnu.
    data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    found: Mapped[bool] = mapped_column(Boolean, default=True)
    fetched_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Album(Base):
    """Album YouTube Music en cache (D-048) : pistes avec identifiants, pochette, année."""

    __tablename__ = "albums"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    browse_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(255))
    data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    fetched_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
