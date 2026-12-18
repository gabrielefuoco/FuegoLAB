# syntax=docker/dockerfile:1

FROM oven/bun:1-slim AS deps
WORKDIR /app

COPY package.json bun.lock ./
COPY shared/package.json shared/package.json
COPY server/package.json server/package.json
COPY web/package.json web/package.json
COPY cli/package.json cli/package.json

COPY plugins ./plugins

RUN bun install --frozen-lockfile

FROM deps AS web-builder
WORKDIR /app

COPY tsconfig.base.json ./
COPY shared ./shared
COPY web ./web
COPY plugins ./plugins
COPY tsconfig.json ./

# La mappa Google Maps della Vista Viaggio (ticket 214) legge la chiave a build time
# (Vite la inlina nel bundle): si passano come build args da docker-compose.
ARG VITE_GOOGLE_MAPS_DEMO_KEY=
ARG VITE_GOOGLE_MAPS_MAP_ID=
ENV VITE_GOOGLE_MAPS_DEMO_KEY=$VITE_GOOGLE_MAPS_DEMO_KEY \
    VITE_GOOGLE_MAPS_MAP_ID=$VITE_GOOGLE_MAPS_MAP_ID

RUN bun run --cwd web build

FROM oven/bun:1-slim AS runner
WORKDIR /app

# I CLI del plugin Media (ticket 197/199) stanno DENTRO l'immagine: python3 + uv (il CLI
# `ytm` e' uno script PEP 723: `uv run plugins/media/server/ytm/ytm.py`) + `yt-dlp`
# (binario statico) — niente da installare sull'host del mate.
# `UV_CACHE_DIR` e' preriscaldato qui sotto: a runtime `uv run` trova le dipendenze
# (ytmusicapi, websocket-client) nel cache e non scarica niente.
COPY --from=ghcr.io/astral-sh/uv:0.13.17 /uv /uvx /usr/local/bin/

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data \
    DB_PATH=/app/data/app.db \
    HOME=/app/data/pi-home \
    UV_CACHE_DIR=/opt/uv-cache \
    UV_PYTHON_DOWNLOADS=never \
    YT_DLP_VERSION=2026.12.12

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL --retry 4 --retry-all-errors --retry-delay 2 -o /usr/local/bin/yt-dlp \
      "https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}/yt-dlp_linux" \
 && chmod +x /usr/local/bin/yt-dlp

# Lo slave Antigravity (ticket 217) e' un processo che il server lancia (PATH: `agy`,
# override `AGY_BIN`): sta nell'immagine, non sull'host. Il login (una volta) si fa con
# `docker exec -it fuegolab agy login --no-browser` e resta in `$HOME` = /app/data/pi-home
# (volume persistente): `AGY_HOME` non esiste, agy usa `~/.gemini/antigravity-cli`.
# Sta QUI (prima di server/web): un rebuild del web o del server non lo riscarica, e
# curl ritenta (il 2026-12-18 un DNS ballerino ha fatto fallire tutto il build).
RUN for attempt in 1 2 3 4; do \
      curl -fsSL --retry 2 --retry-delay 2 https://antigravity.google/cli/install.sh -o /tmp/agy-install.sh \
        && HOME=/opt/agy-install bash /tmp/agy-install.sh \
        && break; \
      echo "agy install: tentativo $attempt fallito, riprovo"; sleep 3; \
    done \
 && test -x /opt/agy-install/.local/bin/agy \
 && cp /opt/agy-install/.local/bin/agy /usr/local/bin/agy \
 && rm -rf /opt/agy-install /tmp/agy-install.sh \
 && agy --version

COPY package.json bun.lock ./
COPY shared/package.json shared/package.json
COPY server/package.json server/package.json
COPY web/package.json web/package.json
COPY cli/package.json cli/package.json

COPY plugins ./plugins

RUN bun install --frozen-lockfile --production

COPY shared ./shared
COPY server ./server
COPY plugins ./plugins
COPY tsconfig.json ./

# Preriscalda il cache di uv con le dipendenze del CLI `ytm` (PEP 723) e verifica che
# `ytm` e `yt-dlp` girino nell'immagine. Poi il cache torna leggibile a tutti.
# Prima della copia del web: cambia solo se cambiano plugins/server.
RUN YTM_DATA_DIR=/tmp/ytm-smoke uv run plugins/media/server/ytm/ytm.py --help > /dev/null \
 && yt-dlp --version > /dev/null \
 && rm -rf /tmp/ytm-smoke \
 && chown -R bun:bun /opt/uv-cache && chmod -R u+rwX /opt/uv-cache

COPY --from=web-builder /app/web/dist ./public

USER bun

EXPOSE 3000

# start-period 45s: le migration girano sincrone dentro index.ts e un rebuild lungo
# (backfill, ALTER TABLE con rebuild) non deve far uccidere il container a meta' migration.
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1))"]

# La migration gira sincronamente all'avvio dentro server/src/index.ts (nessun sh -c PID 1).
# Se ci sono migration pendenti, prima di applicarle viene creato un backup
# VACUUM INTO /app/data/pre-migrate-<timestamp>.db; se il backup fallisce il container
# esce invece di migrare. Per migration pesanti vedi docs/spec/06-deploy.md.
CMD ["bun", "server/src/index.ts"]
