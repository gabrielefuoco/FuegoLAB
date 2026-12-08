# 06 · Deploy

Riferimento: `transcript.txt:1745-2154`.

## Forma

Un solo container multi-stage, un solo volume, un solo processo.

```
host (mate)                        container                    volume ./data
/srv/<progetto>/                   bun runtime :3000             app.db (+ -wal, -shm)
  docker-compose.yml         →      Hono: auth, API, SSE,    →    sessions/<user>/<app>/<agent>/<chat>.jsonl
  .env                             PWA statica                   covers/<user>/<book>.jpg
  data/                                                          pi-config/  (provider + credenziali)
```

Porta bindata su `127.0.0.1:3000`: non esposta in LAN, raggiunta solo dal proxy TLS di Tailscale.

## Immagine

```dockerfile
# 1 deps        oven/bun:1-slim, copia dei soli package.json + bun.lock, bun install --frozen-lockfile
# 2 web-builder copia shared/ + web/, bun --cwd web run build  →  web/dist
# 3 runner      copia shared/ + server/, --production, dist → ./public
#               mkdir -p /app/data/{sessions,covers,pi-config}, chown bun:bun, USER bun
#               HEALTHCHECK bun -e 'fetch("/api/health")…'
#               CMD migrate && bun server/src/index.ts
```

Base `oven/bun:1-slim` (glibc) e non Alpine: le dipendenze native di `bun:sqlite` e dell'SDK non
gradiscono musl.

## compose

```yaml
services:
  <progetto>:
    build: .
    container_name: <progetto>
    restart: unless-stopped
    user: "${PUID:-1000}:${PGID:-1000}"     # i file in ./data restano leggibili e backuppabili
    ports: ["127.0.0.1:3000:3000"]
    env_file: .env
    environment:
      - PORT=3000
      - DATA_DIR=/app/data
      - DB_PATH=/app/data/app.db
      - PI_CODING_AGENT_DIR=/app/data/pi-config
      - HOME=/app/data/pi-home
    volumes: ["./data:/app/data"]
    deploy: { resources: { limits: { memory: 1G } } }
```

## Variabili

```bash
PORT=3000
DATA_DIR=/app/data
DB_PATH=/app/data/app.db
PI_CODING_AGENT_DIR=/app/data/pi-config
PUID=1000
PGID=1000
BETTER_AUTH_URL=https://<mate>.<tailnet>.ts.net
TRUSTED_ORIGINS=https://<mate>.<tailnet>.ts.net
BETTER_AUTH_SECRET=<openssl rand -base64 32>
SIGNUP_MODE=invite          # invite | closed | open
INVITE_CODE=<codice robusto>
PI_DEFAULT_MODEL=           # opzionale, altrimenti quello di settings.json
GOOGLE_BOOKS_API_KEY=       # senza key le quote anonime sono basse e arrivano 429
```

## Provider Pi dentro il container

`data/pi-config/` deve contenere la configurazione che la CLI usa già (`settings.json`, `models.json`,
`auth.json` da `~/.pi/agent/`), oppure si monta quella directory. **Non** committare credenziali:
`data/` è in `.gitignore`.

## HTTPS e PWA

Tailscale Serve è già configurato sulla tailnet: `sudo tailscale serve --bg 3000`, verifica con
`tailscale serve status`. Funnel solo se serve l'accesso a chi non ha Tailscale installato: in quel
caso la protezione è interamente il login Better Auth + `SIGNUP_MODE=invite`.

Tre dettagli che evitano bug subdoli:

1. **Cookie Secure dietro proxy**: Tailscale termina TLS e inoltra in HTTP con `X-Forwarded-Proto`.
   Con `BETTER_AUTH_URL=https://…` corretto Better Auth emette cookie `Secure; HttpOnly; SameSite=Lax`
   coerenti con l'URL visto dal browser.
2. **Installazione PWA**: sempre via `https://<mate>.<tailnet>.ts.net`, mai via IP `100.x.y.z`.
3. **Backup SQLite con WAL**: mai `cp` di `app.db` a caldo. Usare `sqlite3 … ".backup …"` e poi
   sincronizzare `sessions/` e `covers/`. Esiste la skill `backup-drive`: il backup va impostato come
   timer systemd sul mate, non lasciato a un cron scritto a mano.

## Aggiornamento

```bash
cd /srv/<progetto> && git pull && docker compose up -d --build
```

La migration gira nel `CMD` prima del server, quindi un `--build` applica anche lo schema.

## Verifica di accettazione

- `curl -s https://<mate>.<tailnet>.ts.net/api/health` → `{"ok":true}`
- login dal telefono con invito, PWA installabile, icona sulla home
- messaggio in chat → streaming visibile, pillola del tool, card HITL, conferma → libro in libreria
- `docker compose restart` → la card non confermata è ancora lì
- backup: il file `.db` prodotto si apre con `sqlite3 … ".schema"` e contiene `books`
