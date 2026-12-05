"""Invitations à créer un compte : jeton à usage unique, envoyé par email (`musix invite`).

Il n'y a toujours aucune inscription libre : sans invitation valide, personne ne crée de compte.
Le jeton voyage dans le fragment de l'URL (`/invite#…`) : jamais envoyé au serveur dans
l'adresse, donc absent des journaux et de l'en-tête Referer."""

from __future__ import annotations

import hashlib
import re
import secrets
from datetime import timedelta
from html import escape
from importlib.resources import files

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from musix.config import Settings
from musix.db.base import utcnow
from musix.db.models import Invitation
from musix.i18n import t
from musix.mail import InlineImage

#: Assez strict pour refuser tout retour à la ligne (injection d'en-têtes) ; pas une validation
#: RFC complète, le serveur SMTP tranchera.
EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$")


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_invitation(db: Session, email: str, hours: int) -> tuple[Invitation, str]:
    """Crée une invitation et renvoie le jeton en clair (jamais stocké)."""
    token = secrets.token_urlsafe(32)
    invitation = Invitation(
        token_hash=hash_token(token),
        email=email,
        expires_at=utcnow() + timedelta(hours=hours),
    )
    db.add(invitation)
    db.commit()
    return invitation, token


def invitation_link(settings: Settings, token: str) -> str:
    return f"{settings.public_origin.rstrip('/')}/invite#{token}"


def find_valid(db: Session, token: str) -> Invitation | None:
    invitation = db.scalar(select(Invitation).where(Invitation.token_hash == hash_token(token)))
    if invitation is None or invitation.used_at is not None or invitation.expires_at <= utcnow():
        return None
    return invitation


def claim(db: Session, invitation: Invitation) -> bool:
    """Marque l'invitation comme utilisée, de façon atomique : deux envois simultanés du même
    lien ne créent pas deux comptes. Non validé : l'appelant commit (ou annule) avec le compte."""
    result = db.execute(
        update(Invitation)
        .where(Invitation.id == invitation.id, Invitation.used_at.is_(None))
        .values(used_at=utcnow())
    )
    return bool(getattr(result, "rowcount", 0))


def mask_email(email: str) -> str:
    local, _, domain = email.partition("@")
    return f"{local[:1]}{'•' * max(len(local) - 1, 2)}@{domain}"


def invitation_email(link: str, hours: int) -> tuple[str, str, str, tuple[InlineImage, ...]]:
    """Sujet, texte, HTML (aux couleurs de l'app) et logo joint de l'email d'invitation."""
    subject = t("Ton invitation à musX", "You're invited to join musX")
    text = t(
        "Bonjour,\n\n"
        "Tu es invité·e à rejoindre musX, un lecteur de musique privé.\n\n"
        "Choisis ton pseudo et ton mot de passe ici :\n"
        f"{link}\n\n"
        f"Le lien est valable {hours} h et ne sert qu'une fois.\n"
        "Si tu ne t'attendais pas à ce message, ignore-le : aucun compte ne sera créé.\n",
        "Hello,\n\n"
        "You're invited to join musX, a private music player.\n\n"
        "Choose your username and password here:\n"
        f"{link}\n\n"
        f"The link is valid for {hours} h and works only once.\n"
        "If you weren't expecting this message, ignore it: no account will be created.\n",
    )
    logo = InlineImage("logo@musx", files("musix.assets").joinpath("mail-logo.png").read_bytes())
    html = INVITATION_HTML.format(
        link=escape(link, quote=True), hours=hours, logo=logo.cid, **_html_texts(hours)
    )
    return subject, text, html, (logo,)


def _html_texts(hours: int) -> dict[str, str]:
    """Textes du gabarit HTML (déjà échappés : `&nbsp;` voulus), dans la langue de l'instance."""
    return {
        "lang": t("fr", "en"),
        "title": t("Ton invitation à musX", "You're invited to join musX"),
        "preheader": t(
            "Choisis ton pseudo et ton mot de passe pour rejoindre musX.",
            "Choose your username and password to join musX.",
        ),
        "tagline": t("Ta musique, mixée comme un DJ.", "Your music, mixed like a DJ."),
        "heading": t("Tu es invité·e à rejoindre musX", "You're invited to join musX"),
        "intro": t(
            "Un lecteur de musique privé, avec des transitions façon DJ entre les morceaux. "
            "Choisis ton pseudo et ton mot de passe pour créer ton compte.",
            "A private music player, with DJ-style transitions between tracks. "
            "Choose your username and password to create your account.",
        ),
        "cta": t("Créer mon compte", "Create my account"),
        "validity": t(
            f"Le lien est valable {hours} h et ne sert qu'une fois. "
            "S'il ne s'ouvre pas, copie cette adresse dans ton navigateur&nbsp;:",
            f"The link is valid for {hours} h and works only once. "
            "If it doesn't open, copy this address into your browser:",
        ),
        "footer": t(
            "Si tu ne t'attendais pas à ce message, ignore-le&nbsp;: aucun compte ne sera créé.",
            "If you weren't expecting this message, ignore it: no account will be created.",
        ),
    }


# Palette « Néon de nuit » (styles.css) en hexadécimal : les clients mail ignorent OKLCH, les
# feuilles de style et les dégradés complexes ; tout est en tableaux et styles en ligne.
INVITATION_HTML = """\
<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>{title}</title>
</head>
<body style="margin:0;padding:0;background:#060516;">
<div style="display:none;max-height:0;overflow:hidden;">{preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
  style="background:#060516;background-image:radial-gradient(circle at 15% 0%,#2a1650 0%,\
#060516 55%);">
<tr><td align="center" style="padding:40px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
    style="max-width:480px;background:#130f40;border:1px solid #2e2557;border-radius:28px;">
  <tr><td align="center" style="padding:40px 32px 8px 32px;">
    <img src="cid:{logo}" width="72" height="72" alt="" style="display:block;border:0;\
border-radius:18px;">
    <div style="margin-top:16px;font-family:'Bricolage Grotesque',ui-sans-serif,system-ui,\
-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:40px;line-height:1;\
font-weight:700;letter-spacing:-0.02em;color:#f8f3f9;">mus<span \
style="color:#ff7ee3;">X</span></div>
    <div style="margin-top:8px;font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',\
Roboto,Helvetica,Arial,sans-serif;font-size:14px;color:#bdb2c6;">{tagline}</div>
  </td></tr>
  <tr><td style="padding:24px 32px 0 32px;font-family:ui-sans-serif,system-ui,-apple-system,\
'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f8f3f9;">
    <h1 style="margin:0 0 12px 0;font-size:22px;line-height:1.3;font-weight:600;">\
{heading}</h1>
    <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#bdb2c6;">{intro}</p>
  </td></tr>
  <tr><td align="center" style="padding:0 32px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td align="center" bgcolor="#c724b1" style="border-radius:999px;background:#c724b1;">
        <a href="{link}" style="display:inline-block;padding:14px 32px;font-family:ui-sans-serif,\
system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;\
font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">{cta}</a>
      </td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:24px 32px 36px 32px;font-family:ui-sans-serif,system-ui,-apple-system,\
'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.6;color:#bdb2c6;">
    <p style="margin:0 0 12px 0;">{validity}</p>
    <p style="margin:0 0 20px 0;word-break:break-all;"><a href="{link}" \
style="color:#ff7ee3;text-decoration:underline;">{link}</a></p>
    <p style="margin:0;border-top:1px solid #2e2557;padding-top:16px;">{footer}</p>
  </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>
"""
