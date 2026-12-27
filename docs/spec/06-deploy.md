# 06 · Deploy

Riferimento: `transcript.txt:1745-2154`.

## Forma

Un solo container multi-stage, un solo volume, un solo processo.

```
host (mate)                        container                    volume ./data
/srv/<progetto>/                   bun runtime :3000             app.db (+ -wal, -shm)
  docker-compose.yml         →      Hono: auth, API, SSE,    →    sessions/<user>/<app>/<agent>/<chat>.jsonl
  .env                             PWA statica                   covers/<user>/<book>.jpg
  data/                                                          uploads/   (allegati)
                                                                 workspaces/<user>/<agent>/  (file degli agenti)
                                                                 pi-home/  (agentDir vuoto del container, nessun segreto)
```

Porta bindata su `127.0.0.1:3000`: non esposta in LAN, raggiunta solo dal proxy TLS di Tailscale.

## Immagine

```dockerfile
# 1 deps        oven/bun:1-slim, copia dei soli package.json + bun.lock, bun install --frozen-lockfile
# 2 web-builder copia shared/ + web/, bun --cwd web run build  →  web/dist
# 3 runner      copia shared/ + server/, --production, dist → ./public
#               USER bun  (niente chown su /app/data: è un bind mount)
#               HEALTHCHECK bun -e 'fetch("/api/health")…'  (--start-period=45s)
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
MAX_CONCURRENT_TURNS=4              # tetto ai turni simultanei: il quinto nasce failed con PROVIDER_BUSY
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
   archiviare `sessions/`, `covers/`, `uploads/` e `workspaces/`. Esiste la skill `backup-drive`: il
   backup va impostato come timer systemd sul mate, non lasciato a un cron scritto a mano.
   Il `.env` dell'host (con `OPENCODE_API_KEY`, `BETTER_AUTH_SECRET`, `INVITE_CODE`) **non** va nel
   backup cloud né nel repo: è l'unico posto in cui vivono i segreti. Il volume `data/` non ne contiene.
   Nota sulla finestra di snapshot: `sqlite3 .backup` fotografa il DB a T0 e il `tar` copia i file a T1;
   una cancellazione tra T0 e T1 produce righe senza JSONL. Il restore deve tollerare i file mancanti.

## Aggiornamento

```bash
cd /srv/<progetto> && git pull && docker compose up -d --build
```

Nota (2026-12-27): su `mate`, `/srv/fuegolab` **non è un checkout git** (niente `.git`): il
`git pull` lì risponde `fatal: not a git repository`. In pratica i file si copiano dal repo locale
(i sorgenti sono in sync con `main`: verificato via hash) e poi `docker compose up -d --build`.
Se un giorno si vuole il `git pull`, serve un deploy key o un token sul mate.

La migration gira dentro `server/src/index.ts` all'avvio, quindi un `--build` applica anche lo schema.

### Migration pesanti (e backup pre-migration)

`HEALTHCHECK` ha `--start-period=45s` (era 15s): un rebuild lungo (backfill, `ALTER TABLE` con
rebuild, indice nuovo su una tabella grande) non deve far uccidere il container a metà migration.
Sopra i ~45 s il rischio torna, e in quel caso si migra **fuori** dal ciclo di vita del container:

```bash
cd /srv/fuegolab
docker compose stop fuegolab
docker compose run --rm fuegolab bun run db:migrate   # migration applicate a mano, output visibile
docker compose up -d
```

`docker compose up -d --build` resta la via normale per le migration leggere.

Cosa fa il codice prima di applicare le migration (`server/src/core/db/migrate.ts`):

1. confronta `server/drizzle/meta/_journal.json` con la tabella `__drizzle_migrations`
   (`pendingMigrations` in `server/src/core/db/migrationGuard.ts`);
2. **solo** se ci sono migration pendenti e il DB contiene già tabelle applicative, crea
   `data/pre-migrate-<timestamp>.db` con `VACUUM INTO`;
3. se il backup fallisce (disco pieno, permessi, DB illeggibile) **non migra**: esce con errore
   esplicito che riporta spazio libero e path del file, e il container resta giù invece di girare
   con uno schema incompleto;
4. se non c'è nulla di pendente non crea nessun file: `up -d` resta un no-op sul filesystem.

Costo dello spazio: il backup raddoppia temporaneamente `app.db`, e se ne accumulano uno per ogni
deploy con migration pendenti. Sono file piccoli ma vanno guardati: `ls -lt /srv/fuegolab/data/pre-migrate-*.db`
e, a migrazione verificata, si possono rimuovere a mano (non c'è rotazione automatica).

Le soglie numeriche per cui SQLite smette di bastare (dimensione di `app.db`, durata delle
migration all'avvio, `SQLITE_BUSY`, latenza di scrittura) sono in `docs/spec/09-soglie-sqlite.md`,
insieme alla regola «mai specificità SQLite fuori da `server/src/core/db/`» e al test che la impone.

## Backup: cosa finisce nell'archivio

`scripts/backup.sh` (timer systemd `fuegolab-backup.timer`, `HOST_APP_DIR=/srv/fuegolab`) produce in
`backups/daily` e `backups/weekly` due file per esecuzione:

- `app-<stamp>.db` — snapshot a caldo con `sqlite3 .backup` + `PRAGMA integrity_check`;
- `files-<stamp>.tar.gz` — `sessions/`, `covers/`, `uploads/` (allegati) e `workspaces/` (file
  prodotti dagli agenti).

Esclusioni volute, elencate come *installazioni note* e non come "qualsiasi cartella con quel nome":

- `workspaces/<user>/<agent>/{lib,node_modules,.cache,.local}` — dipendenze e cache ricreabili
  (`RESETTABLE_SUBDIRS` in `server/src/core/workspace/usage.ts`). Le esclusioni sono ancorate alla
  radice del workspace: un `lib/` più in profondità (es. `workspaces/<user>/<agent>/progetti/lib/`)
  resta **dentro** il backup;
- `pi-home/` (contiene `auth.json`), `.env*`, `*.db-wal` / `*.db-shm` — mai nel backup, locale o
  remoto. Lo script verifica il listing dell'archivio e lo rifiuta se uno di questi è finito dentro.

Prerequisito sull'host: **`sqlite3` deve essere installato** (la CLI, non solo il modulo di Bun).
Su Debian/Ubuntu:

```bash
sudo apt-get update && sudo apt-get install -y sqlite3
sqlite3 --version
```

Se manca, lo script esce subito con un errore che dice come installarlo — non produce un backup senza
DB, e quindi non sovrascrive la rotazione con un archivio mutilo.

## Migrazione del nome (`Personal OS` → `FuegoLAB`)

Da eseguire **una sola volta** sul mate, con l'app ferma. Il nome cambia in tre punti che non si
aggiornano da soli: la directory dell'host (`/srv/personal-os` → `/srv/fuegolab`), i nomi dei
container/servizi compose, e le unit systemd del backup. Se si dimentica il terzo, dopo il `mv` il
timer continua a chiamare `/srv/personal-os/scripts/backup.sh` e i backup falliscono in silenzio
(`systemctl list-timers` mostra il timer «attivo» lo stesso).

```bash
# 1. Ferma tutto quello che scrive su ./data
cd /srv/personal-os && docker compose down

# 2. Backup a caldo PRIMA di toccare i path (service del repo, non il timer)
sudo cp /srv/personal-os/scripts/backup.sh /tmp/backup.sh
sudo bash /tmp/backup.sh            # usa HOST_APP_DIR=/srv/personal-os
ls /srv/personal-os/backups/daily

# 3. Rinomina la directory: dati, workspace e .env si spostano insieme
sudo mv /srv/personal-os /srv/fuegolab
cd /srv/fuegolab

# 4. Aggiorna il .env (path dell'host e hostname del supervisor; con SANDBOX_MODE=single
#    l'hostname e' fuegolab-sandbox)
sudo sed -i \
  -e 's|/srv/personal-os|/srv/fuegolab|g' \
  -e 's|^SANDBOX_URL=.*|SANDBOX_URL=http://fuegolab-supervisor:7100|' \
  -e 's|gdrive:personal-os-backups|gdrive:fuegolab-backups|' \
  .env
grep -E 'WORKSPACES_HOST_DIR|SANDBOX_URL|BACKUP_REMOTE' .env

# 5. Aggiorna systemd: nuove unit, vecchie rimosse
sudo systemctl disable --now personal-os-backup.timer 2>/dev/null || true
sudo cp scripts/fuegolab-backup.service scripts/fuegolab-backup.timer /etc/systemd/system/
sudo rm -f /etc/systemd/system/personal-os-backup.service /etc/systemd/system/personal-os-backup.timer
sudo systemctl daemon-reload
sudo systemctl enable --now fuegolab-backup.timer
systemctl list-timers 'fuegolab-backup*'

# 6. Ricostruisci con i nuovi nomi (immagine `fuegolab-agent`, container `fuegolab*`)
docker compose up -d --build
docker compose build --profile tools agent-image     # ri-tagga fuegolab-agent

# 7. I container degli agenti del ciclo precedente hanno la vecchia label:
#    il supervisor cerca solo `fuegolab.agent=1`, quindi vanno rimossi a mano.
docker ps -aq --filter label=pos.agent=1 | xargs -r docker rm -f
```

Verifica (tutta a mano, nell'ordine):

1. `curl -s https://mate.hyena-alphard.ts.net:8444/api/health` → `{"ok":true}`;
2. login dal browser (la sessione cookie non dipende dal nome, l'account resta lo stesso);
3. una chat nuova: streaming visibile e messaggio persistito;
4. una conferma HITL (es. aggiungere un libro) → il dato compare nella sua app;
5. `systemctl list-timers 'fuegolab-backup*'` mostra il prossimo trigger e
   `sudo systemctl start fuegolab-backup.service` produce file nuovi in `backups/daily/`;
6. restore di prova: apri l'ultimo `backups/daily/app-*.db` con
   `sqlite3 <file> ".tables"` e verifica che ci siano `user`, `chat_sessions`, `books`.

Effetti sui client (nessun intervento richiesto, ma va saputo):

- la CLI diventa `fuego`; legge ancora `~/.config/pos/credentials.json` se
  `~/.config/fuegolab/credentials.json` non esiste, e accetta `POS_TOKEN` come fallback di
  `FUEGO_TOKEN`. Il primo `fuego auth login` scrive solo il file nuovo (`0600`);
- i token `pos_` già emessi continuano ad autenticare (il parser accetta entrambi i prefissi)
  finché non scadono o vengono revocati; quelli nuovi nascono `fuego_`;
- la PWA installata si aggiorna sul posto: il manifest ha `id: "/"` e `start_url` invariato,
  quindi non compare una seconda icona;
- tema e accento scelti restano: le chiavi `personal-os:*` sono lette come fallback di
  `fuegolab:*` (che è dove si scrive da ora in poi).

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
sqlite3 /srv/fuegolab/data/app.db "PRAGMA foreign_keys=ON; …"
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
   ssh mate "sqlite3 /srv/fuegolab/data/app.db \"PRAGMA foreign_keys=ON; delete from user where email = 'x@y.z';\""
   ```
2. **Prima di ogni intervento distruttivo, uno snapshot a caldo**, con lo stesso comando del timer:
   ```bash
   ssh mate 'cd /srv/fuegolab && systemctl start fuegolab-backup.service'
   ```
   Il timer gira una volta al giorno alle 04:18: tutto ciò che accade tra le 04:18 e le 04:18 successive
   **non è in nessun backup**. Per questo lo snapshot manuale prima di toccare i dati non è una formalità.

Se un account viene perso senza backup: i **JSONL** delle sessioni stanno su
`data/sessions/<userId>/<app>/<agent>/<chat>/` e contengono la conversazione completa. Non si recuperano
invece password, profilo fitness, libri e stato delle card HITL (stanno solo nel DB).

## Officina degli agenti (servizio `fuegolab-sandbox`)

`docker compose up -d --build` avvia due container: `fuegolab` (l'app, con i segreti) e
`fuegolab-sandbox` (dove girano i comandi degli agenti).

```yaml
fuegolab-sandbox:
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
docker compose build --build-arg WITH_TOOLS=1 fuegolab-sandbox && docker compose up -d fuegolab-sandbox
```

Limiti noti: un container condiviso fra utenti — un `cd` dentro un comando può leggere i
workspace degli altri (non i segreti, non l'host). Si chiude con un container per utente
quando arriva il secondo utente.

## Due modalità del sandbox (`SANDBOX_MODE`)

**`single`** — un container condiviso (`fuegolab-sandbox`): senza root, rootfs in sola
lettura, `apt` impossibile. Si installa solo nel workspace
(`pip install --target ./lib`, `npm --prefix .`, binari in `./bin`).

**`agent`** (attuale) — il supervisor crea **un container per workspace**:

```
app ──HTTP(sandbox-net)──> fuegolab-supervisor ──docker.sock──> fuegolab-agent-<hash>
                                                          root, rete, 1g, 1 cpu
                                                          monta solo il suo workspace
```

- `apt-get update && apt-get install -y …` funziona ed è persistente (il filesystem del
  container sopravvive a stop/start);
- il container nasce al primo comando e **si ferma dopo 15 min** di inattività
  (`AGENT_IDLE_MS`), RAM a riposo zero;
- `POST /reset` con `{ cwd: "<userId>/<agentId>" }` distrugge il container: ambiente
  pulito in un comando, file del workspace intatti (rotta manuale, resta sul token statico:
  vedi *Richieste firmate*);
- **l'app non ha `docker.sock`**: ce l'ha solo `fuegolab-supervisor`, che valida la chiave e
  impone limiti (`--memory`, `--cpus`, `--pids-limit`).

### Richieste firmate (`/exec`)

`SANDBOX_TOKEN` non è più una credenziale bearer: è il **segreto HMAC** condiviso da app,
`sandbox` e `supervisor`, e non viaggia sulla rete. Ogni `POST /exec` porta tre header:

| header | contenuto |
| --- | --- |
| `x-sandbox-signature` | HMAC-SHA256 esadecimale della canonica qui sotto |
| `x-sandbox-timestamp` | secondi epoch in cui la richiesta è stata firmata |
| `x-sandbox-nonce` | 16 byte casuali (hex), monouso |

```
HMAC-SHA256(secret, method + "\n" + path + "\n" + cwd + "\n" +
                    timestamp + "\n" + nonce + "\n" + sha256(body))
```

La canonica è identica in tre file, deliberatamente duplicati perché le immagini copiano
solo la propria cartella: `server/src/core/sandbox/hmac.ts` (firma),
`supervisor/auth.ts` e `sandbox/auth.ts` (verifica). `__tests__/hmac.test.ts` le confronta.

Cosa chiude, in pratica:

- **scadenza**: fuori da ±30 s sull'orologio la richiesta è rifiutata (401). App e container
  girano sullo stesso host, quindi l'orologio è lo stesso; la finestra serve se un giorno il
  supervisor finisce su un'altra macchina;
- **replay**: il nonce resta in cache 60 s e la seconda richiesta con lo stesso nonce è 401;
- **binding al workspace**: `cwd` (e `sha256(body)`, che la contiene) sono dentro la firma:
  una firma per `u1/file-editor` non esegue niente in `u2/altro`;
- il body alterato invalida la firma.

`/health` resta pubblico. `POST /reset` **resta sul token statico** `x-sandbox-token`: è
un'azione manuale dell'operatore (`curl -H "x-sandbox-token: …" -d '{"cwd":"<u>/<a>"}'`),
non una chiamata dell'app, e non esegue comandi dentro il container — lo butta via. Se un
giorno anche il reset dovrà essere firmato, si aggiunge un comando CLI che firma.

Rotazione del segreto: oggi è una chiave sola, quindi si cambia `SANDBOX_TOKEN` nel `.env`
e si riavviano **app, sandbox e supervisor** insieme (`docker compose up -d`). La doppia
chiave attiva (vecchia+nuova) è un follow-up: senza, la rotazione ha una finestra di
errori di pochi secondi, non un down.

Le immagini: `fuegolab-sandbox` e `fuegolab-agent` vengono dallo stesso Dockerfile
(`sandbox/Dockerfile`), quindi hanno gli stessi strumenti. Il supervisor usa
`fuegolab-agent`; dopo un rebuild va ri-taggata:

```bash
docker compose build && docker tag fuegolab-sandbox:latest fuegolab-agent:latest
```

### Reset di un workspace

Il workspace non ha quota: nessun limite, né per workspace né aggregato (decisione *Storage*).
Lo spazio usato compare nel pannello File dell'agente, che è una cifra, non una barra. Il disco
del server si gestisce a mano.
Per liberare solo le installazioni, tenendo note e output:

```bash
bun run reset:workspace <userId> <agentId>
```

Porta locale per cron e script (`docs/automation.md`). Spenta di default; `on` = «mi fido di ogni
processo di questo utente OS», perché il token API è leggibile da `~/.config/fuegolab/`:

```bash
AUTOMATION=off                       # on | off (default off → /api/v1/* risponde 404)
AUTOMATION_AGENTS=fitness/gym-coach,books/librarian
AUTOMATION_REQUESTS_PER_HOUR=30      # per token; le letture non consumano
```

## Servizi host per il Fitness VBT (ticket 257)

La misura VBT con AirPods (`Misura` nel pannello Palestra) parla con due servizi **host** sul
mate, non containerizzati in FuegoLAB: `airpods-bridge` (host, `127.0.0.1:8765` + tailnet `:8446`)
e l'analyzer VBT (`/srv/airpods-vbt`, `VBT_LISTEN_HOST=172.22.0.1`, porta `8766`). Il container
`fuegolab` li raggiunge via **gateway della rete Docker** (`172.22.0.1`, verificato con
`docker network inspect fuegolab_default`): `host.docker.internal` non risolve nel container e
`https://mate…:8446` va in timeout da lì, quindi niente `extra_hosts`/tailnet.

Variabili in `/srv/fuegolab/.env` (600, righe LF; i token si allineano a mano da
`/srv/airpods-bridge/.env` e `/srv/airpods-vbt/.env`, mai in repo/log/risposte):

```
AIRPODS_BRIDGE_URL=http://172.22.0.1:8765
AIRPODS_BRIDGE_TOKEN=<AB_TOKEN del bridge>
VBT_ANALYZER_URL=http://172.22.0.1:8766
VBT_ANALYZER_TOKEN=<VBT_ANALYZER_TOKEN dell'analyzer>
# VBT_DATA_DIR=/app/data/vbt   (default: DATA_DIR/vbt, dentro il volume ./data, nessun TTL)
```

Se la rete Docker viene ricreata con un'altra subnet, il gateway cambia: aggiornare i due URL
in `.env` e `VBT_LISTEN_HOST` sul mate, e ripetere lo smoke. Dopo ogni deploy verificare dal
container:

```
docker exec fuegolab bun -e '
const b=process.env, h={headers:{Authorization:"Bearer "+b.AIRPODS_BRIDGE_TOKEN}};
console.log((await fetch(b.AIRPODS_BRIDGE_URL+"/status",h)).status,
            (await fetch(b.VBT_ANALYZER_URL+"/health")).status)'
```

Atteso `200 200` (`bridge /status` senza token risponde 401: è la prova che il bind c'è).
La directory `/app/data/vbt` deve essere scrivibile dall'utente `bun` (uid 1000): il servizio
la crea, oppure `mkdir -p /srv/fuegolab/data/vbt && chown 1000:1000 …`.
