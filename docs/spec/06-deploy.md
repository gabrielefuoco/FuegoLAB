# 06 · Deploy

Riferimento: `transcript.txt:1745-2154`.

## Forma

Un solo container multi-stage, un solo volume, un solo processo.

```
host (mate)                        container                    volume ./data
/srv/<progetto>/                   bun runtime :3000             app.db (+ -wal, -shm)
  docker-compose.yml         →      Hono: auth, API, SSE,    →    sessions/<user>/<app>/<agent>/<chat>.jsonl
  .env                             PWA statica                   covers/<user>/<book>.jpg
  data/                                                          pi-home/  (agentDir vuoto del container, nessun segreto)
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
mkdir -p data/{sessions,covers,pi-home}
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
PUID=1000
PGID=1000
BETTER_AUTH_URL=https://mate.hyena-alphard.ts.net:8444
TRUSTED_ORIGINS=https://mate.hyena-alphard.ts.net:8444
BETTER_AUTH_SECRET=<openssl rand -base64 32>
SIGNUP_MODE=invite          # invite | closed | open
INVITE_CODE=<codice robusto, ≥ 12 caratteri>
LLM_PROVIDER=opencode-go            # letto da env.ts, passato a ModelRuntime.getModel()
LLM_MODEL=deepseek-v4.1-flash
OPENCODE_API_KEY=<chiave del provider>   # l'unico segreto: resta solo nel .env dell'host
GOOGLE_BOOKS_API_KEY=<obbligatoria: senza, l'API risponde 429 alla prima richiesta>
```

**Non c'è `PI_CODING_AGENT_DIR` e non c'è nessun `pi-config`.** Verificato con due probe: con un
`agentDir` completamente vuoto e la sola `OPENCODE_API_KEY`, il catalogo modelli è già dentro il
pacchetto e `ModelRuntime.getModel("opencode-go", "deepseek-v4.1-flash")` risolve.

`PI_PROVIDER` e `PI_MODEL` **non** sono rispettati dall'SDK (sono variabili della CLI): provider e modello
si passano in codice (`model` + `modelRuntime`), altrimenti la sessione cade in silenzio su
`google/gemini-4-argon`, cioè su un altro account.

## Provider Pi dentro il container

Nessuna configurazione di Pi da montare. L'`agentDir` del container è una directory **vuota e dedicata**
(`/app/data/pi-home`) e le credenziali arrivano da `OPENCODE_API_KEY`. Conseguenze:

- il container non legge né scrive `~/.pi/agent` dell'host: nessuna collisione con la CLI del mate;
- ruotare la chiave = una riga del `.env` e un `restart`;
- `data/` non contiene segreti, quindi il backup non deve escludere nulla per sicurezza — ma il `.env`
  non va committato né backuppato in chiaro;
- `agents/`, `extensions/`, `missions/` della CLI restano fuori: l'agente vede solo i tool che gli
  passiamo.

## HTTPS e PWA

Il mate ha **già** tutto il 443 occupato: `funnel` serve `/` → `:7860` e `/gym/` → `:8090`; `serve` ha
`:10000` → `:3160` e `:8443` → `:3140`. Quindi l'app prende una porta dedicata:

```bash
sudo tailscale serve --bg --https=8444 3000
tailscale serve status      # → https://mate.hyena-alphard.ts.net:8444
```

Tailnet only: nessuna esposizione su Internet, nessuna collisione con il path `/gym/`. Se un giorno
servirà l'accesso a chi non ha Tailscale: `sudo tailscale funnel --bg --https=8444 3000`, senza toccare
l'app — la difesa resta il login Better Auth + `SIGNUP_MODE=invite`.

Tre dettagli che evitano bug subdoli:

1. **Cookie Secure dietro proxy**: Tailscale termina TLS e inoltra in HTTP con `X-Forwarded-Proto`.
   Con `BETTER_AUTH_URL=https://…` corretto Better Auth emette cookie `Secure; HttpOnly; SameSite=Lax`
   coerenti con l'URL visto dal browser.
2. **Installazione PWA**: sempre via `https://mate.hyena-alphard.ts.net:8444`, mai via IP `100.x.y.z` e
   mai dal `:443` (dove c'è un'altra app).
3. **Backup SQLite con WAL**: mai `cp` di `app.db` a caldo. Usare `sqlite3 … ".backup …"` e poi
   sincronizzare `sessions/` e `covers/`. Esiste la skill `backup-drive`: il backup va impostato come
   timer systemd sul mate, non lasciato a un cron scritto a mano.
   Il `.env` dell'host (con `OPENCODE_API_KEY`, `BETTER_AUTH_SECRET`, `INVITE_CODE`) **non** va nel
   backup cloud né nel repo: è l'unico posto in cui vivono i segreti. Il volume `data/` non ne contiene.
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

## Trappola operativa: `sqlite3` da CLI e le foreign key

La CLI `sqlite3` ha **`PRAGMA foreign_keys = OFF` di default**. Un `DELETE FROM user;` eseguito a mano
**non** fa scattare i `ON DELETE CASCADE`: le righe figlie restano, e il DB si riempie di dati orfani che
nessun endpoint sa più leggere né cancellare.

Regola: ogni intervento manuale sul DB parte con

```bash
sqlite3 /srv/personal-os/data/app.db "PRAGMA foreign_keys=ON; …"
```

oppure, per uno script, `.pragma foreign_keys=ON` per prima cosa. Il server non è affetto (imposta il
pragma all'apertura), ma il tooling di manutenzione sì.

Nota per il futuro: la **cancellazione di un utente** non è ancora un endpoint. Quando la si farà, deve
(a) cancellare la riga `user` con le FK attive, (b) rimuovere `sessions/<userId>/` e `covers/<userId>/`, e
(c) revocare i suoi `api_tokens`. Farla «a mano» oggi significa ripetere esattamente questo errore.

## Manutenzione manuale del DB: due regole, non negoziabili

Il 2026-12-10 un `delete from user` **senza filtro** ha cancellato l'account reale dell'utente e le sue
chat. I backup non lo coprivano (erano precedenti alla registrazione). Non deve ripetersi.

1. **Mai un `DELETE` senza `WHERE` su una tabella di persone.** Nemmeno «tanto c'è un utente solo».
   Il filtro si scrive con **apici singoli** — le doppie virgolette in SQL sono *identificatori*, quindi
   `where email = "x@y.z"` non cancella niente e lascia credere di aver fatto il lavoro:
   ```bash
   ssh mate "sqlite3 /srv/personal-os/data/app.db \"PRAGMA foreign_keys=ON; delete from user where email = 'x@y.z';\""
   ```
2. **Prima di ogni intervento distruttivo, uno snapshot a caldo**, con lo stesso comando del timer:
   ```bash
   ssh mate 'cd /srv/personal-os && systemctl start personal-os-backup.service'
   ```
   Il timer gira una volta al giorno alle 04:18: tutto ciò che accade tra le 04:18 e le 04:18 successive
   **non è in nessun backup**. Per questo lo snapshot manuale prima di toccare i dati non è una formalità.

Se un account viene perso senza backup: i **JSONL** delle sessioni stanno su
`data/sessions/<userId>/<app>/<agent>/<chat>/` e contengono la conversazione completa. Non si recuperano
invece password, profilo fitness, libri e stato delle card HITL (stanno solo nel DB).

## Officina degli agenti (servizio `sandbox`)

`docker compose up -d --build` avvia due container: `personal-os` (l'app, con i segreti) e
`pos-sandbox` (dove girano i comandi degli agenti).

```yaml
sandbox:
  user: "${PUID}:${PGID}"
  read_only: true
  tmpfs: [/tmp]
  cap_drop: [ALL]
  security_opt: [no-new-privileges]
  mem_limit: 512m
  cpus: 1
  volumes: [./data/workspaces:/work]
  networks: [sandbox-net]     # internal: true → niente internet
```

Nessun `env_file`: il sandbox **non ha** `BETTER_AUTH_SECRET` né chiavi API (verificato:
`env` dentro un comando mostra solo PATH/HOME/TMPDIR/LANG/TERM). Non vede `/app`.

**Primo avvio su una macchina nuova**: crea la cartella prima di avviare il sandbox,
altrimenti Docker la crea come `root` e l'app (uid 1000) non può scriverci:

```bash
mkdir -p data/workspaces && sudo chown -R "$(id -u):$(id -g)" data/workspaces
```

Gli agenti dichiarano cosa possono usare (`toolbox: { workspace, sandbox, skills }` nel
`BackendAgentDefinition`). Senza dichiarazione non hanno né `write` né `bash`. Se
`SANDBOX_URL`/`SANDBOX_TOKEN` mancano dal `.env`, il tool `bash` non viene aggiunto e
nulla si rompe.

L'immagine base ha `bash`, `coreutils`, `python3`. Per pandoc/ffmpeg/imagemagick:

```bash
docker compose build --build-arg WITH_TOOLS=1 sandbox && docker compose up -d sandbox
```

Limiti noti: un container condiviso fra utenti — un `cd` dentro un comando può leggere i
workspace degli altri (non i segreti, non l'host). Si chiude con un container per utente
quando arriva il secondo utente.

## Due modalità del sandbox (`SANDBOX_MODE`)

**`single`** — un container condiviso (`pos-sandbox`): senza root, rootfs in sola
lettura, `apt` impossibile. Si installa solo nel workspace
(`pip install --target ./lib`, `npm --prefix .`, binari in `./bin`).

**`agent`** (attuale) — il supervisor crea **un container per workspace**:

```
app ──HTTP(sandbox-net)──> pos-supervisor ──docker.sock──> pos-agent-<hash>
                                                          root, rete, 1g, 1 cpu
                                                          monta solo il suo workspace
```

- `apt-get update && apt-get install -y …` funziona ed è persistente (il filesystem del
  container sopravvive a stop/start);
- il container nasce al primo comando e **si ferma dopo 15 min** di inattività
  (`AGENT_IDLE_MS`), RAM a riposo zero;
- `POST /reset` con `{ cwd: "<userId>/<agentId>" }` distrugge il container: ambiente
  pulito in un comando, file del workspace intatti;
- **l'app non ha `docker.sock`**: ce l'ha solo `pos-supervisor`, che valida la chiave e
  impone limiti (`--memory`, `--cpus`, `--pids-limit`).

Le immagini: `pos-sandbox` e `personal-os-agent` vengono dallo stesso Dockerfile
(`sandbox/Dockerfile`), quindi hanno gli stessi strumenti. Il supervisor usa
`personal-os-agent`; dopo un rebuild va ri-taggata:

```bash
docker compose build && docker tag personal-os-sandbox:latest personal-os-agent:latest
```

### Quota e reset di un workspace

`SANDBOX_QUOTA_MB` (default 2048) blocca i comandi quando il workspace è pieno.
Per liberare solo le installazioni, tenendo note e output:

```bash
bun run reset:workspace <userId> <agentId>
```
