"""CLI d'administration : `musix create-user`, `musix invite`, `musix set-password`, etc."""

from __future__ import annotations

from typing import Annotated, Any

import typer
from pydantic import ValidationError
from sqlalchemy import select

from musix.auth.hashing import MIN_PASSWORD_LENGTH, hash_password
from musix.auth.invitations import EMAIL, create_invitation, invitation_email, invitation_link
from musix.auth.sessions import purge_expired, revoke_user_sessions
from musix.config import get_settings
from musix.db.base import Database, utcnow
from musix.db.models import Invitation, Track, User
from musix.i18n import Language, set_language, t
from musix.mail import mail_configured, send_mail


def _instance_language() -> Language:
    try:
        return get_settings().language
    except ValidationError:  # configuration invalide : l'erreur sortira à la première commande
        return "fr"


# Les textes d'aide sont figés à l'import (Typer les lit avant tout callback) : la langue de
# l'instance est donc appliquée dès maintenant, puis réappliquée par le callback.
set_language(_instance_language())

app = typer.Typer(no_args_is_help=True, help=t("Administration de musix", "musix administration"))


@app.callback()
def _language() -> None:
    """Administration de musix (langue des messages : MUSIX_LANGUAGE)."""
    set_language(get_settings().language)


def _db() -> Database:
    return Database(get_settings().db_url)


def _check_password(password: str, allow_weak: bool) -> None:
    if len(password) >= MIN_PASSWORD_LENGTH:
        return
    if allow_weak and get_settings().env == "dev":
        typer.echo(
            t(
                "Attention : mot de passe faible accepté (dev uniquement).",
                "Warning: weak password accepted (dev only).",
            ),
            err=True,
        )
        return
    raise typer.BadParameter(
        t(
            f"{MIN_PASSWORD_LENGTH} caractères minimum",
            f"at least {MIN_PASSWORD_LENGTH} characters",
        ),
        param_hint="--password",
    )


def _normalize_username(username: str) -> str:
    username = username.strip().lower()
    allowed = username.replace("-", "").replace("_", "").replace(".", "")
    if not username or len(username) > 64 or not allowed.isalnum():
        raise typer.BadParameter(
            t(
                "lettres, chiffres, -, _ et . uniquement (64 max)",
                "letters, digits, -, _ and . only (64 max)",
            )
        )
    return username


def _normalize_email(email: str) -> str:
    email = email.strip().lower()
    if not EMAIL.match(email):
        raise typer.BadParameter(
            t("adresse email invalide", "invalid email address"), param_hint="EMAIL"
        )
    return email


AllowWeakOpt = Annotated[
    bool,
    typer.Option(
        "--allow-weak",
        help=t(
            "Dev uniquement (MUSIX_ENV=dev) : accepte un mot de passe de moins de 12 caractères.",
            "Dev only (MUSIX_ENV=dev): accept a password shorter than 12 characters.",
        ),
    ),
]

PasswordOpt = Annotated[
    str,
    typer.Option(
        prompt=True,
        hide_input=True,
        confirmation_prompt=True,
        help=t(
            "Mot de passe (demandé de façon masquée si absent)",
            "Password (asked for, hidden, if missing)",
        ),
    ),
]


EmailOpt = Annotated[
    str | None,
    typer.Option(
        "--email",
        help=t("Adresse email du compte (facultative)", "Account email address (optional)"),
    ),
]


@app.command(
    "create-user",
    help=t(
        "Crée un compte directement (pseudo, email, mot de passe). Pour laisser la personne "
        "choisir elle-même son pseudo et son mot de passe : `musix invite`. Aucune inscription "
        "libre.",
        "Create an account directly (username, email, password). To let the person choose "
        "their own username and password: `musix invite`. No open sign-up.",
    ),
)
def create_user(
    username: str,
    password: PasswordOpt,
    email: EmailOpt = None,
    allow_weak: AllowWeakOpt = False,
) -> None:
    """Crée un compte directement (pseudo, email, mot de passe). Pour laisser la personne choisir
    elle-même son pseudo et son mot de passe : `musix invite`. Aucune inscription libre."""
    _check_password(password, allow_weak)
    username = _normalize_username(username)
    address = _normalize_email(email) if email else None
    database = _db()
    with database.session_factory() as db:
        if db.scalar(select(User).where(User.username == username)) is not None:
            typer.echo(
                t(
                    f"Le compte « {username} » existe déjà.",
                    f"The account '{username}' already exists.",
                ),
                err=True,
            )
            raise typer.Exit(code=1)
        if address and db.scalar(select(User).where(User.email == address)) is not None:
            typer.echo(
                t(
                    f"Un compte utilise déjà l'adresse {address}.",
                    f"An account already uses the address {address}.",
                ),
                err=True,
            )
            raise typer.Exit(code=1)
        db.add(User(username=username, email=address, password_hash=hash_password(password)))
        db.commit()
    typer.echo(t(f"Compte « {username} » créé.", f"Account '{username}' created."))


@app.command(
    "invite",
    help=t(
        "Invite quelqu'un par email : un lien à usage unique pour choisir son pseudo et son mot "
        "de passe. Sans serveur SMTP configuré (MUSIX_SMTP_*), le lien s'affiche, à transmettre "
        "soi-même.",
        "Invite someone by email: a single-use link to choose their username and password. "
        "Without a configured SMTP server (MUSIX_SMTP_*), the link is printed for you to pass "
        "on yourself.",
    ),
)
def invite(
    email: str,
    hours: Annotated[
        int | None,
        typer.Option(
            help=t(
                "Validité du lien en heures (défaut : 48)", "Link validity in hours (default: 48)"
            ),
            min=1,
        ),
    ] = None,
    no_email: Annotated[
        bool,
        typer.Option(
            "--no-email",
            help=t(
                "N'envoie rien : affiche seulement le lien", "Send nothing: only print the link"
            ),
        ),
    ] = False,
) -> None:
    """Invite quelqu'un par email : un lien à usage unique pour choisir son pseudo et son mot de
    passe. Sans serveur SMTP configuré (MUSIX_SMTP_*), le lien s'affiche, à transmettre soi-même."""
    settings = get_settings()
    address = _normalize_email(email)
    validity = hours or settings.invitation_hours
    database = _db()
    with database.session_factory() as db:
        if db.scalar(select(User).where(User.email == address)) is not None:
            typer.echo(
                t(
                    f"Un compte utilise déjà l'adresse {address}.",
                    f"An account already uses the address {address}.",
                ),
                err=True,
            )
            raise typer.Exit(code=1)
        invitation, token = create_invitation(db, address, validity)
        invitation_id = invitation.id
    link = invitation_link(settings, token)
    if not no_email and mail_configured(settings):
        subject, text, html, images = invitation_email(link, validity)
        try:
            send_mail(settings, address, subject, text, html, images)
        except Exception as exc:
            typer.echo(
                t(
                    f"Envoi impossible ({exc}). Lien à transmettre toi-même :",
                    f"Sending failed ({exc}). Pass this link on yourself:",
                ),
                err=True,
            )
            typer.echo(link)
            raise typer.Exit(code=2) from None
        typer.echo(
            t(
                f"Invitation n°{invitation_id} envoyée à {address} (valable {validity} h).",
                f"Invitation #{invitation_id} sent to {address} (valid for {validity} h).",
            )
        )
        return
    if not no_email:
        typer.echo(
            t(
                "Aucun serveur SMTP configuré : lien à transmettre toi-même.",
                "No SMTP server configured: pass this link on yourself.",
            ),
            err=True,
        )
    typer.echo(link)


@app.command(
    "list-invitations",
    help=t(
        "Invitations envoyées : en attente, utilisées ou expirées.",
        "Sent invitations: pending, used or expired.",
    ),
)
def list_invitations() -> None:
    """Invitations envoyées : en attente, utilisées ou expirées."""
    database = _db()
    now = utcnow()
    with database.session_factory() as db:
        for inv in db.scalars(select(Invitation).order_by(Invitation.id)):
            state = (
                t("utilisée", "used")
                if inv.used_at is not None
                else t("expirée", "expired")
                if inv.expires_at <= now
                else t(
                    f"en attente jusqu'au {inv.expires_at:%Y-%m-%d %H:%M} UTC",
                    f"pending until {inv.expires_at:%Y-%m-%d %H:%M} UTC",
                )
            )
            typer.echo(f"{inv.id}\t{inv.email}\t{state}")


@app.command(
    "revoke-invitation",
    help=t(
        "Rend un lien d'invitation inutilisable (sans effet sur un compte déjà créé).",
        "Make an invitation link unusable (no effect on an account already created).",
    ),
)
def revoke_invitation(invitation_id: int) -> None:
    """Rend un lien d'invitation inutilisable (sans effet sur un compte déjà créé)."""
    database = _db()
    with database.session_factory() as db:
        invitation = db.get(Invitation, invitation_id)
        if invitation is None:
            typer.echo(
                t(
                    f"Invitation n°{invitation_id} introuvable.",
                    f"Invitation #{invitation_id} not found.",
                ),
                err=True,
            )
            raise typer.Exit(code=1)
        if invitation.used_at is None:
            invitation.expires_at = utcnow()
            db.commit()
    typer.echo(
        t(f"Invitation n°{invitation_id} révoquée.", f"Invitation #{invitation_id} revoked.")
    )


@app.command(
    "set-password",
    help=t(
        "Change le mot de passe et révoque toutes les sessions du compte.",
        "Change the password and revoke all of the account's sessions.",
    ),
)
def set_password(username: str, password: PasswordOpt, allow_weak: AllowWeakOpt = False) -> None:
    """Change le mot de passe et révoque toutes les sessions du compte."""
    _check_password(password, allow_weak)
    username = _normalize_username(username)
    database = _db()
    with database.session_factory() as db:
        user = db.scalar(select(User).where(User.username == username))
        if user is None:
            typer.echo(
                t(f"Compte « {username} » introuvable.", f"Account '{username}' not found."),
                err=True,
            )
            raise typer.Exit(code=1)
        user.password_hash = hash_password(password)
        db.commit()
        revoke_user_sessions(db, user.id)
    typer.echo(
        t(
            f"Mot de passe de « {username} » changé, sessions révoquées.",
            f"Password of '{username}' changed, sessions revoked.",
        )
    )


@app.command("list-users", help=t("Liste les comptes.", "List accounts."))
def list_users() -> None:
    database = _db()
    with database.session_factory() as db:
        for user in db.scalars(select(User).order_by(User.id)):
            state = t("actif", "active") if user.is_active else t("désactivé", "disabled")
            typer.echo(
                f"{user.id}\t{user.username}\t{user.email or '-'}\t{state}"
                f"\t{user.created_at:%Y-%m-%d}"
            )


@app.command(
    "purge-sessions", help=t("Supprime les sessions expirées.", "Delete expired sessions.")
)
def purge_sessions() -> None:
    """Supprime les sessions expirées."""
    database = _db()
    with database.session_factory() as db:
        count = purge_expired(db)
        typer.echo(
            t(
                f"{count} session(s) expirée(s) supprimée(s).",
                f"{count} expired session(s) deleted.",
            )
        )


@app.command(
    "analyze",
    help=t(
        "Analyse (ou ré-analyse) des morceaux, sans passer par la file : utile après une montée "
        "de version de l'algorithme. Par défaut : les morceaux non analysés ou périmés.",
        "Analyze (or re-analyze) tracks, bypassing the queue: useful after an algorithm "
        "upgrade. By default: tracks not yet analyzed or analyzed by an older version.",
    ),
)
def analyze(
    track_id: Annotated[
        int | None, typer.Argument(help=t("Un morceau précis", "A specific track"))
    ] = None,
    all_tracks: Annotated[
        bool, typer.Option("--all", help=t("Toute la bibliothèque", "The whole library"))
    ] = False,
) -> None:
    """Analyse (ou ré-analyse) des morceaux, sans passer par la file : utile après une montée
    de version de l'algorithme. Par défaut : les morceaux non analysés ou périmés."""
    from musix.analysis.analyze import analyze_file
    from musix.analysis.tasks import outdated_track_ids, save_analysis
    from musix.library import storage

    settings = get_settings()
    database = _db()

    class _Ctx:  # contexte minimal attendu par save_analysis / outdated_track_ids
        db = database

    ctx: Any = _Ctx()
    with database.session_factory() as db:
        if track_id is not None:
            ids = [track_id]
        elif all_tracks:
            ids = [track.id for track in db.scalars(select(Track))]
        else:
            ids = outdated_track_ids(ctx)
    typer.echo(t(f"{len(ids)} morceau(x) à analyser", f"{len(ids)} track(s) to analyze"))
    for tid in ids:
        with database.session_factory() as db:
            track = db.get(Track, tid)
            if track is None:
                continue
            title, path = track.title, storage.resolve(settings.media_dir, track.audio_path)
        data = analyze_file(path)
        save_analysis(ctx, tid, data)
        typer.echo(f"  {title} : {data['bpm']} BPM, {data['camelot']}, mixable={data['mixable']}")


if __name__ == "__main__":
    app()
