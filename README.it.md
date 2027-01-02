# FuegoLAB

<p align="center">
  <img src="https://img.shields.io/badge/Bun-000000?style=for-the-badge&amp;logo=bun&amp;logoColor=white" alt="Bun" />
  <img src="https://img.shields.io/badge/Hono-E36002?style=for-the-badge&amp;logo=hono&amp;logoColor=white" alt="Hono" />
  <img src="https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&amp;logo=sqlite&amp;logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/React-20232A?style=for-the-badge&amp;logo=react&amp;logoColor=61DAFB" alt="React" /><br/>
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Drizzle-C5F74F?style=flat-square&amp;logo=drizzle&amp;logoColor=black" alt="Drizzle" />
  <img src="https://img.shields.io/badge/Better%20Auth-000000?style=flat-square&amp;logo=betterauth&amp;logoColor=white" alt="Better Auth" />
  <img src="https://img.shields.io/badge/Vite-646CFF?style=flat-square&amp;logo=vite&amp;logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Tailwind%20CSS-06B6D4?style=flat-square&amp;logo=tailwindcss&amp;logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Docker-2496ED?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Docker" />
</p>

Piattaforma multi-agente self-hosted: **un Core solo** (chat multi-sessione, streaming SSE,
HITL Propose & Commit, auth multi-utente, workspace e sandbox degli agenti) e una serie di
**plugin** che aggiungono agenti e dominio.

Lo stack: Bun + Hono + SQLite/Drizzle + Better Auth + Pi SDK sul server, PWA React + Vite +
Tailwind v4 sul client, una CLI `fuego` per far pilotare i domain service da agenti esterni.

Apps di oggi: **Libri** (`books`), **Fitness** (`fitness`: palestra + dieta), **File**
(`files`: editor con shell), **Briefing** (`briefing`: il morning briefing del Curatore),
**Studio** (`studio`: le lezioni come artefatti), **Media** (`media`: YouTube Music e video,
due agenti e due pannelli), **Viaggi** (`trips`: itinerari, giorni e tappe), **YACA**
(`film`: cura della home di Stremio).
Aggiungerne una quarta non richiede di toccare il Core — è il punto di tutta
l'architettura, ed è quello che spiega la [guida qui sotto](#aggiungere-un-agente).

---

## Mappa del repository

| Percorso | Cos'è |
| --- | --- |
| `shared/src/` | Contratti condivisi server/client: `plugin.ts`, `pluginValidation.ts`, `apps.ts`, `sse.ts`, `hitl.ts`, DTO di dominio (`books.ts`, `fitness.ts`, …). Niente React, niente DB. |
| `server/src/core/` | Il motore: auth, DB + migration, **istanze e membri** (`instances/`: rotte, guardie 404/403, istanza di default), provider degli agenti (adapter Pi), chat/SSE, HITL, workspace, sandbox, registry dei plugin, metriche. |
| `server/src/index.ts` | Entry point: `parseEnv` → `createCore` → `Bun.serve`. |
| `server/drizzle/` | Catena migration **del Core** (0000–0021, include le tabelle storiche di books/fitness e `instances`/`instance_members`/`instance_agents`). |
| `server/scripts/` | Server finti per gli e2e (`e2e-fake-server.ts`, `e2e-sharing-fake-server.ts`), `smoke.ts`, `contract.ts`. |
| `web/src/core/` | La cornice: layout (`AppWorkspace`, pannello, barra mobile), chat, HITL carousel, design system, i18n, PWA. |
| `web/src/apps/` | `registry.ts` (valida l'insieme) e `generated.ts` (manifest dei plugin, generato). |
| `plugins/<id>/` | Un plugin: `capabilities.ts`, `server/`, `web/`. Vedi `plugins/books` (completo), `plugins/files` (minimo), `plugins/fitness` (due agenti, tabelle, rotte multiple). |
| `cli/src/` | CLI `fuego`: `auth`, `books`, `gym`, `diet`, `agent`, `instances` (con `--instance <nome|id>`). |
| `sandbox/`, `supervisor/` | Officina degli agenti: container dove girano i comandi (`bash`), con un supervisor che ne crea uno per workspace. |
| `scripts/` | `gen-plugin-registry.ts`, `gate-fourth-app.ts`, `gate-instance.ts`, `e2e.sh`, `e2e-sharing.sh`, `backup.sh`, `reset-workspace.sh`, fixture dei gate (`fixtures/fourth-app/`, `fixtures/gate-instance/`). |
| `docs/spec/` | Specifica tecnica per area (`08-plugins.md` è la versione lunga di questa guida, con **istanze, membri e `instanceId`**). |
| `.scratch/wayfinder/` | Mappa di lavoro e ticket interni (non fa parte del prodotto). |

---

## Avvio rapido (sviluppo)

Serve **Bun ≥ 1.4** e, per gli agenti veri, una chiave LLM.

```bash
bun install
cp .env.example .env        # compila segreti e chiavi API
bun run db:migrate          # migration Core + plugin su ./data/app.db
bun run dev:server          # Hono su :3000 (--watch)
bun run dev:web             # Vite su :5173, proxy /api -> :3000
```

Verifica prima di committare:

```bash
bun run typecheck && bun run plugins:gen && bun test
```

Senza chiavi API la suite offline resta verde (vedi [Test](#test-smoke-e2e)): per usare
davvero la chat servono `LLM_PROVIDER`, `LLM_MODEL` e `OPENCODE_API_KEY`.

### Configurazione (`.env`)

| Variabile | Note |
| --- | --- |
| `PORT`, `DATA_DIR`, `DB_PATH` | Default in dev: `3000`, `<repo>/data`, `<DATA_DIR>/app.db`. |
| `BETTER_AUTH_URL`, `TRUSTED_ORIGINS` | URL pubblico (Cloudflare Tunnel: `https://lab.gabrielefuoco.dev` in produzione) o `http://127.0.0.1:3000` in dev. |
| `BETTER_AUTH_SECRET` | Obbligatoria, ≥ 32 byte (`openssl rand -base64 32`). |
| `SIGNUP_MODE` | `invite` (default) / `closed` / `open`; con `invite` serve `INVITE_CODE` (≥ 24 caratteri). |
| `LLM_PROVIDER`, `LLM_MODEL`, `OPENCODE_API_KEY` | Provider Pi SDK usato dagli agenti. |
| `GOOGLE_BOOKS_API_KEY` | Metadati del plugin Libri. |
| `SECRETS_KEY` | Chiave del server per i **segreti delle istanze** (ticket 208): 32 byte in hex (`openssl rand -hex 32`) o base64. Opzionale: senza, il server parte ma scrivere/leggere un segreto risponde con un errore chiaro. **Se la perdi o la cambi i segreti già scritti diventano illeggibili** (vanno ricaricati a mano dal titolare): fanne un backup insieme a `.env`, non solo del DB. |
| `SANDBOX_URL`, `SANDBOX_TOKEN` | Officina degli agenti. `SANDBOX_TOKEN` è un segreto HMAC condiviso, non un token in chiaro. |
| `SANDBOX_MODE`, `SANDBOX_BASH`, `WORKSPACES_HOST_DIR` | `single`/`agent`, interruttore globale di `bash`, path **host** dei workspace (servono al supervisor per montarli). |
| `MAX_CONCURRENT_TURNS` | Tetto ai turni contemporanei; oltre, il turno nasce fallito con `PROVIDER_BUSY` in chat. |
| `AGY_BIN` | Percorso del CLI Antigravity per lo slave `agent: "agy"` (default `agy` nel `PATH`). Serve anche il login con l'abbonamento Antigravity sul server; dettagli in [docs/spec/11-slaves.md](docs/spec/11-slaves.md). |
| `YT_DLP_BIN` | Percorso del binario `yt-dlp` usato dall'agente `video` del plugin Media per catalogo canali e sottotitoli (default `yt-dlp` nel `PATH`). Vedi [yt-dlp (plugin Media)](#yt-dlp-plugin-media). |
| `AUTOMATION`, `AUTOMATION_AGENTS`, `AUTOMATION_REQUESTS_PER_HOUR` | Porta locale per cron e script (`POST /api/v1/agents/…/messages`). Default `off`: le rotte rispondono `404`. `on` = «mi fido di ogni processo di questo utente OS». Vedi [docs/automation.md](docs/automation.md). |

Se `SANDBOX_URL`/`SANDBOX_TOKEN` mancano (o `SANDBOX_BASH=off`), nessun agente ha `bash`:
`read`/`write` continuano a funzionare.

### yt-dlp (plugin Media)

L'agente `video` del plugin Media usa `yt-dlp` **solo** per dati pubblici: risolvere i canali
seguiti, leggere il catalogo leggero (id + titolo) e scaricare i **soli sottotitoli** (`it`/`en`,
nessun audio/video, nessun `ffmpeg`). Nessuna sessione, nessun cookie. Va installato sulla
macchina del server (stesso host del processo FuegoLAB, non nel sandbox):

```bash
uv tool install yt-dlp          # oppure: pipx install yt-dlp / py -m pip install yt-dlp
yt-dlp --version
```

Se non è nel `PATH`, si punta con `YT_DLP_BIN`. Aggiornamento quando YouTube cambia estrattore
(errore di download): `uv tool upgrade yt-dlp` (o `pipx upgrade yt-dlp`). Il plugin serializza le
chiamate e aspetta ~3 s fra una e l'altra (anti-ban); su 429/gating risponde `rate_limited` e
l'agente si ferma. Sviluppo e test non lo richiedono: la suite usa un finto `yt-dlp`.

### YouTube Music (`ytm`) e sessione (plugin Media)

Il wrapper `ytm` del plugin Media esegue il CLI **vendorizzato e pinnato** in
`plugins/media/server/ytm/` (copia di `ytm.py` + `ytmlib/` della skill `youtube-music`; pin e
hash in `plugins/media/server/ytm/PIN.json`). L'unico override è `DATA_DIR` in
`ytmlib/config.py` (`YTM_DATA_DIR`), il pacing resta intatto. La skill non va installata sul
server: gira tutto sulla macchina di FuegoLAB, non nel sandbox.

Requisiti sulla macchina del server (stesso host del processo FuegoLAB):

```bash
python --version        # >= 3.11
uv --version            # https://docs.astral.sh/uv/  (oppure: pipx install uv)
```

`uv` esegue `plugins/media/server/ytm/ytm.py` con le dipendenze dichiarate in testa
(PEP 723: `ytmusicapi>=1.12`, `websocket-client>=1.7`) in un ambiente effimero, senza
installazioni Python globali. Se `uv` non è nel `PATH`, puntalo con `YTM_UV_BIN`. Per il lato
video serve anche `yt-dlp` (sezione qui sopra). **Aggiornamento**: si sostituiscono i file in
`plugins/media/server/ytm/` con una versione nuova della skill, si rigenera `PIN.json` e si
rieseguono i test; il pacing in `ytmlib/config.py` non si tocca.

**Sessione (segreto dell'istanza).** Serve `SECRETS_KEY` (vedi sopra). Il **titolare** carica
la sessione dal proprio PC con il login Google nella pagina vera (Chromium/Chrome/Edge con
profilo temporaneo; se Playwright non ha il browser: `bunx playwright install chromium`):

```bash
bun run ytm-login -- --instance "I miei media"     # nome o id dell'istanza; accetta --url, --token
bun run ytm-login -- --instance <id> --manual --file headers.txt   # ripiego senza browser
```

Lo script apre `accounts.google.com/ServiceLogin?...&continue=https://music.youtube.com/`,
quando la pagina torna su `music.youtube.com` legge il cookie jar tenendo **solo** i domini
`youtube.com`/`music.youtube.com` (mai `.google.com`), sonda `ytcfg`, calcola
`authorization: SAPISIDHASH …`, chiude il browser, cancella il profilo temporaneo e fa
`PUT /api/v1/instances/:id/secrets/session`. Non stampa mai cookie, header o il valore del
segreto. Se Google mostra l'avviso «browser non sicuro» (login dentro un browser pilotato), usa
il ripiego `--manual`. Il ripiego `--manual` accetta il blocco header (`cookie`, `authorization`,
`x-goog-authuser`, `origin`) o una cURL copiata da DevTools e ricalcola `SAPISIDHASH`.

Lato server il wrapper materializza `browser.json` dal segreto in
`<DATA_DIR>/private/media/<instanceId>/` (permessi 0600, **fuori dal workspace**) e lancia il
CLI con `YTM_DATA_DIR` puntato lì: il file e la cartella non compaiono mai in log, errori o
risposte. Le chiamate a `ytm` sono **serializzate** (coda unica, nessun processo parallelo),
hanno un timeout e i codici di uscita diventano errori tipizzati: `0` ok, `1` sessione morta
(si ferma e rimanda a `ytm-login`, nessun retry), `2` errore d'uso, `3` rate limit/gating. Il
comando `auth` del CLI non è esposto ai tool.

Pannello **Sessione** del plugin (solo titolare): `GET /api/media/ytm/status` esegue `ytm doctor`
e mostra stato (viva/morta/non impostata), data di cattura e il comando da copiare per
rinnovarla; il valore del segreto non torna mai al client. In un'istanza condivisa la sessione
è del titolare: i membri la usano in lettura e le scritture vanno sul suo account YouTube
Music.

### Comandi

| Comando | Cosa fa |
| --- | --- |
| `bun run dev:server` / `dev:web` | Backend Hono in watch / Vite con proxy `/api`. |
| `bun run build:web` | Build della PWA in `web/dist`. |
| `bun run typecheck` | `tsc --noEmit` su `shared`, `server`, `web`, `cli`. |
| `bun test` | Suite offline completa (core, plugin, web, cli, script). |
| `bun run plugins:gen` | Rigenera i due registry dei plugin da `plugins/*`. |
| `bun run gate:fourth-app` | Prova su una copia temporanea del repo che una quarta app non tocchi il Core. |
| `bun run gate:instance` | Prova che un plugin nuovo dichiara la sua istanza di default e usa `instanceId` senza toccare il Core. |
| `bun run db:generate` | `drizzle-kit generate` per la catena **del Core**. |
| `bun run db:migrate` | Backup (se serve) + migration Core, poi plugin. |
| `bun run smoke` / `test:contract` | Prove contro Pi SDK vero (rete + chiave API). |
| `bun run reset:workspace <userId> <agentId>` | Svuota `lib/ bin/ node_modules/ .cache` di un workspace, senza toccare note e output. |

---

## Test, smoke ed E2E

- **`bun test`** — offline, senza rete e senza chiavi: DB SQLite temporanei, `FakeAgentSession`,
  fixture Google Books. Include i **golden transcript SSE**
  (`server/src/core/__tests__/fixtures/golden/`, rigenerabili con
  `GOLDEN_UPDATE=1 bun test src/core/__tests__/goldenTranscript.test.ts` da `server/`), il
  property-based sul reducer SSE, i test di caos/backpressure, i test del **confine dei
  plugin** (import graph + scoped db) e l'allineamento dei registry generati
  (`scripts/__tests__/genPluginRegistry.test.ts`). Include lo scenario end-to-end degli
  **slave in background** (pi + finto `agy`, senza rete):
  `bun test server/src/core/slaves/__tests__/e2e.test.ts` (vedi
  [docs/spec/11-slaves.md](docs/spec/11-slaves.md)), e lo scenario end-to-end della
  **condivisione** (due membri sullo stesso viaggio: istanza, chat con autore, HITL proposto
  da A e confermato da B, isolamento 404/403, uscita del membro):
  `bun test server/src/core/instances/__tests__/sharingE2E.test.ts`. Include anche lo scenario
  end-to-end delle **notifiche** (menzione, presenza, artefatto, HITL, membro, potatura,
  preferenze, Web Push con sender finto):
  `bun test server/src/core/notifications/__tests__/notificationsE2E.test.ts`
  (vedi [docs/spec/12-notifiche.md](docs/spec/12-notifiche.md)).
- **`bun run test:contract`** — parla con `@earendil-works/pi-coding-agent` vero e verifica le
  assunzioni del session host (tool attivi esatti, fine turno su `agent_settled`,
  `getContextUsage().tokens`, `abort()` che risolve, compaction). Senza chiave API esce 0 con
  `skipped`: non va messo in CI senza segreti.
- **`bun run smoke`** — copia isolata di `~/.pi/agent` (o `AGENT_DIR`) e un turno reale.
- **`scripts/e2e.sh`** — flusso `curl` contro `BASE_URL`: signup/login → chat → `turn_end` →
  `pending_actions` → confirm → `GET /api/books`. Senza chiavi si può far girare prima il
  finto: `bun run server/scripts/e2e-fake-server.ts`.
- **`scripts/e2e-sharing.sh`** — flusso `curl` della **condivisione** contro `BASE_URL`: tre
  utenti registrati (A, B, C), A crea «Cracovia con Marco» dall'app Viaggi, aggiunge B, chat
  condivisa con bolle e autori, A chiede una tappa → il Pianificatore propone → **B conferma**
  (`proposto da A · confermato da B`), B non amministra (403), C non vede nulla (404), A toglie
  B e per B spariscono istanza, chat, giorni, tappe e file. Senza chiavi si lancia prima il
  finto: `bun run server/scripts/e2e-sharing-fake-server.ts`.
- **`bun run gate:fourth-app`** — il test più importante per l'estensibilità: materializza il
  plugin `notes` da `scripts/fixtures/fourth-app/`, rigenera i registry e pretende che
  `typecheck` e `bun test` passino con **zero** modifiche sotto `server/src/core/` e
  `web/src/core/` (a parte i due file generati).
- **`bun run gate:instance`** — il gate del **modello a istanze**: materializza il plugin
  `journal` da `scripts/fixtures/gate-instance/` (dichiara `defaultInstanceName` in manifest e
  server, usa `instanceId`), rigenera i registry, fa `typecheck`, esegue il controllo runtime
  (l'istanza di default nasce al primo uso, A e B condividono lo stesso diario, C riceve 404) e
  pretende **zero** modifiche sotto `server/src/core/` e `web/src/core/` (a parte i registry
  generati). Il modello è descritto in
  [docs/spec/08-plugins.md](docs/spec/08-plugins.md) §«Istanze, membri e `instanceId`».

---

## Slave in background (delega tra agenti)

Un agente **master** può lanciare **slave in background** e farsi risvegliare quando
finiscono: è il protocollo di `slaves` (Herdr) implementato come servizio del Core
(`server/src/core/slaves/**`), generico e riusabile. Un plugin dichiara solo *chi* può
delegare con `policy: { slaveTools: true }`; senza il flag i tool master non esistono nella
sessione.

- **Tool del master** — `slave_spawn(name, brief, agent?, effort?)`, `slave_check()`
  (drena la mailbox), `slave_wait(name?, all?, timeout_ms?)` (blocca una volta, non un
  loop), `slave_show(name)`, `slave_answer(name, text)`, `slave_release(name)`.
- **Tool del worker** (solo nella sessione dello slave pi) — `slave_done(outcome, body)`,
  `slave_progress(message)`, `slave_note(text)`, `slave_ask(question, options?)`.
- **Due agenti slave** — `"pi"` (default): sessione Pi isolata in memoria che eredita il
  master (stessi tool del plugin, workspace, policy, `effort` = `thinkingLevel` default
  `low`), senza i tool slave del master (niente ricorsione), più i tool worker;
  `"agy"`: processo one-shot del CLI Antigravity (`agy --dangerously-skip-permissions
  --effort <e> -p …`) nel workspace, senza protocollo tool.
- **File nel workspace** — il Core scrive il brief in `slaves/<runId>.brief.md`; il report
  (canale del risultato) è `slaves/<runId>.md` e il Core lo scrive dal `body` di
  `slave_done` (o dall'output di agy) se manca. Per agy l'esito si legge dall'ultima riga
  `REPORT: succeeded|failed - <sintesi>`.
- **Risveglio** — `slave_done` e `slave_ask` accodano un messaggio in chat e chiudono
  l'attesa in `agent_waits`; se la chat è occupata il messaggio resta durevole in
  `chat_queue` e riparte al drain del turno finito. `slave_progress` e `slave_note`
  restano in mailbox senza svegliare nessuno.
- **Limiti** — massimo **4** slave in parallelo per master (pi e agy insieme; il quinto è
  rifiutato con errore chiaro), cap del report **50 KB** (troncato con nota), niente
  ricorsione, timeout di agy 10 minuti.
- **`agy` sul server** — prerequisiti: CLI Antigravity installato (`agy` nel `PATH` oppure
  `AGY_BIN`) e login con l'**abbonamento Antigravity**. Lo slave agy consuma
  l'abbonamento, non i token del provider FuegoLAB (nessuna riga `[model]`); se manca o non
  parte, `slave_spawn` fallisce con un errore chiaro. In test si usa un finto `agy` senza
  rete.

Protocollo completo, limiti, prerequisiti e prova end-to-end (scenario 1–6 in
`server/src/core/slaves/__tests__/e2e.test.ts`): [docs/spec/11-slaves.md](docs/spec/11-slaves.md).

---

## Notifiche: inbox, presenza, Web Push

Un avviso per persona, con memoria (letto/non letto), generato da un fatto che la riguarda:
una **menzione** in chat, un **artefatto** salvato dall'agente, una **proposta HITL**
dell'agente, l'**aggiunta o rimozione** da un'istanza. È un servizio del **Core**
(`server/src/core/notifications/**`, `presence/**`, `push/**`): nessun plugin lo possiede,
i plugin lo chiamano con `notify()`.

- **Dove si vede** — nel **popup notifiche** del launcher (solo il giorno corrente, una
  notifica per pagina; il click la segna letta e apre il bersaglio), nei **pallini** con il
  numero delle non lette (rail, istanze, chat) e come **Web Push**; i quattro interruttori
  per tipo e l'interruttore del push stanno nelle impostazioni.
- **Non si genera** per ciò che la persona **sta guardando**: il client manda un battito di
  presenza (`POST /api/presence`, TTL 45 s) e la notifica su quella chat/artefatto/istanza
  non nasce; né per un tipo spento nelle preferenze (né riga né push).
- **Inbox di oggi** — `GET /api/notifications` restituisce le proprie di oggi con
  `unreadCount` e **pota** tutto ciò che è di ieri (letta o no): non c'è storico oltre il
  giorno. L'inbox derivato `GET /api/inbox` (HITL in attesa + run di routine) resta per il
  popup che accoppia la card HITL alla sua notifica.
- **Web Push** — abbonamenti per dispositivo (`/api/push/subscriptions`), chiavi VAPID in
  `.env` (senza, il push è spento e l'inbox funziona lo stesso), service worker
  `web/public/push-sw.js`.
- **Prova end-to-end** (scenario 1–8: menzione, presenza, artefatto, HITL, membro, potatura,
  preferenze, Web Push con sender finto, senza rete né chiavi LLM):
  `bun test server/src/core/notifications/__tests__/notificationsE2E.test.ts`.

Rotte, modello, matrice di soppressione della presenza e limiti:
[docs/spec/12-notifiche.md](docs/spec/12-notifiche.md).

## Briefing: il morning briefing

L'app **Briefing** (`briefing`) è il morning briefing della mattina: un solo agente, il
**Curatore**, legge gli item nuovi delle fonti (RSS/Atom e canali YouTube, due tier:
`important` e `normal`) e scrive il **briefing di oggi** come **artefatto** —
`briefings/AAAA-MM-GG.md` nel workspace dell'istanza — visibile nella superficie
**Artefatti** (il terzo pannello del Core) e reso dal motore ricco condiviso: markdown,
widget OpenUI, mermaid, HTML sanificato, embed YouTube, anteprima dei link.

- **Fonti e fetch** — `plugins/briefing/` con due tabelle (`briefing_sources`,
  `briefing_items`): il job di fetch è deterministico (conditional GET con ETag, finestra
  dall'ultimo fetch riuscito, 24–48h; un secondo fetch non duplica). Le fonti si aggiungono
  dal pannello **Fonti** (con discovery: incolli l'URL del sito o del canale) o in chat col
  Curatore.
- **Routine 06:00** — alla nascita dell'istanza il Core le crea la routine di default
  (`curator`, `0 6 * * *`, `Europe/Rome`): `beforeRun` = fetch, poi il Curatore scrive il
  briefing. La stessa cosa a mano: «fammi il briefing di oggi» in chat oppure «Genera
  adesso» nel pannello.
- **Artefatti come documenti** — il Curatore lo scrive con `write` e lo registra con
  `save_artifact` (tool del Core): un artefatto è un documento del workspace, il file è la
  verità; stesso path = stesso artefatto (aggiorna, non duplica). La **notifica** in inbox
  (`type: artifact`) arriva solo alla prima creazione e solo se non stai guardando (battito
  di presenza); l'aggiornamento è silenzioso. Anche a giornata vuota il file esiste e dice
  «Niente di rilevante oggi».
- **La skill del Curatore** — `skills/briefing/` nel workspace (seminata dal plugin, in
  sola lettura): `SKILL.md` con la procedura e le reference (`fonti`, `redazione`,
  `approfondimenti`), a divulgazione progressiva; il prompt resta breve.
- **E2E offline** (nessuna rete, nessuna chiave LLM):

  ```bash
  bun test plugins/briefing/server/__tests__/briefingE2E.test.ts        # scenario 1–6
  bun test web/src/core/markdown/__tests__/briefingRichRender.test.tsx  # il documento nel renderer
  ```

Dettagli e contratto (artefatti-documento, `save_artifact`, renderer, skill):
[docs/spec/08-plugins.md](docs/spec/08-plugins.md) §«Caso di studio: il plugin Briefing».

---

## Studio: le lezioni come artefatti

L'app **Studio** (`studio`) è il **plugin minimale** (ticket 205): un solo agente,
l'**Insegnante**, e la sua skill — **zero tabelle, zero rotte, zero pannello**
(`plugins/studio/`: `capabilities` coi soli prefissi riservati, nessuna migration,
`createTools: () => []`). Le fonti stanno in `inbox/` nel workspace dell'istanza, le lezioni
sono **artefatti** del Core in `studio/<materia>/NN-slug.md` e si leggono nella superficie
**Artefatti** (raggruppata per cartella, filtrabile per tag e stato, ordinata per data o
`order`). L'istanza di default nasce col nome **«Studio»** (`inst-studio-<userId>`).

- **Caricare una fonte** — i file arrivano in **`inbox/`** col pannello File (upload in
  `POST /api/workspace/upload?appId=studio&agentId=insegnante&instanceId=…`): l'Insegnante ha
  la shell (`toolbox.sandbox: true`), quindi il server accetta **qualsiasi formato** (fino a
  20 MB) e lui lo converte. Testo, markdown e codice li legge con `read`; **PDF, Excel,
  Word, CSV e gli altri documenti comuni** vengono estratti in testo automaticamente dallo
  stesso `read` (`pdftotext -layout inbox/reti.pdf out/reti.txt` o `pypdf` restano
  disponibili via `bash` per conversioni più spinte), e le conversioni restano in
  `out/`/`notes/`. `inbox/` è dell'utente: si legge, non si scrive.
- **L'Insegnante e le sue skill** — il prompt è breve e nomina due skill, entrambe a
  **divulgazione progressiva** (nel prompt solo nome, descrizione e path; il corpo si legge
  con `read` quando serve):
  - `studio`, del plugin (`skillSeeds` → `<workspace>/skills/studio/SKILL.md` + reference
    `fonti`, `lezione`, `esempi`): il mestiere dell'Insegnante — fonti e `fonti.md`, PDF via
    `bash`, struttura della lezione (callout, tabelle, mermaid, formule, widget), bozza o
    pubblicata;
  - `artefatti`, **condivisa** (la semina il Core una volta per server in
    `<DATA>/workspaces/_shared/skills/artefatti/`, visibile a ogni istanza): la convenzione
    degli artefatti — una cartella per obiettivo, il prefisso d'ordine nel nome, il
    frontmatter e `save_artifact`.
- **La convenzione degli artefatti** — una cartella per **materia**
  (`studio/reti/`, `studio/python/`) e lezioni `NN-slug.md` con `order` allineato al
  prefisso. Il **frontmatter** in testa al file è la verità delle proprietà: `title`,
  `date` (`AAAA-MM-GG`), `tags` (es. `[reti, protocolli]`), `status` (`bozza` di default,
  diventa `pubblicata` quando la persona lo chiede in chat) e `order`. L'Insegnante scrive il
  file con `write` e lo registra con `save_artifact({ path })` (tool del Core): stesso path =
  stesso artefatto (aggiorna, non duplica). `studio/<materia>/fonti.md` è l'indice delle
  fonti (nome, tipo, cosa se n'è tratto, letto sì/no): un file di servizio, **non** un
  artefatto. Scrive solo in `notes/`, `scripts/`, `out/`, `studio/`; `inbox/` e `skills/` sono
  in sola lettura.
- **Selezione → «chiedi all'agente»** — in una lezione si seleziona un passaggio: la
  superficie offre «Spiega» / «Chiedi all'agente» e lascia nel composer della chat il
  messaggio precompilato da `composeArtifactQuestion` (ticket 203) — la citazione in blocco,
  l'istruzione, `Artefatto: <titolo> — <path>` e `Sezione: <heading più vicino>`. La bozza si
  può correggere e si invia a mano; l'Insegnante risponde su quel passaggio.
- **Corpus code-teacher** — `bun run --cwd plugins/studio seed -- [--instance <id>]` importa
  una volta `data/lessons/**/*.md` come artefatti in `studio/<sezione>/` col frontmatter
  derivato (`title` dal primo H1, `date` dal mtime, `tags` dalla sezione, `order` dal
  prefisso, `status: pubblicata`) e copia le immagini accanto; il markdown (callout, tabelle,
  mermaid, formule) resta com'è. Dettagli e mappatura: [plugins/studio/README.md](plugins/studio/README.md).
- **E2E offline** (nessuna rete, nessuna chiave LLM, agente finto coi tool veri e un finto
  `pdftotext` dietro un finto sandbox):

  ```bash
  bun test plugins/studio/server/__tests__/studioE2E.test.ts        # scenario 1–6: fonti → lezione → artefatto → selezione → chat
  bun test plugins/studio/web/__tests__/studioLibrary.test.ts       # raggruppamento, filtri, ordine dalla superficie
  bun test plugins/studio/web/__tests__/studioRichRender.test.tsx   # il corpus importato reso: callout, tabella, mermaid, formula
  ```

Dettagli e contratto (plugin minimale, skill seminata, artefatti con frontmatter, lettura
delle skill condivise): [docs/spec/08-plugins.md](docs/spec/08-plugins.md) §«Caso di studio:
il plugin Studio».

---

## Fitness: due agenti, due pannelli e il catalogo alimenti

L'app **Fitness** (`fitness`, `plugins/fitness/`) ha due agenti in squadra — **Coach
Palestra** (`gym-coach`) e **Nutrizionista** (`dietitian`) — ognuno col **suo pannello**:
`Palestra` (Allenamento · Storico · Metriche · Corpo) e `Nutrizione` (Oggi · Piano · Ricette
· Corpo), con la vista **Corpo** condivisa. I dati (profilo, check-in, schede, piani, pasti)
sono dell'istanza: «Palestra» è un'istanza **personale** (vedi `docs/spec/03-fitness.md`).

**Catalogo alimenti** (`foods`): si carica **da solo** alla prima richiesta utile di
un'istanza senza alimenti base — `ensureFoodCatalogue` prova il **CREA eTCA 2019** (900
alimenti italiani, scaricati dal mirror Kaggle, 30 s di timeout) e, se la rete manca o il
download fallisce, semina la base **USDA FoodData Central** committata (65 voci CC0). È
idempotente: un secondo avvio non ri-importa. Gli alimenti **confezionati** si risolvono col
**barcode** via Open Food Facts (la riga entra in `foods` solo se i macro sono coerenti:
`kcal ≈ 4·P + 4·C + 9·G`, scarto ≤ 25%); gli alimenti **custom** stanno per istanza.
Attribuzione in UI (pannello Nutrizione): CREA eTCA 2019 · USDA · Open Food Facts (ODbL).

Reimportare a mano (facoltativo):

```bash
bun run --cwd plugins/fitness/server seed:base   # base USDA (65, CC0)
bun run --cwd plugins/fitness/server seed:crea   # CREA (900) dal mirror Kaggle
```

**Licenza CREA**: i dati CREA si possono usare citando la fonte ma **non** si committano nel
repo — per questo arrivano da script/download e non come dump (vedi
`docs/research/food-data.md`).

---

## Media: YouTube Music e video, due agenti e due pannelli

L'app **Media** (`media`, `plugins/media/`) è il **motore unico** con **due agenti** nella
stessa istanza («I miei media», `inst-media-<userId>`): dati dell'istanza — catalogo per
`videoId`, raccolte, canali seguiti — e ogni modifica all'account YouTube Music è una
**proposta** da confermare, mai una scrittura diretta. Tutto gira **sul server**: il plugin
chiama i CLI sulla macchina di FuegoLAB, non nel sandbox.

- **`musica`** (YouTube Music, con la sessione dell'istanza) — legge (`media_search`,
  `media_get_library`, `media_get_history`, `media_list_collections`,
  `media_get_collection`) e propone (`media_propose_collection`: creare / aggiornare /
  aggiungere / togliere / cancellare una raccolta, anche collegando una playlist già
  esistente; `media_propose_like`: like / unlike). La card HITL mostra i **titoli**; alla
  conferma l'handler chiama `ytm` e aggiorna raccolta e catalogo, all'annulla non tocca
  niente. Non ha né file né comandi: quello che sa fare passa dai suoi tool.
- **`video`** (tutto pubblico, **senza** sessione) — canali seguiti (`media_list_channels`,
  `media_add_channel` da URL o handle `@nome`, `media_remove_channel`),
  `media_channel_videos` (id + titolo, entrano nel catalogo come `kind: video`),
  `media_transcribe` (solo sottotitoli `it`/`en` con `yt-dlp`, mai audio/video; il markdown
  pulito finisce in `out/transcripts/<videoId>.md`, il riassunto lo fa in chat leggendo il
  file) e `media_propose_music` (quando la trascrizione nomina un artista, una proposta
  `origin: video` che il `musica` riprende). Ha il workspace (legge la trascrizione, salva i
  riassunti come **artefatti** con `write` + `save_artifact`), non la shell.
- **Il pannello segue l'agente attivo** — nel rail si passa da **Musica** (raccolte con i
  brani, coda delle proposte in attesa, scheda **Sessione** con lo stato e il comando per
  rinnovarla) a **Video** (canali seguiti: attiva/spegni, aggiungi, rimuovi; video del
  catalogo con «trascritto» sì/no). I riassunti lunghi sono artefatti: si leggono nella
  superficie **Artefatti** come gli altri.
- **Installazione sulla macchina del server** (stesso host del processo FuegoLAB, non nel
  sandbox): `python` ≥ 3.11 e `uv` per il CLI `ytm` vendorizzato (`uv run` con le dipendenze
  PEP 723: `ytmusicapi`, `websocket-client`) e `yt-dlp` per il lato video — sezioni
  [YouTube Music (`ytm`) e sessione](#youtube-music-ytm-e-sessione-plugin-media) e
  [yt-dlp](#yt-dlp-plugin-media) qui sopra. Se `uv`/`yt-dlp` non sono nel `PATH`:
  `YTM_UV_BIN`, `YT_DLP_BIN`.
- **La sessione è dell'istanza** (`SECRETS_KEY` obbligatoria): il **titolare** la carica dal
  proprio PC con `bun run ytm-login -- --instance "I miei media"` (login Google in un browser
  vero, oppure `--manual --file headers.txt`); il segreto `session` non torna mai al client.
  In un'istanza condivisa i membri usano la stessa sessione (le scritture vanno sull'account
  del titolare) e solo il titolare vede lo stato. Sessione morta → il tool risponde
  «sessione morta» e si ferma (nessun retry), il pannello lo mostra in avviso e rimanda a
  `ytm-login`. Le chiamate a `ytm` sono **serializzate** (coda unica, nessun processo
  parallelo) e i codici `0/1/2/3` diventano errori tipizzati; il comando `auth` non è
  esposto ai tool.
- **E2E offline** (nessuna rete, nessuna chiave LLM, i CLI finti `ytm` e `yt-dlp`, gli
  agenti finti coi **tool veri** e le rotte vere del Core):

  ```bash
  bun test plugins/media/server/__tests__/mediaE2E.test.ts      # scenario 1–5, 7 e 8
  bun test plugins/media/web/__tests__/mediaRailPanels.test.tsx # scenario 6: il rail cambia agente → cambia pannello
  ```

Dettagli e contratto (pannello per agente, il plugin Media, il wrapper del CLI):
[docs/spec/08-plugins.md](docs/spec/08-plugins.md) §«Il pannello per agente» e §«Caso di
studio: il plugin Media».

---

## Contratti (versione minima)

I client sono due e mezzo (la PWA installata, la CLI `fuego`, il web) e non si aggiornano insieme:
per questo il vocabolario condiviso ha un numero di versione, `PROTOCOL_VERSION` in
`shared/src/version.ts`, che ogni richiesta dichiara in `X-Client-Version`.

> **Una feature che cambia il protocollo aggiorna `PROTOCOL_VERSION` e la tabella; una che non lo
> cambia non tocca niente.**

In pratica: un evento SSE nuovo o un campo **opzionale** nuovo sono additivi (un client vecchio li
ignora, e il test lo dimostra); togliere o rinominare un campo richiede una rotta nuova o una
`-v(N+1)`. Il server **conta e logga** i client sotto `MIN_SUPPORTED_CLIENT` — `GET /api/metrics` →
`clients.byVersion` — e non li rifiuta: la soglia si alza guardando quel numero.

La regola intera, i tre test che la rendono eseguibile e il comportamento della PWA (avviso «nuova
versione disponibile», che **aspetta** un turno in corso) stanno in `docs/spec/10-contratti.md`.

---

## Aggiungere un agente (il meccanismo dei plugin)

### L'idea in cinque righe

Un'app è un **pacchetto npm** dentro `plugins/<id>/` con due entrypoint, `./server` e
`./web`. Il plugin dichiara agenti, tabelle, rotte e (se vuole) il contenuto del pannello
laterale; il Core rende la cornice — barra unica, chat, pannello trascinabile, tutto
schermo, barra mobile, tablet, telefono, tema — **una volta sola, per tutte le app**.

Aggiungere un agente quindi non è "riscrivere una UI": è dichiarare un `BackendAgentDefinition`
e una voce nel manifest web. Aggiungere un'**app** è dichiarare un plugin intero.

### Come il Core scopre i plugin (scoperta statica)

Non c'è discovery a runtime. `scripts/gen-plugin-registry.ts` legge `plugins/*/package.json`
e scrive **due file committati**:

| File generato | Export | Usato da |
| --- | --- | --- |
| `server/src/core/registry/generated.ts` | `backendPluginSources` | `createCore` (mount rotte, agenti, migration) |
| `web/src/apps/generated.ts` | `discoveredFrontendApps` | launcher, route, tema, header |

Da quegli elenchi si costruiscono launcher, navigazione, temi e chat. Il Core **non contiene
un elenco di app**: `backendApps`, `frontendApps`, le route e i temi si derivano dai registry.
I file sono deterministici (ordinati per cartella) e un test fallisce se qualcuno li modifica a
mano o dimentica `bun run plugins:gen`.

La scoperta è statica di proposito: niente `import()` a runtime, tree-shaking di Vite intatto,
`bun --watch` che continua a funzionare, errori di configurazione **all'avvio** invece che alla
prima richiesta.

### Convenzione dei nomi (la trappola numero uno)

Il generatore ricava i nomi degli export dal **nome della cartella**:

| Cartella | Dichiarazione (server) | Factory (server) | Manifest (web) |
| --- | --- | --- | --- |
| `plugins/notes` | `notesBackendApp` | `createNotesBackendApp` | `default` da `<pkg>/web` |
| `plugins/fitness-tools` | `fitnessToolsBackendApp` | `createFitnessToolsBackendApp` | `default` |

Regola: `camelCase` della cartella + suffisso `BackendApp`; la factory è
`create` + `PascalCase` della cartella + `BackendApp`. Se il nome non torna, il file generato
non compila — ed è il modo più rapido per accorgersene.

### Checklist dei file

```
plugins/<id>/
├── package.json          # exports "./server" e "./web"  (obbligatorio)
├── capabilities.ts        # il confine: prefissi di tabelle e rotte  (obbligatorio)
├── server/
│   ├── index.ts           # dichiarazione + factory  (obbligatorio)
│   ├── schema.ts          # tabelle Drizzle (se servono)
│   ├── drizzle/0000_*.sql # migration del solo plugin (se ha tabelle)
│   ├── prompt.ts          # system prompt
│   ├── tools.ts           # custom tool dell'agente
│   ├── <dominio>Service.ts# logica pura, riusata da tool + rotte + CLI
│   ├── hitlHandlers.ts    # Propose & Commit (se l'agente scrive)
│   └── routes/            # rotte REST del dominio
└── web/
    ├── index.ts           # `export { <id>Manifest as default } from "./manifest"`
    ├── manifest.ts        # definePlugin({...}) + icona + RootComponent lazy
    ├── <Id>App.tsx        # RootComponent (di solito ~50 righe con AppWorkspace)
    ├── components/        # viste del pannello
    └── hitl/              # renderer delle card HITL
```

Prendi `scripts/fixtures/fourth-app/plugins/notes/` come modello minimo completo (lo stesso
che usa il gate) e `plugins/books/` come modello "fatto bene".

---

### Passo 1 — il confine: `capabilities.ts`

```ts
import type { PluginCapabilities } from "@fuegolab/shared/plugin";

export const notesCapabilities: PluginCapabilities = {
  tablePrefix: "notes_",        // tutte le tabelle del plugin iniziano così
  routePrefix: "/notes",        // tutte le rotte vivono sotto /api/notes
  // crossReadDeps: ["fitness"], // facoltativo: bridge di sola lettura, dichiarati
};
```

Questo file non importa React né DB ed è **importato da entrambi i lati**: è l'unica cosa che
server e web devono condividere per essere d'accordo.

I prefissi sono `startsWith` e ammettono una lista, perché i plugin storici non si rinominano
(`fitness` dichiara `["fitness_", "body_", "exercise", "workout", "food", …]` e
`["/fitness", "/gym", "/diet"]`). Il **primo** `routePrefix` deve valere `/<id>`.

### Passo 2 — `package.json`

```json
{
  "name": "@fuegolab/plugin-notes",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": { "./web": "./web/index.ts", "./server": "./server/index.ts" },
  "dependencies": {
    "@fuegolab/shared": "workspace:*",
    "drizzle-orm": "0.45.4",
    "hono": "5.0.0",
    "lucide-react": "^0.480.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "typebox": "1.4.8"
  },
  "devDependencies": {
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@types/bun": "1.4.5",
    "typescript": "7.0.2"
  }
}
```

Senza `exports["./server"]` o `exports["./web"]` il generatore si ferma con un errore
esplicito. Le dipendenze che il plugin usa davvero vanno dichiarate qui (non "prestate" dal
Core): è ciò che rende il pacchetto autonomo.

### Passo 3 — il server: dichiarazione + factory

Un plugin server esporta **due cose**:

1. la **dichiarazione** (`notesBackendApp`): `defineBackendApp({...})` costruito **senza**
   database. Serve a validare il confine e a pianificare le migration prima che una richiesta
   possa arrivare.
2. la **factory** (`createNotesBackendApp({ db })`): costruisce l'istanza viva con lo
   **scoped db** del plugin, che il Core passa dopo aver aperto la connessione.

```ts
// plugins/notes/server/index.ts
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb, type CoreDb } from "@core/db/client";
import {
  defineBackendApp,
  type RegisteredBackendApp,
} from "@core/registry/defineBackendApp";
import { notesCapabilities } from "../capabilities";
import { notesEntries, notesSchema } from "./schema";

const SCRIBE_PROMPT = `Sei lo Scriba: tieni le note dell'utente in ordine.
Leggi le note con list_notes e proponi nuovi appunti solo quando servono davvero.
Rispondi in italiano, conciso.`;

export function createNotesBackendApp(
  options: { db?: CoreDb } = {},
): RegisteredBackendApp {
  // `options.db` è lo scoped db: fuori dalle tabelle dichiarate è un errore.
  // Il fallback sul db globale serve solo a test e CLI, dove il Core non c'è.
  const database = options.db ?? defaultDb;

  return defineBackendApp({
    id: "notes",
    capabilities: notesCapabilities,
    schema: notesSchema,
    migrationsDir: path.resolve(import.meta.dir, "drizzle"),
    agents: {
      scribe: {
        id: "scribe",                     // deve coincidere con la chiave
        name: "Scriba",                   // mostrato nel selettore agenti
        systemPrompt: SCRIBE_PROMPT,
        thinkingLevel: "low",
        toolLabels: { list_notes: "Leggo le tue note..." },
        createTools: (ctx) => [
          {
            name: "list_notes",
            label: "Leggo le tue note...",
            description: "Elenca le note dell'utente, dalla più recente",
            parameters: Type.Object({}),
            async execute() {
              const rows = database
                .select()
                .from(notesEntries)
                .where(eq(notesEntries.userId, ctx.userId)) // userId arriva dal Core
                .all();
              return {
                content: [{ type: "text" as const, text: JSON.stringify(rows) }],
                details: {},
              };
            },
          },
        ],
      },
    },
    hitlHandlers: {},
    mountRoutes(router: Hono<AppEnv>) {
      // Il Core monta questo sub-router sotto /api: la rotta finale è GET /api/notes.
      router.get("/notes", (c) => {
        const user = c.get("user");
        return c.json(
          database
            .select()
            .from(notesEntries)
            .where(eq(notesEntries.userId, user.id))
            .all(),
        );
      });
    },
  });
}

export const notesBackendApp: RegisteredBackendApp = createNotesBackendApp();
export default notesBackendApp;
```

Cosa valida `defineBackendApp` **subito** (errore all'avvio, non alla prima richiesta):

- `id` a slug (2–24 caratteri) e prefissi di `capabilities` ben formati;
- almeno un agente, con chiave = `agent.id`, `name`, `systemPrompt` e `createTools`;
- ogni tabella di `schema` dentro i `tablePrefix` dichiarati;
- chiavi HITL nella forma `<dominio>.<azione>` (`book.upsert`, `diet.daily_log`);
- al momento del mount, **ogni rotta** dentro i `routePrefix` (il plugin monta su un router
  cieco: se una rotta esce dal confine, il plugin non si aggancia).

Cosa valida `createBackendRegistry` (chiamato da `createCore`): id unici, tabelle e
`routePrefix` non sovrapposti fra plugin, `crossReadDeps` che citano plugin esistenti.

#### Cosa può dichiarare un agente

| Campo | Effetto |
| --- | --- |
| `systemPrompt` | Le istruzioni dell'agente. Tienile in `prompt.ts`, non inline. |
| `modelOverride`, `thinkingLevel` | Modello/ragionamento dedicati (`off`/`low`/`medium`/`high`). |
| `createTools(ctx)` | I custom tool. `ctx` = `{ userId, appId, agentId, chatId, turnId, assistantMessageId?, emitHitlProposed, emitDelivered? }`. |
| `toolLabels` | Etichette umane dei tool ("Cerco nel catalogo..."): finiscono nei passi dello stream. |
| `toolNames` (opzionale) | Allowlist esplicita: se la dichiari valgono **solo** quei nomi (quindi elenca anche i tuoi) più i tool del Core previsti dal toolbox; se non la dichiari valgono tutti quelli di `createTools` più i tool del Core. |
| `toolbox` | I tre interruttori indipendenti qui sotto. |
| `policy` | Confini di scrittura: `writableDirs`, `deniedWriteDirs`, `maxWriteBytes`, `hitlToolNames`; più `slaveTools: true` per montare i tool master degli slave in background (vedi [docs/spec/11-slaves.md](docs/spec/11-slaves.md)). |

```ts
toolbox: {
  workspace: true,        // read/write nel suo workspace (note/, scripts/, out/)
  sandbox: false,         // bash nel container officina
  skills: "readonly",     // "readwrite" | "readonly" | "off"
}
```

Tutto spento (default) = l'agente ha **solo** i tool del plugin. `workspace: true` fa comparire
da solo il pannello File del Core. `sandbox: true` allarga anche i formati allegabili (chi ha
la shell può trattare qualsiasi file; gli altri hanno la lista di `shared/src/attachments.ts`).

La policy di scrittura è **fail-closed**: chi non è dichiarato scrivibile non lo è, i path sono
confrontati dopo `realpath` (i symlink non ingannano il prefisso), `write` ha un tetto per
chiamata (5 MB di default) e un rifiuto è un `ToolPolicyViolationError` esplicito, mai un file
troncato in silenzio. La diagnostica effettiva si legge da
`GET /api/apps/:appId/agents/:agentId/capabilities`.

### Passo 4 — tabelle e migration (solo se servono)

```ts
// plugins/notes/server/schema.ts
import { integer, sqliteTable, text, index } from "drizzle-orm/sqlite-core";
import { user } from "@core/db/schema"; // unico import ammesso dal Core dello schema

export const notesEntries = sqliteTable("notes_entries", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [index("idx_notes_entries_user").on(t.userId, t.updatedAt)]);

// La mappa è obbligatoria: `defineBackendApp` la usa per verificare i prefissi.
export const notesSchema = { notesEntries };
```

La migration vive **nel plugin**, non nella catena del Core:

```sql
-- plugins/notes/server/drizzle/0000_init_notes.sql
CREATE TABLE IF NOT EXISTS `notes_entries` ( ... );
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_notes_entries_user` ON `notes_entries` (`user_id`, `updated_at`);
```

e si aggancia con `migrationsDir: path.resolve(import.meta.dir, "drizzle")`.

Come girano (sia all'avvio del server sia in `bun run db:migrate`):

1. si calcolano le migration pendenti del Core **e** dei plugin;
2. se c'è lavoro e il DB non è vuoto si fa **un solo** backup pre-migration (`VACUUM INTO`); se
   il backup fallisce non si applica niente;
3. prima il Core (migrator Drizzle su `__drizzle_migrations`), poi i plugin in ordine di
   registry e di file, ognuno nella propria transazione, tracciati in
   `__pos_plugin_migrations(plugin_id, filename, applied_at, baseline)`.

La regola di **baseline** è calcolata guardando `sqlite_master`, non un flag scritto a mano:
nessuna riga per il plugin e tutte le sue tabelle già esistenti → i file si registrano senza
eseguirli (è il caso dei plugin storici, le cui tabelle sono nate dentro il Core); nessuna
tabella esistente → si applicano da zero; alcune sì e alcune no → errore esplicito, nessun SQL.

⚠️ Non far finire le tabelle di un plugin nuovo nella catena del Core: `server/drizzle.config.ts`
elenca anche `../plugins/*/server/schema.ts`, quindi un `bun run db:generate` può emettere SQL
per loro in `server/drizzle/`. Per un plugin nuovo scrivi lo `.sql` in
`plugins/<id>/server/drizzle/` (come fa la fixture), oppure aggiungi al plugin un suo
`drizzle.config.ts` con `out: ./server/drizzle`.

### Passo 5 — scritture: HITL Propose & Commit

Un tool **non scrive mai il DB** aspettando il tap dell'utente: la sessione Pi è occupata e un
reload della PWA perderebbe tutto. Il ciclo è:

1. il tool valida e inserisce una riga in `pending_actions` (`status: "pending"`) con
   `proposePendingAction(...)` di `@core/hitl/propose`, poi chiama `ctx.emitHitlProposed(action)`
   e risponde all'LLM «proposta creata, in attesa di conferma»;
2. il turno si chiude pulito, la card arriva via SSE;
3. l'utente conferma/scarta via REST (`POST /api/actions/:id/confirm`): su SQLite, quindi niente
   si perde;
4. il commit esegue l'handler del plugin e salva `result_json`.

Il collegamento fra tool e handler è la **chiave** `<dominio>.<azione>`, identica nei tre punti:

```ts
// plugins/notes/server/hitlHandlers.ts
export function createNotesHitlHandlers(...): Record<string, HitlHandler> {
  return {
    "note.create": defineHitlHandler({
      payloadSchema: NoteCreatePayloadSchema,     // typebox: validato prima del commit
      computeDedupeKey: (p) => p.title.toLowerCase(), // opzionale, solo dal payload
      async plan(payload, ctx) { /* I/O: rete, file temporanei — fuori transazione */ },
      commit(tx, plan, ctx) { /* SOLO query sincrone su tx. Mai `async`. */ },
      afterCommit(result, plan, ctx) { /* rename, cleanup — best effort */ },
      abortPlan(plan) { /* cancella i file temporanei */ },
    }),
  };
}
```

Tre fasi con contratti di tipo: `plan` è async e fuori transazione, `commit` è **sincrono**
dentro `db.transaction` (una `async function` non compila), `afterCommit`/`abortPlan` fanno
pulizia. `ctx.emitHitlProposed` deve ricevere l'azione **solo** se `proposePendingAction` non
l'ha deduplicata.

Lato web il plugin passa i suoi renderer alla cornice:

```ts
export const noteHitlRenderers = {
  "note.create": { getHeader, CardBody, ReceiptRow },
};
```

`getHeader` decide etichetta e tono, `CardBody` è il form della card (`draft`, `onDraftChange`,
`disabled`), `ReceiptRow` è la riga ricevuta in chat dopo il commit.

### Passo 6 — il web: manifest + RootComponent

```ts
// plugins/notes/web/manifest.ts
import { lazy } from "react";
import { StickyNote } from "lucide-react";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { notesCapabilities } from "../capabilities";

export const notesManifest: FrontendAppManifest = definePlugin({
  id: "notes",
  name: "Note",
  tagline: "Appunti rapidi e bozze",
  basePath: "/notes",          // deve essere "/" + id
  icon: StickyNote,            // componente lucide
  accent: "blue",              // fuego | green | purple | red | yellow | blue
  layout: "focus",             // focus | split | tabs
  hasPanel: true,              // false => niente segmented Chat | <pannello>
  frame: "core",               // "core" = cornice del Core, "custom" = te la disegni tu
  capabilities: notesCapabilities,
  agents: [
    {
      id: "scribe",            // deve esistere anche nel server
      name: "Scriba",
      badgeLabel: "Note",
      description: "Tiene in ordine le note dell'utente",
      workspace: true,         // fa comparire il pannello File del Core
      attachments: "list",     // "any" solo se l'agente ha la shell
    },
  ],
  RootComponent: lazy(() => import("./NotesApp")),
});
```

```ts
// plugins/notes/web/index.ts — entrypoint del pacchetto: il Core importa solo il default
export { notesManifest as default } from "./manifest";
```

`definePlugin()` valida id/basePath/accent/layout/frame/agenti e lancia un errore che elenca
**tutti** i problemi insieme. `validatePluginSet` (chiamato da `web/src/apps/registry.ts`)
rifiuta id, percorsi, tabelle e rotte condivisi fra plugin, e `crossReadDeps` che citano plugin
inesistenti: in sviluppo è un errore, in produzione un `console.error` e si prosegue con i
plugin validi.

Il `RootComponent` di solito è quasi tutto cornice:

```tsx
// plugins/notes/web/NotesApp.tsx
export default function NotesApp() {
  return (
    <AppWorkspace
      manifest={notesManifest}
      hitlRenderers={noteHitlRenderers}
      onActionsCommitted={reload}                 // invalida le query dopo un commit
      panel={{                                    // solo se hasPanel: true
        label: "Note",
        count: notes.length,
        tabs: [{ id: "all", label: "Tutte" }, { id: "recent", label: "Recenti" }],
        activeTab,
        onSelectTab: setActiveTab,
        content: <NotesList ... />,
      }}
      overlay={<NoteDetailSheet ... />}            // fogli/dialoghi sopra la cornice
    />
  );
}
```

| Pezzo | Chi lo decide |
| --- | --- |
| Barra unica (titolo, badge agente, segmented `Chat \| <pannello>`, storico, tema, nuovo) | Core |
| Chat (streaming, HITL, cronologia) | Core, alimentata dagli `agents` del manifest |
| Pannello: trascinamento, 80%, soglia, `Espandi`/`F`, `Esc`, linguette, chiudi | Core |
| Barra mobile a due voci, pagine esclusive < 768 px, due colonne 768–1199 px | Core |
| Pannello File e Skill dell'agente (se `workspace`/`skills`) | Core |
| Contenuto del pannello, prompt, tool, schema, handler HITL, card | **Plugin** |

Con `frame: "custom"` il `RootComponent` ignora `AppWorkspace` e si disegna tutto (per esempio
una dashboard senza chat). Resta responsabile di responsive, temi e accessibilità, e perde le
migliorie future del Core: è l'eccezione, non la strada normale.

#### Dettagli web che si dimenticano

- **Stringhe**: il catalogo è `web/src/core/i18n/strings.it.ts` e `t()` è tipato sulle sue
  chiavi. Se vuoi usare `t("notes.appName")`, aggiungi il namespace `notes` al catalogo
  (`shared`-style: un file dati, al massimo due livelli). Se preferisci non toccare il Core,
  tieni le stringhe in un modulo del plugin — ma niente stringhe sparse nel JSX.
- **Tailwind**: il `@source "../../../../plugins"` in `web/src/core/theme/tokens.css` fa
  scansionare anche i plugin. Le classi devono essere stringhe letterali (niente
  `` `text-${tone}` ``), altrimenti non vengono generate.
- **Import**: `@core/...` e `@/core/...` verso il Core, `@fuegolab/shared/...` verso i
  contratti, nome npm per altri pacchetti del workspace. Il plugin **non** importa un altro
  plugin: i dati incrociati passano da `crossReadDeps` e da tool di sola lettura.
- **Rotte**: chiama `/api/...` con `credentials: "include"`; il Core monta il tuo sub-router
  sotto `/api` e non riscrive i path.

### Passo 7 — registrare il plugin

Sono due righe di manifest e un comando; nessun file del Core cambia a mano.

```bash
# 1. la dipendenza workspace, come farebbe `bun add @fuegolab/plugin-notes`
#    (nei due package.json: server e web, "workspace:*")
bun install
# 2. i due registry generati
bun run plugins:gen
```

`plugins:gen` stampa l'elenco dei plugin trovati e se i registry sono cambiati. Aggiungi al
commit **sia** il plugin **sia** i due file generati (`server/src/core/registry/generated.ts`,
`web/src/apps/generated.ts`), altrimenti il test di allineamento fallisce.

### Passo 8 — verificare

```bash
bun run typecheck        # tipi su shared/server/web/cli, plugin inclusi
bun test                 # suite offline, incluso il confine dei plugin
bun run gate:fourth-app  # prova su una copia del repo che il Core non sia stato toccato
bun run db:migrate       # se il plugin ha tabelle
bun run dev:server       # e `dev:web`, per guardarlo
```

Il gate è la prova del nove: copia il repo in una cartella temporanea, materializza il plugin
`notes` dalla fixture, esegue `bun install` → `plugins:gen` → `typecheck` → `bun test` e
fallisce se un solo file sotto `server/src/core/` o `web/src/core/` è cambiato oltre ai due
generati. Se il tuo plugin richiede modifiche al Core, la domanda giusta è: *è una capacità
mancante del contratto (e allora va aggiunta al Core, per tutti) o una scorciatoia?*

---

### Il confine, in concreto

Dichiarare le capability non basta: il confine viene **applicato** in tre punti.

1. **Statico — import graph.** `server/src/core/registry/__tests__/tableBoundary.test.ts` usa
   `Bun.Transpiler.scanImports` su ogni file di `plugins/<id>/server/**` e fallisce se un
   plugin importa un altro plugin (invece di passare da `crossReadDeps`) o importa
   `@core/db/schema` fuori da `schema.ts` (dove serve solo `user.id` per la FK).
2. **Runtime — scoped db.** Il Core non passa il `db` globale: passa
   `createScopedPluginDb(db, pluginId, { tables, readTables })`, un `Proxy` sull'istanza
   Drizzle esistente (nessun ORM nuovo, nessuna connessione in più) che rifiuta
   `insert`/`update`/`delete` fuori dalle tabelle dichiarate — anche dentro
   `db.transaction(tx => …)` — con `TableBoundaryError`
   (`code: TABLE_BOUNDARY_VIOLATION`), e rifiuta letture e join su tabelle non sue.
   `crossReadDeps` diventano **nomi di tabella in sola lettura**: un bridge dichiarato non
   diventa mai un permesso di scrittura.
3. **Registry.** Collisioni di id, tabelle o prefissi di rotta sono errori all'avvio, non
   warning: due plugin che scrivono la stessa tabella non hanno modo di funzionare, e il
   momento giusto per saperlo è prima della prima richiesta.

Residui noti e accettati: l'SQL grezzo (`db.run(sql\`…\`)`, `sqlite.exec`) e le transazioni HITL
(possedute dal Core) non passano dalla guardia — per questo lo strato statico resta
obbligatorio.

---

### Aggiungere solo un agente a un plugin esistente

Molto meno lavoro, tre modifiche e nessuna rigenerazione:

1. **Server** — una voce in `agents` di `defineBackendApp` (chiave = `id`), con prompt, tool,
   `toolbox` e `policy`; gli handler HITL nuovi vanno in `hitlHandlers`, con chiavi
   `<dominio>.<azione>`.
2. **Web** — una voce in `agents` del manifest, con lo **stesso `id`** (se non coincide, la chat
   risponde `400 VALIDATION` «Agente non valido»). L'ordine del manifest è quello mostrato
   nel selettore; sul server il primo agente della mappa è il default quando il client non
   manda `agentId`.
3. **Stringhe/nome** — catalogo i18n o modulo del plugin; il badge serve solo se gli agenti
   sono più di uno.

Se l'agente scrive, serve anche il giro HITL completo (tool → proposta → handler → renderer).
Un agente che legge soltanto non ha bisogno di nulla di tutto questo.

---

### Errori tipici

| Sintomo | Causa |
| --- | --- |
| Il generato importa un nome che non esiste | Gli export non seguono la convenzione `<cartella>BackendApp` / `create<Cartella>BackendApp`. |
| `Plugin non conforme: …` all'avvio | Li elenca tutti: `basePath !== "/" + id`, `accent` inesistente, agente senza descrizione, prefisso vuoto. |
| `Registro plugin non conforme: tabella "x" dichiarata da "a" e da "b"` | Due plugin dichiarano lo stesso prefisso: il confine è esclusivo. |
| Il plugin non compare nel launcher | Manca la sua `dependencies` in `web/package.json`, oppure non hai rilanciato `plugins:gen`. |
| `Plugin "x": la rotta "/y" è fuori dai prefissi dichiarati` | `mountRoutes` monta fuori da `routePrefix` (ricorda il prefisso `/api` implicito). |
| `TableBoundaryError` a runtime | Il service usa una tabella non dichiarata in `schema`, o il `db` globale invece di `options.db`. |
| `DB in stato ambiguo, alcune tabelle esistono e altre no` | Migration del plugin applicate a metà, o `schema` disallineato dal DB: ripristina il backup e riallinea. |
| Le classi Tailwind della mia vista non hanno stile | Classe costruita dinamicamente: il `@source` vede solo stringhe letterali. |
| `t("notes.x")` non compila | La chiave non esiste nel catalogo i18n tipato: aggiungi il namespace o usa un modulo locale. |
| `bun test` fallisce su `genPluginRegistry` | Hai modificato `plugins/*` senza `bun run plugins:gen` (o hai editato a mano i generati). |

---

## Deploy (produzione su `mate`)

Il deploy è Docker Compose: app + officina (`fuegolab-sandbox`) + supervisor che crea un
container per workspace (`agent-image`, costruito dal `tools` profile). L'app non ha mai
accesso al socket Docker.

1. Prepara i dati **prima** del primo `up` (altrimenti Docker crea `./data` come `root:root`):

```bash
cd /srv/fuegolab
mkdir -p data/{sessions,covers,pi-home,workspaces}
chown -R "${PUID:-1000}:${PGID:-1000}" data
```

2. `.env` da `.env.example`, permessi `600`, fine riga LF, con `BETTER_AUTH_SECRET`
   (`openssl rand -base64 32`), `INVITE_CODE`, `OPENCODE_API_KEY`, `GOOGLE_BOOKS_API_KEY`,
   `SANDBOX_TOKEN` (`openssl rand -hex 32`), `SECRETS_KEY` (`openssl rand -hex 32`) e
   `WORKSPACES_HOST_DIR`.

```bash
cp .env.example .env && chmod 600 .env && sed -i 's/\r$//' .env
```

3. Build e avvio sul mate (non è un checkout git: si copia il codice in `/srv/fuegolab`), poi
   esposizione su **`https://lab.gabrielefuoco.dev`** via Cloudflare Tunnel (`mate`, ingress→`3000`,
   **senza Access**: login better-auth + invito alla registrazione). Dal 27/12/2026 `tailscale serve :8444`
   non esiste più:

```bash
docker compose build agent-image          # immagine degli agenti (profilo "tools")
docker compose up -d --build
curl -s https://lab.gabrielefuoco.dev/api/health
```

4. Aggiornamento: porta il codice nuovo sul server (il checkout di produzione non ha un remote: `tar`/`rsync`, vedi `docs/spec/06-deploy.md`) e `docker compose up -d --build`. Le migration (Core, poi plugin)
   girano sincrone all'avvio dentro `server/src/index.ts`, con backup pre-migration
   automatico se c'è qualcosa da perdere.

5. Backup: mai `cp` a caldo su `app.db` (WAL). A mano:
   `sqlite3 /srv/fuegolab/data/app.db ".backup /tmp/fuegolab-app.db"`. In automatico:
   `scripts/backup.sh` + `scripts/fuegolab-backup.service`/`.timer` (7 giornalieri + 4
   settimanali).

Procedura completa, migrazione del nome e note sul ripristino: `docs/spec/06-deploy.md`.
Backup su Google Drive con `rclone`: skill `backup-drive`.

---

## Dove guardare

- Specifica tecnica per area: `docs/spec/` (`01-core-backend.md`, `08-plugins.md`,
  `09-provider.md`, `10-contratti.md`, `06-deploy.md`, `09-soglie-sqlite.md`, …).
- Mappa di lavoro e ticket aperti: `.scratch/wayfinder/map.md` + `.scratch/wayfinder/tickets/`
  (`bash .scratch/wayfinder/frontier.sh`).
- Esempio minimo completo di plugin: `scripts/fixtures/fourth-app/plugins/notes/`.
- Esempio di plugin con **istanza di default** e `instanceId`: `scripts/fixtures/gate-instance/plugins/journal/`.
- Modello a istanze (membri, `instanceId`, istanza di default): `docs/spec/08-plugins.md` §«Istanze, membri e `instanceId`».
- Plugin di riferimento: `plugins/books/` (HITL, rotte, copertine locali), `plugins/fitness/`
  (due agenti, molte tabelle, motori numerici in TypeScript), `plugins/files/` (agente con
  workspace e shell, senza tabelle).
