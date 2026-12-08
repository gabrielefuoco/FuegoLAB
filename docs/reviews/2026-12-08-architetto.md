# Review architetto — Piano `.scratch/wayfinder/`

Data: 2026-12-08 · Scope: costruibilità M0/M1/M2 su Windows + container `oven/bun:1-slim` sul mate.

## 1. Fattibilità

Le fondamenta del Core dipendono da quattro superfici dichiarate non verificate (`docs/spec/90-gaps.md` G-04, G-06, G-07, G-16):

- **Pi SDK (`@earendil-works/pi-coding-agent`, `G-04`)**: `transcript.txt:5510-5527, 5926-5966` ipotizza `createAgentSession({ cwd, sessionManager, resourceLoader, noTools, customTools, thinkingLevel })`, `SessionManager.open(absPath)`, `DefaultResourceLoader({ systemPrompt })`, eventi `message_update`/`tool_execution_start|end`/`message_end`, `session.getLastAssistantText()`, `abort()`, `dispose()`. Se `noTools: true` ha un nome diverso, l'agente eredita tool di sistema (rischio sicurezza); se `SessionManager.open` o `DefaultResourceLoader` differiscono, `sessionHost.ts` (`018`) non compila o perde l'isolamento JSONL; se `assistantMessageEvent`/`usage.totalTokens` cambiano forma, `chat/routes.ts` (`019`) emette stream vuoti o `0 ctx`.
- **TypeBox (`G-06`)**: `transcript.txt:6588, 6713` importa `{ Type } from "typebox"` e usa `{ minItems: 1 }`. Se Pi SDK usa `@sinclair/typebox` o un'altra major, i custom tool (`021`, `025`) falliscono a compile/runtime.
- **Better Auth + Drizzle (`G-07`)**: `transcript.txt:5319-5320` ha due import contraddittori; `session.updatedAt` e `account.updatedAt` (`transcript.txt:9347-9349, 9382-9385`) non hanno `.default(...)`, causando `NOT NULL` failure in `INSERT`. Se `auth.api.getSession` o i cookie `Secure` dietro Tailscale TLS (`017`) differiscono, il login si rompe sul mate.
- **Google Books (`G-16`)**: senza verifica di quota anonima (`007`) e redirect copertine (`302`), `G-05` (`maxRedirects: 0` in `014`/`021`) può bloccare il download di tutte le copertine.

**Il ticket 005 NON basta a sbloccare il Core**: (1) `005` è solo lettura statica e cita `server/node_modules/@earendil-works/pi-coding-agent` (`005:50`), che oggi **non esiste** (`server/` è vuoto); serve eseguire prima `009` (installazione + `smoke.ts` su Windows e in `oven/bun:1-slim` per verificare eventi reali e provider `opencode-go`); (2) serve **`006`** (Better Auth + CLI schema generator) per sbloccare `016` e `017`.

## 2. Ordine

La frontiera attuale (`bash .scratch/wayfinder/frontier.sh`) ha due difetti e il grafo `blocked_by` contiene cicli impliciti e blocchi invertiti:

- **Frontiera sporca**: `frontier.sh:33-47` non filtra per milestone, quindi mostra `008` (`milestone: M2`) tra i ticket M0 pronti. `009` e `005`/`006` hanno tutti `blocked_by: []`, ma `005`/`006` chiedono `.d.ts` installati (`005:50`, `006:46`): `009` (o `bun install` base) deve precederli o accompagnarli.
- **Circolarità `017` ↔ `018`/`019`/`020`**: `017` (`blocked_by: [006, 016]`) scrive `server/src/index.ts`, che in `transcript.txt:6977-6980` importa `chatRoutes` (`019`), `hitlRoutes` (`020`), `piSessionHost` (`018`) e `backendApps` (`021`); intanto `019` dipende da `017`. Correzione: spostare `index.ts` (wiring finale + `errorHandler`) fuori da `017` in un passo dopo `019`/`020`/`021`, oppure montare `chatRoutes`/`hitlRoutes` nei rispettivi ticket.
- **Dipendenze mancanti**:
  - `018` hardcoda TTL 10 min e `thinkingLevel` senza dipendere da `013`.
  - `020` usa `AppEnv` (`017`) senza dipendere da `017`; inoltre `020:34` (`emitHitlProposed` su stream chiuso) sta in `core/chat/routes.ts` (`019`), non in `hitl/routes.ts`.
  - `026` (`db:seed:foods`) scrive nella tabella `foods`, definita in `024` (`apps/fitness/schema.ts`), ma `026` ha `blocked_by: [008, 016]` senza `024`.
  - `025` usa `foodSources` (`026`) ma non dipende da `026`.
  - `027` (`cli/`) importa `booksService` (`021`) ma dipende solo da `025`.
- **Blocchi inutili**:
  - `028` (`Web Core`, M1) è bloccato da `023` (`Docker deploy mate`, M0): il frontend si sviluppa in locale (`003`) appena esistono `017`/`019`/`020`. In compenso `028` non elenca `017` (`authClient`).
  - `024` (`gymEngine`/`dietEngine`, M2) è bloccato da `008` (ricerca licenze alimentari): i calcoli puri (`transcript.txt:8100-9305`) non dipendono da `foods`.
  - `015` è bloccato da `005`: gli bastano le versioni risolte da `009` e lo scope da `010`.

## 3. Buchi

Lavoro necessario che oggi **non ha un ticket**:

1. **`server/src/core/registry/{types.ts,index.ts}`**: citato in `01-core-backend.md:29, 91-119` e importato da `017`, `018`, `019`, `020`, `021`, ma nessun ticket tra `015` e `021` lo crea. Va aggiunto a `016` (con `shared/src/*`) o a un ticket dedicato prima di `018`/`020`.
2. **`web/package.json` + `web/vite.config.ts` buildabili già in M0**: `023` (M0) esegue nel `Dockerfile` `bun --cwd web run build` (`06-deploy.md:23`), ma `015` crea solo `index.html`/`main.tsx`/icone e `vite.config.ts` compare solo in `031` (M2). Senza `web/package.json` (script `build`) e `vite.config.ts` (base in M0, PWA `NetworkOnly` su `/api/` già in `028` M1), `023` fallisce la build Docker.
3. **Grilling autenticazione CLI (`G-25`)**: `04-cli.md:44` dice «È un ticket di grilling, non una scelta da indovinare qui», ma non esiste il ticket di grilling corrispondente (è rimasto solo un punto in `027:22, 30`).
4. **Creazione/modifica di `fitness_profiles` e seed `exercises` base (M2)**: `dietEngine` (`024`) richiede `fitness_profiles` (`03-fitness.md:25-27`), ma nessuno dei 16 tool (`03-fitness.md:111-132`) né i ticket `025`/`030` creano o aggiornano il profilo fitness o popolano esercizi iniziali per un nuovo utente (`map.md:50` lo lascia in *Not yet specified*).

## 4. Contraddizioni

- **Timestamp & ordinamento (`G-01`)**: `01-core-backend.md:64-67` impone `timestamp_ms` ovunque e `readAt` `text` `YYYY-MM-DD`; `90-gaps.md:22` dice *«l'ORDER BY non deve convertire unità»*. Però `booksService.list` (`transcript.txt:6395`) fa `coalesce(readAt, date(createdAt, 'unixepoch'))`: senza divisione `createdAt / 1000` (o espressione equivalente `strftime('%Y-%m-%d', createdAt / 1000, 'unixepoch')`), `coalesce` confronta `TEXT` con `INTEGER` (in SQLite ogni `TEXT` ordina sopra ogni `INTEGER` in `DESC`) oppure tratta i ms come secondi. Decisione concreta: tenere `coalesce(readAt, date(createdAt / 1000, 'unixepoch'))` e correggere la frase di `G-01`.
- **Deduplica libri (`G-02` vs `02-books.md` vs `014`)**: `90-gaps.md:23` propone indice su `(userId, lower(title), lower(first author))`, ma `014:21-25` rimette in discussione tra indice DB (a), sola logica applicativa (b) e divieto di libri senza `externalId` (c — che contraddice il test di `G-02`). Inoltre un indice unico su `title+author` blocca edizioni diverse (`externalId` diversi) e `upsertFromHitl` (`transcript.txt:6438-6454`) cerca solo per `bookId` o `externalId`, andando in `SQLITE_CONSTRAINT` se non cerca anche per `dedupeKey`.
- **Semantica di abort (`G-12` vs `013` vs `019`)**: `013:32-33` deve decidere cosa succede su Stop e perdita rete, ma `019:46` già impone «chiudere il client salva il messaggio assistant». Inoltre in `transcript.txt:5872-6023`: (1) `POST /abort` chiama `session.abort()`, ma `routes.ts` non distingue se `prompt()` rigetta (fino a `catch` → emette `AGENT_ERROR` e **perde** il messaggio assistant) o risolve (salva tutto ed emette `turn_end`); (2) se `writeSSE` lancia su socket chiuso prima di `onAbort`, finisce in `catch` e salta `db.insert(chatMessages)`. Va fissato in `013` se `session.abort()` salva il parziale o scarta il turno, con `try/catch` su `writeSSE` separato da `prompt()`.
- **Transazioni SQLite (`G-03`, `020`, `021`)**: `020:30` richiede `batch-confirm` atomico dentro `db.transaction` chiamando `HitlHandler.confirm` (`Promise` in `01-core-backend.md:101`). Ma `booksHitlHandlers["book.upsert"]` → `upsertFromHitl` (`transcript.txt:6457-6462`) fa `await downloadCoverLocally(...)` (HTTP `fetch` fino a 8 s + scrittura disco) dentro la conferma! In `drizzle-orm/bun-sqlite` le transazioni sono **sincrone** (`Database.transaction`), quindi non supportano `async/await` su I/O di rete — e tenere un lock SQLite durante `fetch()` violerebbe `busy_timeout=5000`. Correzione: `HitlHandler` deve eseguire I/O rete/file fuori dalla transazione (download copertine in best-effort prima o dopo, `unlink` dopo commit) e mantenere dentro `db.transaction` solo query SQLite sincrone.
- *(Refuso minore)*: `014:29` e `020:21` citano `G-15`, che in `90-gaps.md:30` si chiama `G-14`.

## 5. Uscita di M0

No: i test del ticket `022` **non bastano** a dichiarare M0 chiuso secondo `004-definizione-di-fatto.md`:

1. `022` usa solo `AgentSessionLike` mockato (`pi.ts`) e fixture statiche (`booksFixtures.ts`): non verifica il contratto reale di Pi SDK (che va provato con almeno 1 smoke/contract test di `sessionHost` + `propose_book_actions` reale prima del deploy), né quota/429 reali di Google Books (`007`).
2. `022` **omette test espliciti** per: `signupGate` (403/200, bypass altre rotte Better Auth) e 401 anonimo (`017`), `GET /api/books/covers/:file` con/senza cookie e tra utenti (`G-24`), disconnect a metà stream (`019:46`), `POST /abort` (`G-12`), `idleTimeout` > 10 s (`G-10`), paginazione `GET /messages` (`G-13`), cap prompt / rate limit (`G-23`), SSRF/redirect/limite 2 MB sulle copertine (`G-05` oltre al solo content-type).
3. M0 si chiude **solo dopo `023` sul mate** (`004:32`), verificando `X-Forwarded-Proto: https` + cookie `Secure`, persistenza su `docker compose down && up`, permessi `UID/GID` + `sqlite3 .backup`, e lo script `curl` E2E reale (`012:31-32`).

## 6. Rischio numero uno

**L'integrazione reale di `@earendil-works/pi-coding-agent` tra Windows e il container `oven/bun:1-slim` (`005` + `009` + `018` + `019`).** È sul percorso critico di quasi tutta la mappa (`015 → 018 → 019 → 021 → 022 → 023 → 028`), e il transcript stesso ammette che tutte le firme chiave (`createAgentSession`, `SessionManager.open`, `DefaultResourceLoader`, `noTools`, eventi `subscribe`, `usage`, `abort`, `typebox`) sono ipotetiche. Se anche solo la soppressione dei tool di sistema, la gestione della directory `PI_CODING_AGENT_DIR`/`HOME`, o il formato degli eventi/TypeBox differisce dal previsto, bisognerà riscrivere insieme `sessionHost.ts`, `chat/routes.ts`, i tool delle app e il mock `test/helpers/pi.ts` dopo aver già costruito sopra di essi.

REPORT: architetto — Il Core poggia su firme Pi SDK e Better Auth non verificate (con 005 privo di node_modules reali e senza il test runtime di 009) e impone db.transaction su bun:sqlite attorno a HitlHandler async che fanno fetch di rete (downloadCoverLocally).
