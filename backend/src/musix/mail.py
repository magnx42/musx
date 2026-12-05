"""Envoi d'emails (invitations) par SMTP, avec la bibliothèque standard."""

from __future__ import annotations

import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage

from musix.config import Settings


class MailNotConfiguredError(RuntimeError):
    """Aucun serveur SMTP configuré (MUSIX_SMTP_HOST / MUSIX_SMTP_FROM)."""


def mail_configured(settings: Settings) -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


@dataclass(frozen=True)
class InlineImage:
    """Image jointe et affichée dans le HTML (`<img src="cid:…">`) : rien à télécharger, donc
    visible même si le site est derrière Cloudflare Access."""

    cid: str
    data: bytes
    subtype: str = "png"


def send_mail(
    settings: Settings,
    to: str,
    subject: str,
    text: str,
    html: str | None = None,
    images: tuple[InlineImage, ...] = (),
) -> None:
    """Envoie un email (texte, et HTML s'il est fourni). Lève une exception si l'envoi échoue
    (à l'appelant d'informer)."""
    if not settings.smtp_host or not settings.smtp_from:
        raise MailNotConfiguredError
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    if html is not None:
        message.add_alternative(html, subtype="html")
        html_part = message.get_body(("html",))
        assert isinstance(html_part, EmailMessage)
        for image in images:
            html_part.add_related(
                image.data, maintype="image", subtype=image.subtype, cid=f"<{image.cid}>"
            )

    context = ssl.create_default_context()
    smtp: smtplib.SMTP
    if settings.smtp_security == "ssl":
        smtp = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=20, context=context)
    else:
        smtp = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20)
    with smtp:
        if settings.smtp_security == "starttls":
            smtp.starttls(context=context)
        if settings.smtp_username and settings.smtp_password:
            smtp.login(settings.smtp_username, settings.smtp_password.get_secret_value())
        smtp.send_message(message)
