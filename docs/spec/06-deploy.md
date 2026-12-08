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
#               USER bun  (niente chown su /app/data: è un bind mount)
#               HEALTHCHECK bun -e 'fetch("/api/health")…'
#               CMD ["bun", "server/src/index.ts"]   ← la migration gira DENTRO index.ts
```

Base `oven/bun:1-slim` (glibc) e non Alpine: le dipendenze native di `bun:sqlite` e dell'SDK non
gradiscono musl.

**Perché niente `sh -c` nel `CMD`** (`90-gaps.md` G-45): con `sh -c "migrate && bun index.ts"` il PID 1
è `sh`, che non inoltra `SIGTERM`. Il graceful shutdown non parte mai, `piSessionHost.disposeAll()` non
gira, e dopo 10 secondi Docker manda `SIGKILL` mentre WAL e i JSONL sono aperti. La migration va
eseguita all'avvio dentro `index.ts`, e il `CMD` deve essere un `exec` diretto su Bun.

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
    logging:
      options:
        max-size: "10m"      # senza questo i log riempiono il disco del mate
        max-file: "3"
    deploy: { resources: { limits: { memory: 1G } } }
```

**Prima del primo `up`**, sull'host:

```bash
mkdir -p data/{sessions,covers,pi-config,pi-home}
chown -R "${PUID:-1000}:${PGID:-1000}" data
```

Se `./data` non esiste, è Docker a crearla come `root:root` e il container non può scrivere `app.db`
né `pi-home` (`90-gaps.md` G-46). `pi-home` è indispensabile: è l'`HOME` di Bun e il Dockerfile del
transcript lo dimentica.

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
   **`pi-config/` è escluso dal backup**: contiene `auth.json` con le chiavi del provider in chiaro.
   Va salvato altrove, o su un remote cifrato.
   Nota sulla finestra di snapshot: `sqlite3 .backup` fotografa il DB a T0 e `rsync` copia i file a T1;
   una cancellazione tra T0 e T1 produce righe senza JSONL. Il restore deve tollerare i file mancanti.

## Aggiornamento

```bash
cd /srv/<progetto> && git pull && docker compose up -d --build
```

La migration gira dentro `server/src/index.ts` all'avvio, quindi un `--build` applica anche lo schema.

## Verifica di accettazione

- `curl -s https://<mate>.<tailnet>.ts.net/api/health` → `{"ok":true}`
- login dal telefono con invito, PWA installabile, icona sulla home
- messaggio in chat → streaming visibile, pillola del tool, card HITL, conferma → libro in libreria
- `docker compose restart` → la card non confermata è ancora lì
- backup: il file `.db` prodotto si apre con `sqlite3 … ".schema"` e contiene `books`
