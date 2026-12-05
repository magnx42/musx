# syntax=docker/dockerfile:1.7
# Build du front puis service statique par Caddy (qui fait aussi reverse proxy de l'API).
FROM node:26-slim AS build
RUN npm install -g pnpm@12
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM caddy:2-alpine
# Correctifs Alpine parus depuis l'image de base (openssl, busybox…).
RUN apk upgrade --no-cache
COPY --from=build /app/dist /srv
