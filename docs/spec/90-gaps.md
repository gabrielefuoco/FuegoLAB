# 90 · Cosa manca o è sbagliato nel transcript

Confronto sistematico tra il PDF e ciò che serve davvero per costruire. Tre categorie:
**B** = blocca l'esecuzione · **D** = difetto che produrrà un bug · **M** = mancanza da colmare.

La colonna «dove» punta al ticket di `.scratch/wayfinder/tickets/` che chiude il punto.

## B — Verifiche bloccanti

| # | Cosa | Perché blocca | Dove |
| - | ---- | ------------- | ---- |
| G-04 | ~~**Nessuna API di Pi SDK è verificata.**~~ **RISOLTO** — letto l'SDK v1.8.0 installato: quattro firme del transcript sono sbagliate e sono bloccanti (`noTools: "all"` non `true`; `systemPromptOverride` + `appendSystemPromptOverride` + `await reload()` invece di `systemPrompt`; fine turno su `agent_settled` invece di `message_end`; token da `getContextUsage()` invece di `usage.totalTokens`). Vedi `docs/research/pi-sdk-api.md`. Resta da dimostrare **con codice eseguito** che il provider si risolva e che i tool attivi siano esattamente i nostri. | 005 (chiuso), 009 · **coperto da test** (`bun run smoke` + invariante #11) |
| G-06 | **`typebox` vs `@sinclair/typebox`.** Il PDF importa da `typebox` con `Type.Object`, `Type.Optional`, `Type.Union`, `{ minItems }` come secondo argomento. La versione, il nome del pacchetto e il formato degli schemi accettati dai custom tool vanno letti dal pacchetto reale. | 005 · **coperto da test** |
| G-07 | **Superficie di Better Auth non verificata:** `drizzleAdapter(db, { provider, schema })`, `user.additionalFields`, `authClient.updateUser({ accentColor })`, `authClient.signUp.email(body, { headers })` per il gate d'invito, `auth.api.getSession({ headers })`, cookie `Secure` dietro proxy TLS. In più: nelle 4 tabelle Auth generate da CLI **manca un default su `session.updatedAt` / `account.updatedAt`**, che hanno solo `$onUpdate` → l'insert può fallire. | 006, 016 · **coperto da test** (`signupGate` e session cookie in `securityAndEdges.test.ts`) |
| G-16 | ~~**Google Books non verificato.**~~ **RISOLTO** — misurato: **429 alla prima richiesta senza API key** (`quota_limit_value: "0"`), quindi la key è requisito di deploy; `printType=books` non esclude audiolibri; il ranking del transcript sceglie l'edizione sbagliata (Vol. 3 invece di Vol. 1, inglese invece di Einaudi); le copertine non scadono ma il placeholder «image not available» risponde `200` con `max-age=30`. Vedi `docs/research/google-books.md`. | 007 (chiuso), 021 · **coperto da test** |
| G-17 | **Banche dati alimentari non verificate:** licenza del dataset CREA/BDA (usabile? redistribuibile? c'è un CSV scaricabile?), formato di OpenFoodFacts (API per barcode, dump, DuckDB), copertura degli alimenti freschi italiani. Senza questo `foods` resta vuota e la dieta non funziona. | 008, 026 |

## D — Difetti da correggere

| # | Difetto | Correzione | Dove |
| - | ------- | ---------- | ---- |
| G-01 | **Unità dei timestamp incoerente.** `core/db/schema.ts` usa `mode: "timestamp_ms"`, `apps/books/schema.ts` usa `mode: "timestamp"` (secondi). In più `booksService.list` ordina con `date(created_at,'unixepoch')`, che interpreta il valore come secondi: con `books` in millisecondi l'ordinamento della libreria salta. C'è anche un problema di tipo: `coalesce(text, integer)` confronta `TEXT` con `INTEGER`, e in SQLite ogni `TEXT` ordina sopra ogni `INTEGER` in `DESC`. | `timestamp_ms` ovunque; `read_at` resta `text` ISO. La chiave di ordinamento va **normalizzata a testo**: `coalesce(read_at, date(created_at / 1000, 'unixepoch'))`, con la divisione esplicita (review dell'architetto). | 014, 016 · **coperto da test** |
| G-02 | **`uniqueIndex("uq_books_user_external").on(userId, externalId)` non protegge dai duplicati** quando `externalId` è `NULL` (libro aggiunto a mano o senza corrispondenza Google). SQLite considera distinti i NULL. | Deduplica applicativa: chiave normalizzata `(userId, lower(title), lower(first author))` o colonna `dedupeKey` calcolata, con test che aggiunge due volte lo stesso libro senza `externalId`. | 014, 021 · **coperto da test** |
| G-03 | **`batch-confirm` non è transazionale.** Ciclo `for` su `confirmSingleAction`: se la terza card fallisce, le prime due sono già committate e la risposta è 500. L'utente vede uno stato che non sa ricostruire. | `db.transaction`, con risultato per-item e `207`/lista parziale esplicita. | 020 · **coperto da test** |
| G-05 | **Download copertina senza difese.** Nessun limite di dimensione, nessuna allowlist di `content-type`, nessun controllo su redirect. Un URL che risponde `image/svg+xml` viene salvato e poi servito con `Content-Type: file.type \|\| image/jpeg` → SVG con script è XSS sull'origine dell'app. Inoltre `fetch` su URL arbitrario è un SSRF verso la rete interna del mate. | allowlist `jpeg/png/webp`, `maxRedirects: 0`, limite ~2 MB, `Content-Disposition: inline` con `X-Content-Type-Options: nosniff`, host allowlist (`books.google.*`, `lh3.googleusercontent.com`). | 014, 021 · **coperto da test** |
| G-10 | **Ordine di `serveStatic` e fallback SPA.** `app.use("/*", serveStatic(...))` prima di `app.get("*")` va bene, ma `PUBLIC_DIR` e `idleTimeout: 120` sono gli unici due dettagli che tengono in piedi PWA + SSE: senza `idleTimeout` Bun chiude lo stream a 10s. Da fissare come test/verifica esplicita, non come commento. | Test: richiesta SSE che resta aperta 30s senza eventi non deve chiudersi. | 017, 023 |
| G-11 | **`useChatStream` ha due difetti reali**: `isStreaming` è nelle dipendenze del `useCallback` (la closure si ricrea a metà stream) e `toolsSnapshot` è una variabile locale mutata dentro il handler (stato stale se arrivano eventi dopo il re-render). | `useRef` per lo snapshot, `isStreaming` fuori dalle deps, reducer unico per lo stato del turno. | 028 |
| G-12 | **Abort disallineato.** Il client `abortRef.current?.abort()` chiude il `fetch`; il server riceve `stream.onAbort` e si limita a smettere di emettere, ma **non chiama `session.abort()`**: l'LLM continua a generare e a bruciare token, e il messaggio viene salvato comunque. | Decidere la semantica (stop esplicito = `session.abort()`; disconnessione = il turno prosegue e viene salvato) e implementarla distinta, con test. | 013, 019 · **coperto da test** |
| G-13 | **`GET /api/chats/:chatId/messages` non ha paginazione** e restituisce tutto. Con `ChatWorkspace` che renderizza ogni messaggio più il carosello per turno, una chat vecchia diventa lenta proprio nel caso d'uso dichiarato (molte chat, storici lunghi). | `?before=&limit=` + `hasMore`, e caricamento a blocchi nel drawer. | 019 · **coperto da test** |
| G-14 | **`pending_actions` non ha ciclo di vita.** Nessuna scadenza, nessun cleanup, nessun vincolo che impedisca due proposte identiche per lo stesso libro nello stesso turno. Restano per sempre nell'elenco delle chat come pallino arancione. | Policy: scadenza opzionale, cleanup all'archiviazione della chat, deduplica per `(chatId, turnId, actionType, bookId)`. | 014, 020 · **coperto da test** |
| G-18 | **Formule di `dietEngine` non totalmente specificate.** Il termine NEAT del PDF (`0.04 kcal · kg · passi/100`) non è dimensionalmente coerente: va definita una formula concreta e testata. ACWR non ha regola di dati minimi (cosa restituire con 1 o 2 sessioni?). | Formula esplicita + `status: "insufficient_data"` sotto soglia, entrambe coperte da test. | 018, 024 |
| G-22 | **Nessuna osservabilità.** Nessun logger strutturato, nessun `requestId`, nessuna tassonomia di errori oltre `CHAT_BUSY`/`AGENT_ERROR`. Quando il container sul mate fallisce, si guarda in un `docker logs` muto. | `requestId` per richiesta, log JSON su stdout con `turnId`/`chatId`/`userId` (mai il contenuto dei messaggi), codici errore enumerati. | 017 |
| G-23 | **Nessun limite in ingresso.** Nessun cap sulla lunghezza del prompt, nessun rate limit per utente. Un incollaggio sbagliato o un loop del client consuma il budget del provider. | Cap sul testo (~8k char) con 413, rate limit semplice per `userId` sull'endpoint SSE. | 017, 019 · **coperto da test** |
| G-29 | **`AppId` è `"books" \| "fitness"`** ma lo scope include un agente dieta dentro `fitness` e la futura CLI. Se si tipizza troppo presto, ogni nuova app è una migrazione di tipi. | `AppId = string` vincolato solo a runtime dal registry; `AgentMeta` resta tipizzato. | 014 |

## M — Mancanze da colmare

| # | Manca | Cosa serve | Dove |
| - | ----- | ---------- | ---- |
| G-08 | **Nessun `tsconfig.json` per workspace**, nessun `paths` per `@personal-os/shared`. `tsc --noEmit` fallisce su ogni import condiviso: il `typecheck` dello script root non può passare. | `tsconfig.json` in `shared/`, `server/`, `web/` che estendono `tsconfig.base.json` con `paths`. | 015 |
| G-09 | **Scaffolding web assente:** `index.html`, `vite-env.d.ts`, `public/icons/{icon-192,icon-512,icon-512-maskable,apple-touch-icon}.png`. Senza le icone il manifest è invalido e la PWA non è installabile — requisito centrale. | File reali, non placeholder rotti; `includeAssets` coerente col manifest. | 015 |
| G-21 | **`server/src/core/env.ts` è citato nell'albero e poi mai scritto.** Il PDF dice «validazione env con Zod/TypeBox all'avvio» e non lo fa. Il container partirebbe con `BETTER_AUTH_SECRET` vuoto. | Parse + validazione fail-fast all'avvio, tipizzato e importato da auth/db/sessionHost. | 015 |
| G-19 | **Zero test per Core e Libri.** Solo i motori Fitness hanno una suite nel PDF. «API testate» senza test sul Core significa non aver verificato HITL, ownership `userId` e SSE — cioè i tre pezzi che possono far danni. | `bun:test`: DB temporaneo, Pi SDK mockato, Google Books mockato, contract test degli eventi SSE, test di isolamento multi-utente. | 012, 022 · **coperto da test** |
| G-20 | **Primitive UI date per esistenti e mai scritte:** `Button`, `SegmentedControl`, `ResponsiveSheet`, `ListRow`, `Chip`, `Toast`, `IconButton`, `BottomTab`, helper `cn()`. Ogni vista le usa. | Implementazione in `web/src/core/ui/` con gli stessi token. | 028 |
| G-30 | **Il drawer cronologia non ha la parte «gestione»:** archivia, ripristina, rinomina, elimina. Il PDF descrive il cassetto «Archiviate» e le azioni rapide, il codice mostra solo l'elenco. | Viste e chiamate `PATCH`/`DELETE` già previste dal Core. | 028 |
| G-24 | **`GET /api/books/covers/:file` sta sotto `requireAuth`**: funziona per `<img>` same-origin, ma va documentato e testato, altrimenti al primo problema la libreria sembra senza copertine. | Test esplicito con e senza cookie. | 021 · **coperto da test** |
| G-17b | **Matrice dei 16 tool illeggibile.** L'estrazione PDF ha distrutto la tabella (colonne accavallate). Va riscritta come lista per agente, con nome, tipo (read/HITL), scope. | Riscritta in `docs/spec/03-fitness.md`; va fissata come contratto nel codice. | 025 |
| G-25 | **Autenticazione della CLI non decisa** (SQLite diretta vs HTTP + token utente). | Decisione prima di scrivere la CLI. | 027 |
| G-26 | **Nessun `.gitignore`, README, CI.** `data/` finirebbe nel repo con dentro `app.db` e le credenziali del provider in `pi-config/`. | `.gitignore` fatto; README e pipeline minima in M0/M1. | 015 |
| G-31 | **Isolamento `HOME` del container.** `HOME=/app/data/pi-home` è condiviso da tutti gli utenti: la CLI di Pi potrebbe scrivere stato comune. Non è un problema di sicurezza tra utenti dell'app (il provider è uno solo), ma va scritto esplicitamente per non scoprirlo dopo. | Nota di design + permessi del volume. | 011 |

## Aggiunte dalle due review del 2026-12-08

Le review incrociate (`docs/reviews/2026-12-08-architetto.md`, `docs/reviews/2026-12-08-red-team.md`)
hanno trovato difetti che la lettura del transcript non aveva fatto emergere. Sono tutti più
pericolosi dei precedenti perché **solo alcuni di questi producono un errore**: gli altri producono una
perdita silenziosa di dati.

| # | Difetto | Correzione | Dove |
| - | ------- | ---------- | ---- |
| G-32 | **Nessun claim atomico in HITL.** `confirmSingleAction` legge `status === 'pending'`, esegue l'handler (fino a 8 s per scaricare una copertina) e solo dopo aggiorna: doppio tap o due dispositivi leggono entrambi `pending` ed eseguono due insert. Peggio, `confirm` e `reject` concorrenti lasciano un libro scritto con l'azione `rejected`. | `UPDATE … WHERE id = ? AND user_id = ? AND status = 'pending'`, verifica `changes === 1`, `409` su stato incompatibile. | 014, 020 · **coperto da test** |
| G-33 | **`db.transaction` attorno a I/O di rete.** Il batch-confirm transazionale chiama `HitlHandler.confirm` che fa `await fetch()` per la copertina: la transazione di `bun:sqlite` è sincrona, quindi o non compila o tiene il lock oltre `busy_timeout = 5000`, bloccando auth e chat. I file scritti non fanno rollback. | La transazione contiene **solo** SQLite sincrono: risorse esterne scaricate prima, file cancellati dopo il commit. | 014, 020 · **coperto da test** |
| G-34 | **`cwd: PI_CONFIG_DIR`** con `noTools` non verificato: la directory contiene `auth.json` con le chiavi del provider. Una prompt injection che riuscisse ad attivare un tool di lettura esfiltra le credenziali. | `cwd` = sandbox vuota e read-only; `HOME` isolato; test che i tool esposti siano esattamente i `customTools`. | 005, 018 · **coperto da test** |
| G-35 | **Pool Pi indicizzato solo per `chatId`**, e alcuni `UPDATE`/`DELETE` finali senza `eq(userId)` nel `WHERE`. | Chiave `${userId}:${chatId}` + `entry.userId` verificato; `userId` in ogni clausola. | 018, 019 · **coperto da test** |
| G-36 | **`editedPayload` non validato.** Arriva dal client e finisce in `payloadJson` e nel DB senza schema. `mode: "update"` con un `bookId` inesistente crea silenziosamente un duplicato invece di fallire. | Schema TypeBox dichiarato per ogni `HitlHandler`; `409` se `bookId` non esiste o non è dell'utente. | 020, 021 · **coperto da test** |
| G-37 | **ID referenziati senza controllo di proprietà.** `workout_exercises.exerciseId` / `variantId` e `nutrition_logs.recipeId` sono FK verso righe che hanno un `userId`: SQLite accetta l'id dell'utente B. | Verifica di proprietà in ogni service che riceve un id; `NOT_FOUND` (mai `FORBIDDEN`, non si rivela l'esistenza). | 024, 025 |
| G-38 | **`foods` globale con alimenti `custom`.** Gli alimenti custom di un utente inquinano (o espongono) quelli di un altro. | `foods.userId` nullable: `NULL` per CREA/OFF, obbligatorio per `custom`. | 024, 026 |
| G-39 | **Timeout di turno assente.** Se il provider si appende, `busy` resta `true` per sempre e la chat è inutilizzabile fino al restart. Inoltre 1 GB di RAM con un pool senza limite di dimensione è un OOM annunciato. | Timeout di turno (es. 90 s) → `session.abort()`; `busy` rilasciato in `finally`; limite LRU sul pool. | 013, 018, 019 · **coperto da test** |
| G-40 | **`void emit()` senza `try/catch`.** Se la socket è chiusa, la rejection non gestita è fatale su Bun; e se `prompt()` lancia (abort), il testo parziale non viene salvato → messaggio utente orfano. | `writeSSE` in `try/catch` con `streamClosed`; salvataggio del parziale con marcatore di interruzione. | 019 · **coperto da test** |
| G-41 | **Reload a metà stream perde le card.** `GET /messages` non espone il turno attivo, e `ChatWorkspace` renderizza il carosello solo sotto un messaggio `assistant`: dopo un F5 le pending di quel turno sono invisibili. | `activeTurnId` nella risposta + rendering delle pending orfane. | 019, 028 · **coperto da test** (backend `activeTurnId` + orphan actions) |
| G-42 | **Nessun header anti-buffering SSE** (`X-Accel-Buffering: no`, `no-transform`). Il transcript assume che Tailscale non bufferizzi: è un'assunzione, non una garanzia. | Header espliciti + verifica dietro `tailscale serve`. | 019, 023 · **coperto da test** (header SSE; resta verifica dietro `tailscale serve`) |
| G-43 | **Path traversal e directory al posto di file.** `path.basename(".")` risolve alla directory dell'utente; `Bun.file(dir)` → 500. Nessun controllo `startsWith(root)` su `piSessionPath` letto dal DB. | Helper `safeResolveUnder()` + `statSync().isFile()` + validazione del nome file. | 014, 018, 021 · **coperto da test** |
| G-44 | **`arrayBuffer()` prima del controllo di dimensione** e fiducia nel `Content-Type` (o nell'estensione, via `Bun.file().type`). Inoltre Google risponde con `302` verso `googleusercontent.com`: `maxRedirects: 0` romperebbe *tutte* le copertine. | `Content-Length` verificato, lettura a chunk con abort, magic bytes, max 2 redirect solo su host in allowlist con IP pubblico, `nosniff` + `CSP sandbox` in risposta. | 014, 021 · **coperto da test** |
| G-45 | **`CMD ["sh","-c",…]` in produzione.** `sh` resta PID 1 e non inoltra `SIGTERM`: `disposeAll()` non gira, dopo 10 s arriva `SIGKILL` su WAL e JSONL. | Migration dentro `index.ts`; `CMD ["bun", "server/src/index.ts"]`. | 023 |
| G-46 | **`./data` creata da Docker come `root:root`** se non esiste prima; `pi-home/` manca dal `mkdir` del Dockerfile. Con `PUID ≠ 1000` il container non scrive. | Pre-creare le 4 cartelle sull'host con `chown ${PUID}:${PGID}`. | 023 |
| G-47 | **Log del container senza rotazione** e **`pi-config/` dentro il backup**. | `max-size: 10m` / `max-file: 3`; `pi-config/` escluso dal backup (contiene `auth.json`). | 011, 031 |
| G-48 | **Nessun ticket creava il registry** (`core/registry/types.ts` + `index.ts`), pur essendo importato da cinque ticket: buco che avrebbe bloccato quattro sessioni in parallelo. E `web/package.json`/`vite.config.ts` servivano già in M0, perché il `Dockerfile` builda la web. | Aggiunti al ticket dello schema e a quello dello scaffold. | 015, 016 |
| G-49 | **CLI senza identità utente.** La CLI importa i service che pretendono `userId`, ma nessun comando lo fornisce e non esiste un token API. | Ticket di grilling dedicato che blocca l'implementazione. | 032 |
| G-50 | **Nessun ticket creava `fitness_profiles` né il catalogo esercizi.** Senza profilo il `dietEngine` non ha TDEE; senza esercizi la palestra non ha i 2 tap. | Ticket dedicato con onboarding conversazionale e seed del catalogo. | 033 |

### Cosa le review hanno confermato

- Il rischio numero uno è **l'integrazione reale di Pi SDK**, non il volume di lavoro: è sul percorso
  critico di quasi tutta la mappa, e il transcript stesso ammette che tutte le firme chiave sono
  ipotetiche.
- La definizione di M0 **non è soddisfatta dai test previsti**: servono anche i test su `signupGate`,
  401, copertine, disconnessione a metà stream, `abort`, `idleTimeout`, paginazione, cap e rate limit —
  più uno smoke test **reale** dell'SDK (il mock non dimostra il contratto).

## Cosa il transcript ha di buono e va riusato così com'è

- Il modello **Propose & Commit** e la sua giustificazione tecnica (sessione Pi bloccata).
- `gymEngine.ts` e `dietEngine.ts`: formule coerenti, `clamp`, arrotondamenti, casi limite trattati.
- Il design system Dark Flat con le cinque accenti e la regola «nessuna card dentro card».
- Il `Stepper` del Core con `initialUpValue` / `initialDownValue` / `allowClear`.
- Il protocollo SSE con le etichette dei tool leggibili.
- Il Dockerfile multi-stage con UID/GID dell'host e `HEALTHCHECK` via `bun -e fetch`.
- Il system prompt anti-stale del Libraio, che è la parte più difficile da indovinare.
