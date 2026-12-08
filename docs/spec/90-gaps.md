# 90 · Cosa manca o è sbagliato nel transcript

Confronto sistematico tra il PDF e ciò che serve davvero per costruire. Tre categorie:
**B** = blocca l'esecuzione · **D** = difetto che produrrà un bug · **M** = mancanza da colmare.

La colonna «dove» punta al ticket di `.scratch/wayfinder/tickets/` che chiude il punto.

## B — Verifiche bloccanti

| # | Cosa | Perché blocca | Dove |
| - | ---- | ------------- | ---- |
| G-04 | **Nessuna API di Pi SDK è verificata.** Il transcript scrive `createAgentSession({ cwd, sessionManager, resourceLoader, noTools, customTools, thinkingLevel })`, `SessionManager.open(path)`, `DefaultResourceLoader({ systemPrompt })`, gli eventi `message_update` / `assistantMessageEvent.text_delta` / `tool_execution_start|end` / `message_end`, `session.getLastAssistantText()`, `session.subscribe()`, `session.abort()`, `session.dispose()`, `usage.totalTokens` — e ogni volta aggiunge «verifica la firma esatta nella versione installata». Se una sola di queste è diversa, il Core non parte. | 005, 009 |
| G-06 | **`typebox` vs `@sinclair/typebox`.** Il PDF importa da `typebox` con `Type.Object`, `Type.Optional`, `Type.Union`, `{ minItems }` come secondo argomento. La versione, il nome del pacchetto e il formato degli schemi accettati dai custom tool vanno letti dal pacchetto reale. | 005 |
| G-07 | **Superficie di Better Auth non verificata:** `drizzleAdapter(db, { provider, schema })`, `user.additionalFields`, `authClient.updateUser({ accentColor })`, `authClient.signUp.email(body, { headers })` per il gate d'invito, `auth.api.getSession({ headers })`, cookie `Secure` dietro proxy TLS. In più: nelle 4 tabelle Auth generate da CLI **manca un default su `session.updatedAt` / `account.updatedAt`**, che hanno solo `$onUpdate` → l'insert può fallire. | 006, 016 |
| G-16 | **Google Books non verificato:** quota reale senza API key, semantica di `langRestrict=it`, `printType=books`, durata reale degli URL di `imageLinks` (il PDF assume che serva la cache locale, ma non dice per quanto tempo il thumbnail resta raggiungibile). | 007 |
| G-17 | **Banche dati alimentari non verificate:** licenza del dataset CREA/BDA (usabile? redistribuibile? c'è un CSV scaricabile?), formato di OpenFoodFacts (API per barcode, dump, DuckDB), copertura degli alimenti freschi italiani. Senza questo `foods` resta vuota e la dieta non funziona. | 008, 026 |

## D — Difetti da correggere

| # | Difetto | Correzione | Dove |
| - | ------- | ---------- | ---- |
| G-01 | **Unità dei timestamp incoerente.** `core/db/schema.ts` usa `mode: "timestamp_ms"`, `apps/books/schema.ts` usa `mode: "timestamp"` (secondi). In più `booksService.list` ordina con `date(created_at,'unixepoch')`, che interpreta il valore come secondi: con `books` in millisecondi l'ordinamento della libreria salta. | `timestamp_ms` ovunque; per `read_at` si usa il `text` ISO esistente; l'ORDER BY non deve convertire unità. | 014, 016 |
| G-02 | **`uniqueIndex("uq_books_user_external").on(userId, externalId)` non protegge dai duplicati** quando `externalId` è `NULL` (libro aggiunto a mano o senza corrispondenza Google). SQLite considera distinti i NULL. | Deduplica applicativa: chiave normalizzata `(userId, lower(title), lower(first author))` o colonna `dedupeKey` calcolata, con test che aggiunge due volte lo stesso libro senza `externalId`. | 014, 021 |
| G-03 | **`batch-confirm` non è transazionale.** Ciclo `for` su `confirmSingleAction`: se la terza card fallisce, le prime due sono già committate e la risposta è 500. L'utente vede uno stato che non sa ricostruire. | `db.transaction`, con risultato per-item e `207`/lista parziale esplicita. | 020 |
| G-05 | **Download copertina senza difese.** Nessun limite di dimensione, nessuna allowlist di `content-type`, nessun controllo su redirect. Un URL che risponde `image/svg+xml` viene salvato e poi servito con `Content-Type: file.type \|\| image/jpeg` → SVG con script è XSS sull'origine dell'app. Inoltre `fetch` su URL arbitrario è un SSRF verso la rete interna del mate. | allowlist `jpeg/png/webp`, `maxRedirects: 0`, limite ~2 MB, `Content-Disposition: inline` con `X-Content-Type-Options: nosniff`, host allowlist (`books.google.*`, `lh3.googleusercontent.com`). | 014, 021 |
| G-10 | **Ordine di `serveStatic` e fallback SPA.** `app.use("/*", serveStatic(...))` prima di `app.get("*")` va bene, ma `PUBLIC_DIR` e `idleTimeout: 120` sono gli unici due dettagli che tengono in piedi PWA + SSE: senza `idleTimeout` Bun chiude lo stream a 10s. Da fissare come test/verifica esplicita, non come commento. | Test: richiesta SSE che resta aperta 30s senza eventi non deve chiudersi. | 017, 023 |
| G-11 | **`useChatStream` ha due difetti reali**: `isStreaming` è nelle dipendenze del `useCallback` (la closure si ricrea a metà stream) e `toolsSnapshot` è una variabile locale mutata dentro il handler (stato stale se arrivano eventi dopo il re-render). | `useRef` per lo snapshot, `isStreaming` fuori dalle deps, reducer unico per lo stato del turno. | 028 |
| G-12 | **Abort disallineato.** Il client `abortRef.current?.abort()` chiude il `fetch`; il server riceve `stream.onAbort` e si limita a smettere di emettere, ma **non chiama `session.abort()`**: l'LLM continua a generare e a bruciare token, e il messaggio viene salvato comunque. | Decidere la semantica (stop esplicito = `session.abort()`; disconnessione = il turno prosegue e viene salvato) e implementarla distinta, con test. | 013, 019 |
| G-13 | **`GET /api/chats/:chatId/messages` non ha paginazione** e restituisce tutto. Con `ChatWorkspace` che renderizza ogni messaggio più il carosello per turno, una chat vecchia diventa lenta proprio nel caso d'uso dichiarato (molte chat, storici lunghi). | `?before=&limit=` + `hasMore`, e caricamento a blocchi nel drawer. | 019 |
| G-14 | **`pending_actions` non ha ciclo di vita.** Nessuna scadenza, nessun cleanup, nessun vincolo che impedisca due proposte identiche per lo stesso libro nello stesso turno. Restano per sempre nell'elenco delle chat come pallino arancione. | Policy: scadenza opzionale, cleanup all'archiviazione della chat, deduplica per `(chatId, turnId, actionType, bookId)`. | 014, 020 |
| G-18 | **Formule di `dietEngine` non totalmente specificate.** Il termine NEAT del PDF (`0.04 kcal · kg · passi/100`) non è dimensionalmente coerente: va definita una formula concreta e testata. ACWR non ha regola di dati minimi (cosa restituire con 1 o 2 sessioni?). | Formula esplicita + `status: "insufficient_data"` sotto soglia, entrambe coperte da test. | 018, 024 |
| G-22 | **Nessuna osservabilità.** Nessun logger strutturato, nessun `requestId`, nessuna tassonomia di errori oltre `CHAT_BUSY`/`AGENT_ERROR`. Quando il container sul mate fallisce, si guarda in un `docker logs` muto. | `requestId` per richiesta, log JSON su stdout con `turnId`/`chatId`/`userId` (mai il contenuto dei messaggi), codici errore enumerati. | 017 |
| G-23 | **Nessun limite in ingresso.** Nessun cap sulla lunghezza del prompt, nessun rate limit per utente. Un incollaggio sbagliato o un loop del client consuma il budget del provider. | Cap sul testo (~8k char) con 413, rate limit semplice per `userId` sull'endpoint SSE. | 017, 019 |
| G-29 | **`AppId` è `"books" \| "fitness"`** ma lo scope include un agente dieta dentro `fitness` e la futura CLI. Se si tipizza troppo presto, ogni nuova app è una migrazione di tipi. | `AppId = string` vincolato solo a runtime dal registry; `AgentMeta` resta tipizzato. | 014 |

## M — Mancanze da colmare

| # | Manca | Cosa serve | Dove |
| - | ----- | ---------- | ---- |
| G-08 | **Nessun `tsconfig.json` per workspace**, nessun `paths` per `@personal-os/shared`. `tsc --noEmit` fallisce su ogni import condiviso: il `typecheck` dello script root non può passare. | `tsconfig.json` in `shared/`, `server/`, `web/` che estendono `tsconfig.base.json` con `paths`. | 015 |
| G-09 | **Scaffolding web assente:** `index.html`, `vite-env.d.ts`, `public/icons/{icon-192,icon-512,icon-512-maskable,apple-touch-icon}.png`. Senza le icone il manifest è invalido e la PWA non è installabile — requisito centrale. | File reali, non placeholder rotti; `includeAssets` coerente col manifest. | 015 |
| G-21 | **`server/src/core/env.ts` è citato nell'albero e poi mai scritto.** Il PDF dice «validazione env con Zod/TypeBox all'avvio» e non lo fa. Il container partirebbe con `BETTER_AUTH_SECRET` vuoto. | Parse + validazione fail-fast all'avvio, tipizzato e importato da auth/db/sessionHost. | 015 |
| G-19 | **Zero test per Core e Libri.** Solo i motori Fitness hanno una suite nel PDF. «API testate» senza test sul Core significa non aver verificato HITL, ownership `userId` e SSE — cioè i tre pezzi che possono far danni. | `bun:test`: DB temporaneo, Pi SDK mockato, Google Books mockato, contract test degli eventi SSE, test di isolamento multi-utente. | 012, 022 |
| G-20 | **Primitive UI date per esistenti e mai scritte:** `Button`, `SegmentedControl`, `ResponsiveSheet`, `ListRow`, `Chip`, `Toast`, `IconButton`, `BottomTab`, helper `cn()`. Ogni vista le usa. | Implementazione in `web/src/core/ui/` con gli stessi token. | 028 |
| G-30 | **Il drawer cronologia non ha la parte «gestione»:** archivia, ripristina, rinomina, elimina. Il PDF descrive il cassetto «Archiviate» e le azioni rapide, il codice mostra solo l'elenco. | Viste e chiamate `PATCH`/`DELETE` già previste dal Core. | 028 |
| G-24 | **`GET /api/books/covers/:file` sta sotto `requireAuth`**: funziona per `<img>` same-origin, ma va documentato e testato, altrimenti al primo problema la libreria sembra senza copertine. | Test esplicito con e senza cookie. | 021 |
| G-17b | **Matrice dei 16 tool illeggibile.** L'estrazione PDF ha distrutto la tabella (colonne accavallate). Va riscritta come lista per agente, con nome, tipo (read/HITL), scope. | Riscritta in `docs/spec/03-fitness.md`; va fissata come contratto nel codice. | 025 |
| G-25 | **Autenticazione della CLI non decisa** (SQLite diretta vs HTTP + token utente). | Decisione prima di scrivere la CLI. | 027 |
| G-26 | **Nessun `.gitignore`, README, CI.** `data/` finirebbe nel repo con dentro `app.db` e le credenziali del provider in `pi-config/`. | `.gitignore` fatto; README e pipeline minima in M0/M1. | 015 |
| G-31 | **Isolamento `HOME` del container.** `HOME=/app/data/pi-home` è condiviso da tutti gli utenti: la CLI di Pi potrebbe scrivere stato comune. Non è un problema di sicurezza tra utenti dell'app (il provider è uno solo), ma va scritto esplicitamente per non scoprirlo dopo. | Nota di design + permessi del volume. | 011 |

## Cosa il transcript ha di buono e va riusato così com'è

- Il modello **Propose & Commit** e la sua giustificazione tecnica (sessione Pi bloccata).
- `gymEngine.ts` e `dietEngine.ts`: formule coerenti, `clamp`, arrotondamenti, casi limite trattati.
- Il design system Dark Flat con le cinque accenti e la regola «nessuna card dentro card».
- Il `Stepper` del Core con `initialUpValue` / `initialDownValue` / `allowClear`.
- Il protocollo SSE con le etichette dei tool leggibili.
- Il Dockerfile multi-stage con UID/GID dell'host e `HEALTHCHECK` via `bun -e fetch`.
- Il system prompt anti-stale del Libraio, che è la parte più difficile da indovinare.
