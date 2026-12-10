# syntax=docker/dockerfile:1

FROM oven/bun:1-slim AS deps
WORKDIR /app

COPY package.json bun.lock ./
COPY shared/package.json shared/package.json
COPY server/package.json server/package.json
COPY web/package.json web/package.json
COPY cli/package.json cli/package.json
COPY plugins/books/package.json plugins/books/package.json
COPY plugins/fitness/package.json plugins/fitness/package.json

RUN bun install --frozen-lockfile

FROM deps AS web-builder
WORKDIR /app

COPY tsconfig.base.json ./
COPY shared ./shared
COPY web ./web
COPY plugins ./plugins
COPY tsconfig.json ./

# TODO(M1): in M0 la web e' ancora uno stub minimal (web/src/App.tsx); verificare il build completo della PWA in M1.
RUN bun run --cwd web build

FROM oven/bun:1-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data \
    DB_PATH=/app/data/app.db \
    HOME=/app/data/pi-home

COPY package.json bun.lock ./
COPY shared/package.json shared/package.json
COPY server/package.json server/package.json
COPY web/package.json web/package.json
COPY cli/package.json cli/package.json
COPY plugins/books/package.json plugins/books/package.json
COPY plugins/fitness/package.json plugins/fitness/package.json

RUN bun install --frozen-lockfile --production

COPY shared ./shared
COPY server ./server
COPY plugins ./plugins
COPY tsconfig.json ./
COPY --from=web-builder /app/web/dist ./public

USER bun

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1))"]

# La migration gira sincronamente all'avvio dentro server/src/index.ts (nessun sh -c PID 1).
CMD ["bun", "server/src/index.ts"]
