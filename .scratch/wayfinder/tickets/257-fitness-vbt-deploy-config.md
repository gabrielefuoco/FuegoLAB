---
id: 257
title: "Fitness VBT: deploy sul mate, configurazione e smoke end-to-end"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [255]
milestone: M20
created: 2026-12-27
closed: 2026-12-27
---

## Question

Portare l’integrazione VBT in produzione sul mate: variabili d’ambiente per bridge e analyzer,
rete dal container FuegoLAB ai servizi host, archivio `data/vbt/` nel volume persistente,
migrazione, build web e verifica che il percorso reale funzioni senza esporre segreti.

Dipende dal servizio analyzer host di `airpods-vbt` (ticket `airpods-vbt/.scratch/vbt-service/03-deploy-mate-smoke.md`).

## Material

- `.env.example`, `.env` sul mate (`/srv/fuegolab/.env`), `docker-compose.yml`, `Dockerfile`,
  `docs/spec/06-deploy.md` (procedura deploy attuale; il repo sul mate è una copia tar).
- `server/src/core/env.ts` / config del server, rotte e servizio VBT dei ticket 253–254.
- `/srv/airpods-bridge` (receiver host, token in `.env`), `/srv/airpods-vbt` (analyzer host,
  token in `.env`), endpoint host di analyzer; Tailscale serve per FuegoLAB.
- Test/doc di deploy esistenti e backup automatico `VACUUM INTO` pre-migration.

## Cosa fare

### 1. Configurazione applicativa
- Aggiungere e documentare in `.env.example` (senza segreti):
  - `AIRPODS_BRIDGE_URL=http://172.22.0.1:8765` (gateway Docker `fuegolab_default`; il bridge
    viene esposto lì lato `airpods-vbt`, verificare `/health` dal container),
  - `AIRPODS_BRIDGE_TOKEN`,
  - `VBT_ANALYZER_URL=http://172.22.0.1:8766` (**già deployato** lì, `/health` verificato dal
    container),
  - `VBT_ANALYZER_TOKEN`,
  - `VBT_DATA_DIR` opzionale (default `DATA_DIR/vbt` / `/app/data/vbt`).
- `docker-compose.yml`: **niente `extra_hosts`/tailnet** — nel container `host.docker.internal`
  non risolve e `https://mate...:8446` va in timeout; si usa direttamente il gateway
  `172.22.0.1` (verificato con `docker network inspect fuegolab_default`). Se la rete Docker
  viene ricreata con un'altra subnet, aggiornare l'IP nei due URL e il bind
  `VBT_LISTEN_HOST` sul mate. Non esporre nuove porte su Internet; il traffico resta
  container→gateway host con Bearer.
  - *Hardening consigliato*: la rete `default` oggi non è dichiarata nel compose, quindi la
    subnet la assegna Docker e un `down`/`up` (o un'altra rete creata nel frattempo) può
    cambiare il gateway. Dichiarare `networks: default: ipam: config: [{subnet: …}]` con una
    subnet fissa (verificando che non collida: `docker network ls`/`inspect`) rende
    `172.22.0.1` (o l'IP scelto) stabile e il bind dell'analyzer non si rompe in silenzio.
    In alternativa, tenere lo smoke `/health` dal container come controllo post-deploy.
- Verificare che i token non compaiano in log, risposte API, bundle web o `docker inspect` in
  chiaro più del necessario (env del container accettata come esistente; non stamparli).
- Garantire la directory archivio `/app/data/vbt` (creata dal servizio, owner `bun`/uid 1000,
  dentro il volume montato `./data` → entra nei backup) e nessun TTL.

### 2. Deploy sul mate
- Copiare/buildare l’immagine con le modifiche, applicare la migration (backup automatico
  pre-migrate atteso), riavviare il container; verificare `/api/health` e log senza errori.
- Impostare in `/srv/fuegolab/.env` i quattro valori (token allineati a
  `/srv/airpods-bridge/.env` e `/srv/airpods-vbt/.env`), senza scriverli nei ticket.
- Verifica raggiungibilità dall’interno del container:
  - `docker exec fuegolab curl` (o fetch) a `AIRPODS_BRIDGE_URL/health` e
    `VBT_ANALYZER_URL/health`;
  - una chiamata autenticata `/v1/analyze` con un CSV di prova/sessione reale dal container
    oppure tramite rotta Fuego equivalente (vedi test ticket 254) → `ok`.
- Smoke API FuegoLAB con una sessione/utente di prova: `GET /api/fitness/vbt/status` per un
  esercizio mappato risponde con `available` coerente e motivo corretto quando manca
  altezza/bridge spento (si può verificare senza catturare). Se il telefono è disponibile,
  verificare anche `POST /captures` → `GET` fase `connecting/ready` e `cancel`; la cattura
  completa con rep è nel ticket 258.
- Documentare in `docs/spec/06-deploy.md`/`.env.example` le variabili e la dipendenza dai
  servizi host; nessun segreto.

### 3. Verifica
- `bun run typecheck`, `bun test` (o suite completa pertinente), `bun run build:web` verdi prima
  del deploy.
- Smoke post-deploy con output riportato nel ticket (senza token): health FuegoLAB, health
  bridge/analyzer dal container, `/api/fitness/vbt/status` con esito, migration applicata e
  backup pre-migrate presente, directory `data/vbt` scrivibile.
- Ripristino: se il deploy fallisce, il container torna alla versione precedente e il backup
  pre-migrate resta disponibile.

## Acceptance / Done when

1. Container FuegoLAB in produzione raggiunge bridge e analyzer con i token corretti; nessuna
   porta nuova esposta pubblicamente.
2. Migrazione applicata con backup; build web aggiornato; servizio sano.
3. `/api/fitness/vbt/status` risponde correttamente in produzione; smoke di analyzer/bridge dal
   container documentato nel ticket (senza segreti).
4. `.env.example` e docs deploy aggiornati; nessun segreto in repo.
5. Prossimo passo pronto: cattura reale dal telefono nel ticket 258.

## Risks

- `host.docker.internal`/gateway su Debian/Docker può non risolvere o i servizi host possono
  ascoltare solo su 127.0.0.1: verificare con curl dentro il container e concordare il bind con
  il ticket analyzer; non aggirare con porta pubblica.
- Token diversi tra i tre `.env`: 401 difficile da diagnosticare; controllare con health/status.
- Il repo sul mate è una copia tar, non un clone: seguire la procedura di deploy esistente e
  verificare che i file nuovi (`plugins/fitness/server/vbt*`, migration, build) siano copiati.
- Directory archivio non scrivibile dall’utente `bun` → upload/analisi falliscono; creare con
  owner corretto prima dello smoke.
## Resolution

Chiuso il 2026-12-27. Deploy in produzione fatto: immagine costruita sul PC (`docker build`,
il mate non compila), caricata sul mate (`docker load`), sorgenti sincronizzati in
`/srv/fuegolab` come copia tar (nessun `git pull`), immagine precedente taggata
`fuegolab-fuegolab:prev-20261227` per il ritorno. In `/srv/fuegolab/.env` (600, LF) aggiunti
`AIRPODS_BRIDGE_URL=http://172.22.0.1:8765`, `AIRPODS_BRIDGE_TOKEN`, `VBT_ANALYZER_URL=http://172.22.0.1:8766`,
`VBT_ANALYZER_TOKEN` (token allineati dai rispettivi `.env`, mai stampati); `/srv/fuegolab/data/vbt`
creata (uid 1000). Niente `extra_hosts`/`network_mode: host`, nessuna porta nuova.
`docker compose up -d --no-build fuegolab`: migration applicate con backup pre-migrate
(`pre-migrate-2026-12-27T16-02-17-404Z.db` e `…T16-08-47-219Z.db`), `fuegolab` healthy,
`https://mate.hyena-alphard.ts.net:8444/api/health` → `{"ok":true}`, PWA `/` → 200.

**Bug trovato dallo smoke e corretto** (`6941b00`, migration `0032_fitness_vbt_backfill_slug`):
il backfill della 0031 confrontava `cat:<instance_id>:<slug>`, ma nel DB reale gli id di catalogo
sono `cat:<chiave>:<slug>` (es. `cat:Ti23…:panca-piana-bilanciere`): 0 esercizi mappati. La 0032
riconosce lo slug in coda (`cat:%:<slug>`, idempotente) e l'helper TS `backfillCatalogVbtProfiles`
fa lo stesso; test aggiornati. Dopo il secondo deploy: 20 esercizi mappati sui 6 profili
(chest_press 5, curl 5, row 4, lateral_raise 2, overhead_press 2, pushdown 2), 30 `null`.

Smoke dal container (senza segreti): bridge `/status` 200 (`device_connected=false`,
nessun telefono collegato ora), analyzer `/health` 200, `/v1/analyze` autenticato su sessione
reale `20261225_194748_timer` → 200 `ok`, 10 rep, `rom_reliable=true`; `vbtService.getStatus`
per un workout_exercise temporaneo → `{available:false, reason:"bridge_offline"}` (corretto senza
telefono) e per id inesistente → `bad_workout_exercise`; directory `/app/data/vbt` scrivibile da
`bun` (uid 1000); token assenti nei log. Documentate variabili e smoke in `.env.example` e
`docs/spec/06-deploy.md`. Prossimo passo: cattura reale dal telefono nel ticket 258.
