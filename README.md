# FuegoLAB

Piattaforma multi-agente self-hosted (Bun + Hono + SQLite/Drizzle + Better Auth + Pi SDK + PWA React).
Un unico Core (chat multi-sessione, SSE, HITL Propose & Commit) condiviso tra le app (`books`, `fitness`) e la CLI `fuego`.

## Workspace

- `shared/` — tipi e contratti condivisi (`@fuegolab/shared/*`)
- `server/` — backend Bun + Hono + Drizzle + Pi SDK
- `web/` — PWA React + Vite + Tailwind v4
- `cli/` — CLI `fuego` sui domain service

## Avvio rapido (sviluppo, richiede Bun >= 1.4)

```bash
bun install
cp .env.example .env            # compila segreti e chiavi API
bun run db:migrate              # applica le migration SQLite
bun run dev:server              # backend Hono su :3000
bun run dev:web                 # frontend Vite su :5173 (proxy /api -> :3000)
bun run typecheck && bun test   # verifica tipi e test offline (< 15 s)
```

## Test, Smoke ed E2E

- **Suite offline (`bun test`)**: gira senza rete e senza chiavi API usando DB SQLite temporanei, `FakeAgentSession` e fixture Google Books salvate (`server/src/core/testing/`). Include i golden transcript SSE (`server/src/core/__tests__/fixtures/golden/`, rigenerabili con `GOLDEN_UPDATE=1`, vedi il README lì), il property-based sul reducer (`shared/src/__tests__/sseReducer.property.test.ts`) e i test di caos (`server/src/core/__tests__/chaos.test.ts`); due casi sono `test.skip` in attesa dei ticket 123/125 (turni durevoli e `TURN_TIMEOUT`).
- **Contract test Pi SDK (`bun run test:contract`)**: fuori da `bun test`, verifica il contratto reale di `@earendil-works/pi-coding-agent@1.8.0` (tool attivi esatti, fine turno su `agent_settled`, `getContextUsage().tokens`, `abort()` che risolve). Senza chiave API esce 0 con `skipped`: non deve mai girare in CI senza segreti.
- **Smoke test reale (`bun run smoke`)**: fuori da `bun test`, usa `@earendil-works/pi-coding-agent` con una copia isolata di `~/.pi/agent` (o `AGENT_DIR` / `OPENCODE_API_KEY`) e verifica che `agent_settled` arrivi 1 sola volta dopo `tool_execution_end`.
- **E2E (`scripts/e2e.sh`)**: flusso `curl` login → chat → `turn_end` → `pending_actions` → confirm → `/api/books` contro `BASE_URL` (default `http://127.0.0.1:3000`). In locale senza chiavi API si può avviare prima il finto con `bun run server/scripts/e2e-fake-server.ts`.

Per rigenerare le icone PWA in `web/public/icons/` dal master del logo: `bun web/scripts/import-logo.ts`, con il master
ridotto in `docs/brand/logo-fuegolab-1024.png` (il PNG 4096² originale non entra nel repo).

## Deploy (produzione su `mate`)

1. Prepara la directory dati sul server **prima** del primo `up` (evita che Docker crei `./data` come `root:root`):

```bash
cd /srv/fuegolab
mkdir -p data/{sessions,covers,pi-home}
chown -R "${PUID:-1000}:${PGID:-1000}" data
```

2. Crea `.env` da `.env.example` con permessi `600` (e fine riga LF), compilando `BETTER_AUTH_SECRET` (`openssl rand -base64 32`), `INVITE_CODE` (≥ 12 caratteri), `OPENCODE_API_KEY` e `GOOGLE_BOOKS_API_KEY`:

```bash
cp .env.example .env
chmod 600 .env
sed -i 's/\r$//' .env
```

3. Costruisci e avvia il container, poi esponi la porta `3000` sulla tailnet alla `:8444` (senza toccare `:443`, `:8443`, `:10000`):

```bash
cd /srv/fuegolab && docker compose up -d --build
sudo tailscale serve --bg --https=8444 3000
tailscale serve status
curl -s https://mate.hyena-alphard.ts.net:8444/api/health
```

4. Aggiornamento successivo (le migration SQLite girano all'avvio dentro `server/src/index.ts`):

```bash
cd /srv/fuegolab && git pull && docker compose up -d --build
```

5. Backup sicuro con SQLite WAL (mai `cp` a caldo su `app.db`):

```bash
sqlite3 /srv/fuegolab/data/app.db ".backup /tmp/fuegolab-app.db"
```

6. Backup automatico: `scripts/fuegolab-backup.service` + `scripts/fuegolab-backup.timer`
   (copia `scripts/backup.sh` sul server, `systemctl daemon-reload`, `systemctl enable --now fuegolab-backup.timer`).
   Procedura completa di deploy e migrazione del nome: `docs/spec/06-deploy.md`.

## Mappa di lavoro

- Mappa e stato: `.scratch/wayfinder/map.md`
- Ticket e dipendenze: `.scratch/wayfinder/tickets/` (`bash .scratch/wayfinder/frontier.sh`)
- Specifica tecnica e deploy: `docs/spec/` e `docs/spec/06-deploy.md`
