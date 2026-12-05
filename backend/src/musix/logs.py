"""Journal de l'app, partagé par l'API et le worker (D-035).

Objectif : diagnostiquer vite. Chaque ligne porte l'identifiant de la requête (renvoyé au
client dans l'en-tête X-Request-ID) : une erreur signalée sur le téléphone se retrouve d'un
`grep`. Texte lisible en dev ; JSON (une ligne par événement, pour `jq`) en prod, sur la sortie
standard (docker logs) ET dans `<data>/logs/musix.log` (5 fichiers de 10 Mo).

Jamais journalisé : mots de passe, cookies, jetons, en-têtes d'authentification.
"""

from __future__ import annotations

import json
import logging
import logging.handlers
from contextvars import ContextVar
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

#: Identifiant de la requête HTTP en cours (posé par RequestLogMiddleware).
request_id: ContextVar[str | None] = ContextVar("request_id", default=None)

_MARK = "_musix_handler"
#: Loggers configurés : l'app, et arq (début / fin / échec des tâches du worker).
_LOGGERS = ("musix", "arq")
#: Champs standards d'un LogRecord (le reste = données structurées passées via `extra=`).
_STANDARD = set(vars(logging.makeLogRecord({}))) | {"message", "asctime", "request_id"}


class _ContextFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id.get()
        return True


def _extra(record: logging.LogRecord) -> dict[str, Any]:
    return {k: v for k, v in vars(record).items() if k not in _STANDARD and not k.startswith("_")}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        data: dict[str, Any] = {
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        rid = getattr(record, "request_id", None)
        if rid:
            data["request_id"] = rid
        data.update(_extra(record))
        if record.exc_info:
            data["exc"] = self.formatException(record.exc_info)
        return json.dumps(data, ensure_ascii=False, default=str)


class TextFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        rid = getattr(record, "request_id", None)
        extra = " ".join(f"{k}={v}" for k, v in _extra(record).items())
        line = (
            f"{datetime.fromtimestamp(record.created):%H:%M:%S} {record.levelname:<7} "
            f"{record.name} · {record.getMessage()}"
            + (f"  [{extra}]" if extra else "")
            + (f"  #{rid}" if rid else "")
        )
        if record.exc_info:
            line += "\n" + self.formatException(record.exc_info)
        return line


def configure_logging(
    *,
    level: str = "INFO",
    fmt: str = "text",
    log_dir: Path | None = None,
) -> None:
    """Idempotent : reconfigure proprement (rechargements, tests)."""
    formatter: logging.Formatter = JsonFormatter() if fmt == "json" else TextFormatter()
    handlers: list[logging.Handler] = [logging.StreamHandler()]
    if log_dir is not None:
        try:
            log_dir.mkdir(parents=True, exist_ok=True)
            handlers.append(
                logging.handlers.RotatingFileHandler(
                    log_dir / "musix.log",
                    maxBytes=10 * 1024 * 1024,
                    backupCount=5,
                    encoding="utf-8",
                )
            )
        except OSError:
            logging.getLogger("musix").warning("journal fichier impossible dans %s", log_dir)
    for handler in handlers:
        handler.setFormatter(formatter)
        handler.addFilter(_ContextFilter())
        setattr(handler, _MARK, True)
    for name in _LOGGERS:
        logger = logging.getLogger(name)
        for old in [h for h in logger.handlers if getattr(h, _MARK, False)]:
            logger.removeHandler(old)
            old.close()
        for handler in handlers:
            logger.addHandler(handler)
        logger.setLevel(level.upper())
        logger.propagate = False
