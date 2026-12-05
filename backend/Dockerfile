# syntax=docker/dockerfile:1.7
# Image unique pour l'API et le worker. Épinglée en linux/amd64 : essentia (phase 4)
# ne publie des wheels Linux qu'en x86_64. Sur un Mac Apple Silicon elle tourne sous Rosetta.

ARG PYTHON_VERSION=3.13

FROM --platform=linux/amd64 ghcr.io/astral-sh/uv:0.12 AS uv

FROM --platform=linux/amd64 python:${PYTHON_VERSION}-slim-trixie AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev --no-install-project
COPY src ./src
COPY alembic ./alembic
COPY alembic.ini ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --frozen --no-dev
# Modèle de tempo (beat_this « final0 ») inclus dans l'image : sinon téléchargé au premier
# usage dans le cache de torch, hors d'atteinte d'un utilisateur sans dossier personnel
# inscriptible (analyse en échec en prod, D-045) — et l'analyse ne dépend plus du réseau.
RUN .venv/bin/python -c "import torch; from beat_this.inference import CHECKPOINT_URL as u; \
    torch.hub.load_state_dict_from_url(f'{u}/final0.ckpt', model_dir='/app/models', \
    file_name='beat_this-final0.ckpt', map_location='cpu')"
# Modèle de séparation du karaoké (Hybrid Demucs, D-050) : même raison, dans le cache de torch
# de l'image (TORCH_HOME, lecture seule à l'exécution).
RUN TORCH_HOME=/app/models/torch .venv/bin/python -c \
    "from torchaudio.pipelines import HDEMUCS_HIGH_MUSDB_PLUS as b; b.get_model()"

FROM --platform=linux/amd64 python:${PYTHON_VERSION}-slim-trixie AS runtime
# ffmpeg : découpe/tags/analyse. deno : runtime JS exigé par yt-dlp pour YouTube (2025+).
# upgrade : correctifs de sécurité Debian parus depuis l'image de base (openssl, zstd…).
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=denoland/deno:bin-2.9.8 /deno /usr/local/bin/deno
# uv : installe et met à jour yt-dlp dans un venv sur le volume (sans rebuild de l'image).
COPY --from=uv /uv /usr/local/bin/uv
RUN useradd --system --uid 10001 --home /app musix && mkdir -p /data && chown musix /data
WORKDIR /app
COPY --from=build --chown=musix /app /app
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 MUSIX_DATA_DIR=/data \
    MUSIX_BEAT_CHECKPOINT=/app/models/beat_this-final0.ckpt TORCH_HOME=/app/models/torch \
    MUSIX_YTDLP_BIN=/data/tools/ytdlp/current/bin/yt-dlp MUSIX_YTDLP_IMPERSONATE=chrome \
    UV_CACHE_DIR=/data/tools/uv-cache UV_PYTHON_DOWNLOADS=never
USER musix
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
  CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4).status == 200 else 1)"]
ENTRYPOINT ["tini", "--"]
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn --factory musix.main:app_factory --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips '*' --timeout-graceful-shutdown 5"]
