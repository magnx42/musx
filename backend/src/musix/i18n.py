"""Langue des textes montrés aux utilisateurs (messages d'erreur, emails, notifications, CLI).

Une seule langue par instance, réglée par `MUSIX_LANGUAGE` (fr par défaut, ou en). Chaque texte
est écrit dans les deux langues à l'endroit où il sert : `t("Texte", "Text")`."""

from __future__ import annotations

from typing import Literal

Language = Literal["fr", "en"]

_language: Language = "fr"


def set_language(language: Language) -> None:
    global _language
    _language = language


def get_language() -> Language:
    return _language


def t(fr: str, en: str) -> str:
    """Le texte dans la langue de l'instance."""
    return en if _language == "en" else fr
