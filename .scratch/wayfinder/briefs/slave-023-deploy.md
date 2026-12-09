Sei un ingegnere che mette in produzione. Repo: `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Il backend gira sul server di casa (`mate`) e risponde in HTTPS dalla tailnet. Chiude il ticket `023` in
`.scratch/wayfinder/tickets/023-docker-deploy-mate.md`. È l'ultimo passo di M0.

ACCESSO AL SERVER
`ssh mate` funziona senza password (chiave `~/.ssh/id_ed25519_matebook`, utente `gabri`, uid 1000, gid
1000, nel gruppo `docker`). `sudo` funziona senza password per `tailscale`. Docker Compose v5.5.1,
git 2.47.3. **163 GB liberi**. La porta 3000 è libera; la **8444 è libera** ma il 443 è già occupato da
altre app (funnel su `/` e `/gym/`): non toccare la configurazione esistente di Tailscale.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/023-docker-deploy-mate.md`.
2. `docs/spec/06-deploy.md` — **tutto**. Contiene Dockerfile, compose, variabili, i due errori da non
   fare (`CMD` con `sh -c`, `./data` creata da Docker come root), Tailscale, backup.
3. `docs/research/scaffold-report.md` e `docs/research/chat-sse-report.md` per sapere com'è fatto il codice.
4. `.scratch/wayfinder/tickets/011-grilling-forma-del-deploy.md` — la **Resolution**: path, porta,
   esposizione, provenienza delle credenziali, aggiornamento.

LAVORO — nel repo
1. `Dockerfile` multi-stage su `oven/bun:1-slim`: (a) deps con `bun install --frozen-lockfile`;
   (b) build web con `bun --cwd web run build`; (c) runner con `--production`, `USER bun`,
   `HEALTHCHECK` via `bun -e fetch`, e **`CMD ["bun", "server/src/index.ts"]`** — la migration la esegue
   `index.ts` all'avvio, quindi nessun `sh -c`. Se il build della web non passa perché la UI è ancora uno
   stub (siamo in M0), fai in modo che il Dockerfile non fallisca: documenta la scelta e lascia un
   `# TODO(M1)`.
2. `.dockerignore` (`node_modules`, `data`, `.env`, `web/dist`, `.git`, `*.pdf`).
3. `docker-compose.yml` nel repo: `container_name: personal-os`, `restart: unless-stopped`,
   `user: "${PUID:-1000}:${PGID:-1000}"`, `ports: ["127.0.0.1:3000:3000"]`, `env_file: .env`,
   volume `./data:/app/data`, `mem_limit: 1G`, e `logging.options` con `max-size: 10m` / `max-file: 3`.
4. `README`: aggiungi la sezione deploy (comandi esatti).

LAVORO — sul mate
5. Copia il repo in `/srv/personal-os/` **senza** `node_modules`, `data`, `.env` (usa `tar` in pipe su
   ssh: `tar -czf - --exclude node_modules --exclude data --exclude .env . | ssh mate 'mkdir -p /srv/personal-os && tar -xzf - -C /srv/personal-os'`).
6. Crea `data/{sessions,covers,pi-home}` e `chown -R 1000:1000 data` **prima** del primo `up`.
7. Crea `/srv/personal-os/.env` con `chmod 600`:
   - `BETTER_AUTH_SECRET`: generato con `openssl rand -base64 32` **sul mate**;
   - `INVITE_CODE`: generane uno robusto (≥ 12 caratteri) e **scrivilo nel report** (serve all'utente per
     registrarsi; non è una chiave di provider);
   - `BETTER_AUTH_URL` e `TRUSTED_ORIGINS`: `https://mate.hyena-alphard.ts.net:8444`;
   - `LLM_PROVIDER=opencode-go`, `LLM_MODEL=deepseek-v4.1-flash`;
   - `OPENCODE_API_KEY`: prendi il valore da `~/.pi/agent/auth.json` (chiave `opencode-go` → campo `key`)
     e scrivilo nel `.env` **sul mate**. **Non stamparlo** in nessun output, report o commit.
   - `GOOGLE_BOOKS_API_KEY`: se non disponibile, lascia un placeholder e **dillo nel report**: la ricerca
     libri risponderà con un errore esplicito finché non viene compilata. Non inventare una chiave.
8. `cd /srv/personal-os && docker compose up -d --build`, poi `sudo tailscale serve --bg --https=8444 3000`
   (non toccare `funnel` né le regole esistenti su 10000/8443).
9. Verifica dall'esterno: `curl -s https://mate.hyena-alphard.ts.net:8444/api/health`.

VERIFICA — deve essere eseguita e trascritta
- `/api/health` risponde `200` via HTTPS dalla tailnet.
- `POST /api/auth/sign-up/email` senza invito → `403`; con l'invito → `200` e cookie `__Secure-`.
- `GET /api/books` senza cookie → `401`.
- `docker compose restart`: il container torna su e `data/app.db` sopravvive.
- `docker compose down && up`: i dati sopravvivono (volume).
- dentro il container: `ls /app/data` mostra `app.db`, `sessions`, `covers`, `pi-home` e **nessun**
  `pi-config`; `env | grep -c OPENCODE` → 1 (la chiave arriva da env, non da file montati).
- i log del container **non** contengono la chiave (cerca il valore e conferma che non c'è).
- `tailscale serve status` mostra la riga `:8444` e **le regole esistenti intatte**.

OUTPUT
`docs/research/deploy-report.md` (max ~70 righe): comandi usati, trascrizione delle verifiche con gli
status, il codice invito generato, e **cosa manca per dichiarare M0 chiuso** (la chiave Google, e la
verifica del browser/cookie reale che nessuno ha ancora fatto).
Ultima riga: `REPORT: deploy — <una riga con l'esito>`, poi stampa solo quella.
