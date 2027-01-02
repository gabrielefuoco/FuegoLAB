# 08 · Plugin: il contratto per aggiungere un agente

Un'app di FuegoLAB (Libri, Fitness, …) è un **plugin**: un pacchetto npm che dichiara
agenti e, se vuole, una vista laterale. Il core fornisce la cornice — barra unica, chat,
pannello trascinabile, barra mobile, tablet, telefono — una volta sola, per tutte le app.

Il punto: **aggiungere un agente non deve richiedere di riscrivere l'interfaccia**, e
ogni miglioria fatta nel core (per esempio il pannello a tutto schermo) arriva a tutte le
app senza toccarle.

## Installare un plugin

Un plugin è un pacchetto con due entrypoint: `./web` e `./server`. I due registry che lo
dichiarano sono **generati**: nessuno li modifica a mano.

```bash
bun add @fuegolab/plugin-note --cwd server    # manifest: la dipendenza workspace
bun add @fuegolab/plugin-note --cwd web
bun run plugins:gen                           # riscrive i due registry dai package dei plugin
```

`bun run plugins:gen` (`scripts/gen-plugin-registry.ts`) legge `plugins/*/package.json` e
scrive, in ordine di cartella:

- `server/src/core/registry/generated.ts` → `backendPluginSources`;
- `web/src/apps/generated.ts` → `discoveredFrontendApps`.

Route, navigazione, launcher, tema, header e chat si costruiscono da quegli elenchi:
**non si tocca il core** (né `server/src/core/`, né `web/src/core/`). I file generati sono
committati e un test (`scripts/__tests__/genPluginRegistry.test.ts`) fallisce se qualcuno
li modifica a mano o dimentica di rigenerarli. La scoperta è **statica**: niente `import()`
a runtime, il tree-shaking di Vite resta intatto e `bun --watch` continua a funzionare.

Il gate `bun run gate:fourth-app` lo dimostra su una copia temporanea del repo: aggiunge un
plugin `notes` completo (`scripts/fixtures/fourth-app/`), rigenera, e pretende che
typecheck e test passino **senza una sola riga cambiata** in `server/src/core/` o
`web/src/core/` (a parte il registry generato).

### Conformità

`definePlugin()` (`shared/src/pluginValidation.ts`) verifica all'avvio che il plugin
rispetti il resto dell'app e, se non lo fa, **non parte**:

- `id` e `basePath` a slug, con `basePath === "/" + id`;
- `accent` fra quelli esistenti (`green`, `purple`, `red`, `yellow`, `blue`);
- `layout` fra `focus`/`split`/`tabs`, `frame` fra `core`/`custom`;
- almeno un agente, con id univoci, nome e descrizione pieni;
- `capabilities` coerenti: prefissi non vuoti, rotta principale `=== "/" + id`;
- nessun `id`, `basePath`, `tablePrefix` o `routePrefix` condiviso fra due plugin;
  ogni `crossReadDeps` deve citare un plugin che esiste (`validatePluginSet`).

L'errore elenca **tutti** i problemi insieme, non solo il primo.

## Il confine del plugin: le capability

Ogni plugin dichiara in `plugins/<id>/capabilities.ts` (un file senza React e senza DB,
importato **da entrambi i lati**) quali tabelle e quali rotte sono sue:

```ts
export const notesCapabilities: PluginCapabilities = {
  tablePrefix: "notes_",          // tutte le tabelle del plugin iniziano così
  routePrefix: "/notes",          // tutte le rotte stanno sotto /api/notes
  crossReadDeps: ["fitness"],     // facoltativo: bridge di sola lettura, dichiarati
};
```

I prefissi sono `startsWith` e ammettono una lista, perché i plugin storici non si
rinominano: `books` dichiara `"books"`, `fitness` dichiara
`["fitness_", "body_", "exercise", "workout", "food", "recipe", "nutrition_"]` e
`["/fitness", "/gym", "/diet"]`. Il **primo** prefisso di rotta è quello principale e
deve valere `/<id>`.

La verifica è all'avvio, in due punti:

- `defineBackendApp({ id, capabilities, agents, hitlHandlers, schema, mountRoutes })`
  (`server/src/core/registry/defineBackendApp.ts`): id a slug, almeno un agente con
  chiave = `agent.id` e `createTools`, chiavi HITL nella forma `<dominio>.<azione>`, ogni
  tabella dello `schema` dentro i prefissi dichiarati. Le rotte vengono controllate al
  mount, su un router cieco: se una rotta esce dai prefissi, il plugin non si aggancia.
- `createBackendRegistry(apps)`: id unici, tabelle e `routePrefix` non sovrapposti,
  `crossReadDeps` esistenti. Il core lo chiama in `createCore`.

Un plugin che non dichiara le capability non entra nel registry forte: il confine è
obbligatorio, non un'opzione.

## Il confine delle tabelle

Le capability dicono *quali* tabelle sono di un plugin; il confine dice che le altre non si
toccano. Due strati, entrambi verificabili (ticket 134, Q13).

### Strato statico: l'import graph

`server/src/core/registry/__tests__/tableBoundary.test.ts` usa `Bun.Transpiler.scanImports`
su ogni file di `plugins/<id>/server/**` (niente AST esterna, nessuna regex fragile su
stringhe e commenti) e fallisce se un plugin:

- importa un altro plugin — pacchetto (`@fuegolab/plugin-fitness/...`) o percorso
  (`@plugins/fitness/...`) — invece di passare dalle capability;
- importa `@core/db/schema` fuori da `schema.ts` (dove serve solo `user.id` per la FK).

Gli `import type` sono esclusi (non portano valore) e i seed CLI hanno un'allowlist
esplicita: girano fuori dal core, con `useLegacyDefaultDb`. L'errore arriva in `bun test`, non
in produzione.

### Strato runtime: lo scoped db

`createCore` non passa ai plugin il `db` del core ma `createScopedPluginDb(db, pluginId,
{tables, readTables})` (`server/src/core/registry/scopedDb.ts`): un `Proxy` sull'istanza
Drizzle esistente — nessun ORM nuovo, nessuna connessione in più — che:

- rifiuta `insert`/`update`/`delete` su una tabella non dichiarata, **anche** dentro
  `db.transaction(tx => ...)`, con `TableBoundaryError` (`code:
  TABLE_BOUNDARY_VIOLATION`): un errore del confine, non un `SQLITE_CONSTRAINT` a caso;
- rifiuta `select(...).from(...)` e i join su tabelle che non siano le sue o in
  `crossReadDeps`;
- lascia passare tutto il resto, invariato.

Il costo per query è quello di un controllo su un `Set` alla costruzione del builder, e la
guardia si paga una volta: quando il plugin costruisce i service con il `db` ricevuto. Il
core risolve `crossReadDeps: ["fitness"]` in **nomi di tabella** tramite la proprietà
dichiarata nel registry (`tableOwners`), così un bridge di sola lettura non diventa mai un
permesso di scrittura.

Residui noti, documentati nel ticket: l'SQL grezzo (`db.run(sql\`…\`)`, `sqlite.exec`) e le
transazioni HITL (`withTx(tx)`, possedute dal core) non passano dalla guardia. Per questo lo
strato statico resta obbligatorio: da solo il runtime non basterebbe.

## Istanze, membri e `instanceId`

L'**istanza** è l'unità di proprietà di FuegoLAB: un contenitore con un nome che possiede
**dati**, **workspace** su disco e **membri**, e contiene uno o più **agenti** (definiti dal
plugin). Un libro appartiene a un'istanza Libri, una spesa a un'istanza Fitness, un viaggio è
un'istanza Viaggi. Il 2×2 «1..N agenti × 1..N utenti» è il prodotto cartesiano: un'istanza
con un solo membro è il caso normale, una condivisa è lo stesso oggetto con più righe in
`instance_members`.

| Pezzo | Dove vive |
| --- | --- |
| `instances`, `instance_agents`, `instance_members` | tabelle del **Core** (`server/src/core/db/schema.ts`) |
| Rotte `/api/v1/instances…` (crea, elenca, rinomina, cancella, membri, agenti, `/api/v1/users`) | **Core** (`server/src/core/instances/routes.ts`) |
| Guardie di appartenenza (`roleOf`, `assertMember`, `accessibleChatWhere`, `findAccessibleChat`) | **Core** (`server/src/core/instances/`) |
| Workspace | `<DATA_DIR>/workspaces/<instanceId>` — uno, condiviso da agenti e membri (`server/src/core/workspace/paths.ts`) |
| Chat, messaggi, allegati, artefatti, HITL, routine, automazione | del **Core**, con lo scope dell'istanza |
| Tabelle di dominio, rotte, tool | **plugin**, con `instance_id` in ogni tabella |

### Ruoli e regole di accesso

- **titolare** (`owner`) = chi crea l'istanza; **membro** (`member`) = chi viene aggiunto fra gli
  utenti già registrati (niente inviti via email: `POST /api/v1/instances/:id/members { userId }`).
- Il titolare aggiunge/toglie membri e agenti, rinomina, passa il titolo, cancella l'istanza.
  Il titolare non si auto-rimuove (prima passa il titolo o cancella l'istanza) e l'istanza ha
  sempre almeno un agente.
- **Qualunque membro** usa tutto il resto: scrive in chat, confirma o annulla le proposte HITL,
  legge e scrive i dati e il workspace, rinomina/archivia le chat. I messaggi di un membro tolto
  restano nell'istanza col suo nome.
- **Non membro = 404** su ogni rotta dell'istanza (non deve nemmeno poter indovinare che l'id
  esiste). **Membro su azione da titolare = 403** (l'istanza la conosce già). Un id di un'altra
  istanza — anche dello stesso plugin — non esiste: 404.
- L'appartenenza è **per istanza**: tolti da un viaggio restano nella propria libreria.

### Come un plugin usa l'istanza

1. **Tabelle**: ogni tabella di dominio ha `instance_id` (FK a `instances.id`, `ON DELETE
   CASCADE`) — è il primo campo che si dichiara in `schema.ts`. Lo scoped db del Core
   (`createScopedPluginDb`) rifiuta un `insert` senza `instance_id` e ogni query fuori dalle
   tabelle del plugin: la guardia vale anche dentro le transazioni HITL. Il servizio filtra
   **sempre** per `instanceId` (`WHERE instance_id = ?`), mai per utente.
2. **Rotte**: `requestInstanceId(c, user, "<appId>", resolveInstance)` risolve l'istanza con
   una convenzione unica:
   - `?instance=<id>` (o `?instanceId=`, oppure `instanceId`/`instance` nel corpo JSON) → deve
     essere un'istanza di **quella app** di cui si è titolare o membri; altrimenti 404
     (`assertMember` + controllo `appId`);
   - niente parametro → l'**istanza di default** dell'app, creata al primo uso se manca
     (`ensureDefaultInstance`, id deterministico `inst-<appId>-<userId>`); se l'app non
     dichiara un default e l'utente vede una sola istanza, quella; se ne vede più d'una,
     `400 VALIDATION` che chiede `?instance=`; se non ne vede, `404`.
3. **Tool**: `ToolContext` porta `instanceId` (chiave del workspace dell'istanza),
   `chatInstanceId` (l'istanza vera della chat, per le proposte HITL) e `authorId` (chi ha
   scritto il messaggio del turno). I tool leggono/scrivono con `ctx.instanceId` e propongono con
   `proposePendingAction({ instanceId: ctx.chatInstanceId, proposedBy: ctx.authorId, … })`:
   qualunque membro conferma, e la card mostra «proposto da X · confermato da Y».
4. **Workspace**: niente path per utente — `workspaceDirFor(instanceId, dataDir)`. Il file
   caricato da A in `inbox/` è lo stesso che B vede, e sparisce a B quando esce dall'istanza.

### L'istanza di default: dichiararla senza toccare il Core

Un plugin nuovo dichiara la propria istanza di default in **due punti del plugin**, mai in
`server/src/core/`:

```ts
// plugins/<id>/web/manifest.ts — per la cornice (rail, stato vuoto, nome suggerito)
export const notesManifest = definePlugin({
  // …
  defaultInstanceName: "Il mio diario",
});

// plugins/<id>/server/index.ts — per il server (creazione pigra al primo uso)
defineBackendApp({
  // …
  defaultInstanceName: "Il mio diario",
});
```

`createCore` registra le dichiarazioni del registry sul proprio db
(`registerPluginDefaultInstances`): al primo uso `ensureDefaultInstance` crea l'istanza
`inst-<appId>-<userId>` col nome dichiarato e con **tutti** gli agenti del plugin (in ordine di
dichiarazione). Senza `defaultInstanceName` l'app non ha un'istanza di default: il rail parte
vuoto e l'istanza nasce dal «+» (è il caso di Viaggi). Il catalogo storico di
`server/src/core/instances/defaults.ts` resta per Libri, Fitness, Briefing e Media (e come
ripiego per test/CLI senza core).

### Le prove: e2e della condivisione e gate

- **`bun test server/src/core/instances/__tests__/sharingE2E.test.ts`** — lo scenario a due
  membri dalle rotte vere (Core + plugin Viaggi, `FakeAgentSession`, nessuna rete): A crea
  l'istanza, aggiunge B, scrivono nella stessa chat (bolle con `author`), A chiede una tappa e
  **B conferma** la proposta HITL (`proposedBy`/`decidedBy`), B non amministra (403), C non vede
  nulla (404), A toglie B e per B spariscono dati e file.
- **`scripts/e2e-sharing.sh`** — lo stesso percorso in `curl` contro `BASE_URL`, sul modello di
  `scripts/e2e.sh`; senza chiavi si lancia prima il finto
  (`bun run server/scripts/e2e-sharing-fake-server.ts`).
- **`bun run gate:fourth-app`** — aggiungere un'app non tocca il Core.
- **`bun run gate:instance`** — su una copia temporanea del repo materializza il plugin di prova
  `journal` (`scripts/fixtures/gate-instance/`), rigenera i registry, fa `typecheck`, esegue il
  controllo runtime (istanza di default dichiarata dal plugin, `instanceId`, condivisione,
  isolamento) e pretende **zero** modifiche sotto `server/src/core/` e `web/src/core/` (a parte i
  due registry generati).

## Caso di studio: il plugin Briefing

Il **Briefing** (mappa 5, ticket 184–188) è l'esempio di un'app intera costruita **sul Core
senza toccarlo**: il plugin è leggero (`plugins/briefing/`: due tabelle `briefing_sources` e
`briefing_items`, il job di fetch, il Curatore e la sua skill, il pannello Fonti) e tutto il
resto — artefatti, renderer, routine, notifiche, presenza, istanze — sono capacità del Core.
È il modello da guardare per un'app che produce **documenti** invece di dati in tabella.

### Dati del plugin: fonti e item

- `briefing_sources` e `briefing_items` hanno `instance_id`: le fonti sono dell'**istanza**
  (due istanze non si vedono le fonti) e ogni query filtra per `instanceId`.
- Una fonte è `rss` o `youtube`, con `tier` `important`/`normal`, `active`, `category`
  libera, `last_fetch_at`, `etag`/`last_modified` e l'ultimo errore persistito
  (`last_error`/`last_error_at`, azzerato dal primo fetch riuscito).
- Il **job di fetch** è codice del plugin, non dell'agente (`POST /api/briefing/fetch` e il
  `beforeRun` della routine): conditional GET con `If-None-Match`/`If-Modified-Since`,
  `304` = nessun item nuovo; altrimenti parsing RSS/Atom/YouTube e inserimento degli item
  nella **finestra** dall'ultimo fetch riuscito (24h la prima volta, tetto 48h). Gli item
  sono unici per `guid`/URL normalizzato dentro l'istanza: un secondo fetch non duplica.
- Le rotte del pannello: `GET/POST /api/briefing/sources`, `PATCH/DELETE
  /api/briefing/sources/:id`, `POST /api/briefing/discover` (URL → feed: **la stessa**
  funzione del tool `briefing_add_source`), `POST /api/briefing/fetch`, `GET
  /api/briefing/items` (`?since=&publishedSince=&sourceId=&limit=`).
- Il seed delle fonti della skill `rss-feed` sta in `server/seed/importFeeds.ts` (script
  `seed` del pacchetto del plugin).

### Il Curatore e la skill nel workspace

- Un solo agente, `curator` (il **Curatore**): prompt **breve** in `server/prompt.ts` (ruolo,
  dove scrive, la regola d'oro dell'artefatto, i tool, la struttura editoriale) e la
  procedura completa in una **skill nel workspace**.
- La skill è dichiarata come `skillSeeds: { briefing: briefingSkillFiles() }` nel
  `BackendAgentDefinition`; il Core la semina in `<workspace>/skills/briefing/` prima del
  loader (`SKILL.md` + `references/fonti.md`, `redazione.md`, `approfondimenti.md`). Il
  prompt ne vede nome e descrizione; il corpo e le reference si leggono con `read` quando
  serve (divulgazione progressiva, `toolbox.skills: "readonly"`).
- Tool del plugin (sui dati dell'istanza): `briefing_list_sources`, `briefing_add_source`,
  `briefing_set_source`, `briefing_get_items` (item nuovi dall'ultimo briefing letto in
  `briefings/` oppure da `since`). Tool del **Core** che l'agente eredita col workspace:
  `read`, `write`, `save_artifact` (più `web_search`/`fetch_content` dalla policy web).
- Il Curatore scrive e salva **senza HITL**: il briefing non è una decisione della persona;
  la regola sta nel prompt e nella skill.

### Il briefing è un artefatto-documento

- Il briefing non è una riga di dominio né una spec di widget: è un **documento markdown**
  nel workspace dell'istanza, `briefings/AAAA-MM-GG.md`. Il Curatore lo scrive con `write` e
  lo registra con `save_artifact({ path })`.
- `save_artifact` è del **Core** (sta con il workspace, non con il plugin): un artefatto è
  un documento dell'istanza (`kind` dedotto dal file: `.md` → markdown, `.html` → pagina),
  il file è la verità e la riga in `artifacts` è solo la voce d'indice. Stesso `(instanceId,
  path)` = stesso artefatto: un secondo salvataggio è un **upsert** (titolo e `updatedAt`
  cambiano, nessun duplicato) ed è **silenzioso**.
- Rotte del Core: `GET /api/apps/:appId/artifacts[?instance=]` (elenco dell'istanza, dal più
  recente), `GET /api/artifacts/:id`, `GET /api/artifacts/:id/content` (il documento letto
  dal disco), `POST /api/apps/:appId/artifacts` (la persona registra un file),
  `PATCH /api/artifacts/:id` (rinomina), `DELETE /api/artifacts/:id` (toglie dalle viste, il
  file resta). La superficie **Artefatti** (`web/src/core/artifacts/`) è il terzo pannello,
  di pari importanza alla chat.
- Il briefing si scrive **sempre**: anche a giornata vuota il file esiste e dice «Niente di
  rilevante oggi» (istruzione nel prompt e nella skill, non un ramo del codice).

### Un motore di resa solo (ADR 0002)

- Chat, artefatti e viste usano lo stesso renderer ricco (`web/src/core/markdown/Markdown.tsx`
  + `web/src/core/widgets/AssistantBody.tsx`): `AssistantBody` spezza le fence
  `openui-lang` (widget OpenUI) dal resto della prosa; il `Markdown` rende GFM/KaTeX,
  mermaid (facciata lazy, libreria self-hosted), HTML **sanificato** (`rehype-raw` +
  `rehype-sanitize`: via `<script>`, `on*`, `javascript:`, `iframe`), l'embed YouTube da un
  link da solo su una riga o da una fence `youtube` (facciata lazy, iframe solo al click) e
  l'anteprima OpenGraph dei link nudi chiesta al server (`GET /api/link-preview?url=…`,
  fetcher del Core con cache e difese anti-SSRF).
- Il contenuto dell'artefatto si legge dal file (`GET /api/artifacts/:id/content`): un `.md`
  passa da `AssistantBody`, un `.html` va in un `iframe sandbox` senza same-origin. Il file
  è la verità: se l'agente lo riscrive, la lettura mostra il testo nuovo.
- Per questo un plugin che produce documenti non scrive rendering: gli basta scrivere il
  markdown giusto e chiamare `save_artifact`.

### La routine delle 06:00

- Il plugin dichiara la sua routine di default in `defineBackendApp`:
  `defaultRoutine: { agentId: "curator", name, instruction: "Scrivi il briefing di oggi",
  triggerKind: "schedule", cron: "0 6 * * *", timezone: "Europe/Rome", beforeRun }`. Alla
  nascita dell'istanza (di default o creata a mano) il Core la crea con id deterministico
  `rt-default-<instanceId>`; orario e istruzione restano modificabili dalla UI.
- `beforeRun` è il **fetch** (`service.fetch(instanceId)`): un passo deterministico che lo
  scheduler esegue **prima** di accodare il messaggio del turno. Il Curatore legge soltanto
  (`briefing_get_items`): una strada sola per scaricare, niente doppioni.
- La generazione a mano passa dalla chat («fammi il briefing di oggi», oppure «Genera
  adesso» nel pannello Fonti che mette quel messaggio nel composer): stesso agente, stesso
  path, stesso artefatto.

### La notifica

- Alla **prima creazione** di un artefatto il Core notifica i membri dell'istanza con una
  riga `type: "artifact"`, titolo `Nuovo artefatto: <titolo>`, link
  `{ kind: "artifact", appId, artifactId }`, `actorId: null` (l'ha causata l'agente).
  L'upsert sullo stesso path non notifica; chi ha causato un salvataggio da persona non si
  notifica.
- La soppressione per **presenza** è di `notify()` (ticket 189–190): il client manda
  `POST /api/presence` col battito `{ appId, instanceId?, chatId?, artifactId? }`; per un
  link `artifact` è presente solo chi sta guardando **quell'artefatto** (stesso `appId` e
  stesso `artifactId`), e la riga non nasce. Presenza e preferenze per tipo valgono per
  tutte le sorgenti, non solo per il Briefing.

### Le prove

- **`bun test plugins/briefing/server/__tests__/briefingE2E.test.ts`** — lo scenario 1–6 del
  ticket 188, offline: discovery e fonti RSS/YouTube da fixture, tick delle 06:00 (fetch +
  Curatore finto con i tool veri `briefing_get_items`/`write`/`save_artifact`), artefatto in
  `GET /api/apps/briefing/artifacts` col contenuto ricco (markdown, `openui-lang`, mermaid,
  HTML con `<script>`, YouTube, link nudo), notifica in inbox se non stai guardando,
  giornata vuota con «Niente di rilevante oggi», seconda generazione nello stesso giorno che
  aggiorna lo stesso artefatto senza duplicare né rinotificare.
- **`bun test web/src/core/markdown/__tests__/briefingRichRender.test.tsx`** — lo stesso
  documento nel renderer ricco: widget, mermaid, HTML sanificato, YouTube lazy, anteprima
  del link.

## Caso di studio: il plugin Studio — minimale, senza tabelle né pannello

Lo **Studio** (`plugins/studio/`, ticket 205) è la prova del confine opposto a quello del
Briefing: l'app che non aggiunge **niente** al Core. Un agente, l'**Insegnante**, e la sua
skill; tutto il resto — workspace, artefatti con frontmatter, superficie a libreria,
selezione → chat, istanze — è del Core.

### Il plugin: un agente e una skill

- `capabilities.ts` dichiara i prefissi (`studio_`, `/studio`) **riservati** per il futuro,
  ma il plugin non ha `schema`, non ha `migrationsDir`, non monta rotte, non ha pannello
  (`hasPanel: false`, `frame: "core"`, `layout: "focus"`), `hitlHandlers: {}`,
  `createTools: () => []`: `tableNames` è vuoto e la verifica di `defineBackendApp` passa
  senza tabelle da controllare.
- L'istanza di default è **«Studio»** in entrambi i posti: `defaultInstanceName` nel manifest
  web e in `defineBackendApp` (`inst-studio-<userId>` nasce al primo uso).
- `toolbox: { workspace: true, sandbox: true, skills: "readonly" }` e
  `policy: { writableDirs: ["notes", "scripts", "out", "studio"] }`: l'Insegnante scrive le
  lezioni in `studio/<materia>/`, può lanciare comandi nella shell (per i PDF e le
  conversioni) e legge le skill senza modificarle; `inbox/` resta dell'utente.

### La skill seminata e quella condivisa

- La skill dell'Insegnante si dichiara come `skillSeeds: { studio: studioSkillFiles() }`:
  il Core la semina in `<workspace>/skills/studio/` (`SKILL.md` + `references/fonti.md`,
  `lezione.md`, `esempi.md`) prima del loader. Come per il Briefing, il prompt ne vede solo
  nome e descrizione; il corpo si legge col tool `read` quando serve.
- La skill **condivisa** `artefatti` (ticket 204) la semina `createCore` una volta per server
  in `<DATA>/workspaces/_shared/skills/artefatti/`: `skillsDirsFor` la aggiunge a ogni
  workspace d'istanza. È la convenzione valida per tutte le app che producono documenti.
- **Il `read` deve poter leggere le skill** (ticket 207). La skill condivisa sta **fuori** dal
  workspace dell'istanza (`../_shared/skills`), ma il prompt la nomina col suo path assoluto e
  con `skills/<nome>/SKILL.md`: `createSandboxReadTool` ammette quelle radici
  (`<workspace>/skills` e `../_shared/skills`) con lo stesso controllo symlink-safe
  (`assertRealPathUnder`) e nient'altro di `_shared`. Senza, la divulgazione progressiva era
  una promessa vuota: `read` rispondeva `Percorso non consentito` e l'agente non poteva
  leggere la convenzione che il prompt gli diceva di seguire. La prova sta in
  `server/src/core/attachments/__tests__/readSkills.test.ts` e nello scenario e2e.

### Le fonti e le lezioni

- Le fonti si caricano in `inbox/` (`POST /api/workspace/upload`), un formato qualunque:
  l'agente ha la shell. Testo, markdown e i documenti comuni (PDF, Excel, Word, CSV)
  si leggono con `read`, che li estrae in testo automaticamente; per conversioni più
  spinte resta `bash` col sandbox (`pdftotext -layout inbox/reti.pdf out/reti.txt` o
  `pypdf`), conversione in `out/`/`notes/`.
- Le lezioni sono **artefatti**: `studio/<materia>/NN-slug.md` con il frontmatter
  (`title`, `date`, `tags`, `status: bozza` di default, `order: NN`), scritto con `write` e
  registrato con `save_artifact({ path })` del Core. `studio/<materia>/fonti.md` è l'indice
  delle fonti (file di servizio, non si registra).
- La superficie Artefatti raggruppa per cartella (`studio/<materia>`), filtra per tag e
  stato, ordina per `order` o data: tutto dalle colonne che il Core indicizza dal frontmatter
  (ticket 202).
- Selezione di un passaggio → «Spiega» / «Chiedi all'agente»: `composeArtifactQuestion`
  (`web/src/core/artifacts/askAgent.ts`, ticket 203) compone citazione, artefatto, sezione e
  istruzione; la bozza finisce nel composer della chat, non parte da sola.
- Il corpus code-teacher si importa una volta con
  `bun run --cwd plugins/studio seed -- …` (ticket 206): `data/lessons/**/*.md` → artefatti in
  `studio/<sezione>/` col frontmatter derivato e le immagini accanto. Mappatura completa in
  `plugins/studio/README.md`.

### Le prove

- **`bun test plugins/studio/server/__tests__/studioE2E.test.ts`** — lo scenario 1–6 offline:
  istanza di default «Studio», upload di un `.txt` e di un `.pdf` in `inbox/`, Insegnante
  finto coi tool veri (`read`, `write`, `bash`, `save_artifact`) e un finto `pdftotext`
  dietro un finto sandbox, `studio/reti/01-tcp-udp.md` + `02-http.md` registrati,
  `GET /api/apps/studio/artifacts` con titolo/data/tag/stato/`order` dal frontmatter, filtri
  (`tag`, `folder`, `status`) e `sort=order`, la domanda composta da `composeArtifactQuestion`
  che arriva in chat e ottiene risposta, le skill scoperte nel prompt (nome + descrizione, non
  il corpo) e lette col `read`, il corpus importato che espone callout/tabella/mermaid/formula.
- **`bun test plugins/studio/web/__tests__/studioLibrary.test.ts`** — gli stessi DTO nella
  libreria della superficie: cartelle, filtri per tag/stato, `order`, data dal frontmatter.
- **`bun test plugins/studio/web/__tests__/studioRichRender.test.tsx`** — la lezione del
  corpus resa dal motore ricco: callout, tabella, mermaid, formule KaTeX (in linea e in
  blocco).
- Il gesto di selezione → bozza nel composer è provato in
  `web/src/core/layout/__tests__/artifactsSurface.test.tsx` (ticket 203); la funzione pura in
  `web/src/core/artifacts/__tests__/askAgent.test.ts`.

## Caso di studio: il plugin Media — un motore, due agenti, due pannelli

**Media** (`plugins/media/`, mappa 6, ticket 195–201) è l'app che porta due agenti nella
stessa istanza — **`musica`** (YouTube Music) e **`video`** (canali e trascrizioni) — con un
**motore unico** di dominio e il pannello che segue l'agente attivo. Tutto gira **sul
server**: il plugin lancia i CLI `ytm` e `yt-dlp` sulla macchina di FuegoLAB, non nel
sandbox; gli agenti vedono solo i loro tool.

### Dati del plugin: catalogo, raccolte, canali

- `capabilities.ts`: `tablePrefix: "media_"`, `routePrefix: "/media"`; istanza di default
  **«I miei media»** (`inst-media-<userId>`, con `curator`, `video`, `musica`).
- Tabelle (tutte con `instance_id`, migration `plugins/media/server/drizzle/0000_init_media.sql`):
  `media_items` (catalogo per `videoId`, `kind: music | video`; lo stesso id vale per un video
  e per la sua traccia musicale), `media_collections` (raccolte locali, con
  `remotePlaylistId` quando sono collegate a una playlist di YouTube Music),
  `media_collection_items` (una raccolta è un insieme di `videoId`: può mescolare brani e
  video), `media_channels` (i canali seguiti di Media, lista propria dell'app). Il catalogo
  non si pota in v1.
- **Nessuna tabella `proposals`**: le proposte stanno in `pending_actions` del Core (HITL
  dell'istanza, ticket 174) come per ogni altro plugin — `media.collection`, `media.like`,
  `media.music_proposal` (handler in `plugins/media/server/hitlHandlers.ts`).
- Rotte del pannello e della CLI, tutte scoped all'istanza (`?instance=`): `GET/POST/PATCH/DELETE
  /api/media/collections…` e i loro item, `GET /api/media/items`, `GET/POST/PATCH/DELETE
  /api/media/channels`, `GET /api/media/videos` (con `transcribed` sì/no dal workspace),
  `GET /api/media/proposals` (la coda del pannello: le stesse `pending_actions` della card),
  `GET /api/media/ytm/status` (solo titolare: `ytm doctor`).

### I due agenti e il passaggio del testimone

- **`musica`** — `toolbox: { workspace: false, sandbox: false, skills: "off" }`: niente file,
  niente comandi. Lettura: `media_search` (via `ytm search --json`, gli item entrano nel
  catalogo come `kind: music`), `media_get_library`, `media_get_history`,
  `media_list_collections`, `media_get_collection`. Proposte HITL: `media_propose_collection`
  (create / update / delete / add_items / remove_items — anche collegare una playlist già
  esistente con `remotePlaylistId`: si legge, non si riscrive) e `media_propose_like`
  (like / unlike). La card porta i **titoli** (non solo gli id; payload con tetto a
  `MAX_PROPOSAL_TRACKS`), la dedupe è per contenuto nello stesso turno. Alla conferma
  l'handler **prima** chiama `ytm` (in `plan`, fuori transazione) e **poi** scrive in locale:
  se `ytm` fallisce (429, sessione morta) la card resta in attesa e non si scrive niente;
  all'annulla non si chiama nulla. I distruttivi non chiedono due volte: sono già confermati
  dalla card, e la ricevuta dice cosa è stato tolto/cancellato (titoli). La creazione di una
  playlist remota è **vuota** e poi popolata (`playlist create` → `playlist add`), come
  vuole YouTube Music.
- **`video`** — `toolbox: { workspace: true, sandbox: false, skills: "readonly" }`: legge e
  scrive file, nessun comando. `media_list_channels`, `media_add_channel` (URL, handle
  `@nome` o `UC…` → `channelId` e nome li risolve `yt-dlp`), `media_remove_channel`,
  `media_channel_videos` (catalogo leggero id + titolo → `media_items` con `kind: video`),
  `media_transcribe` (SOLI sottotitoli `it`/`en`, pulizia in markdown, il documento va in
  `out/transcripts/<videoId>.md` nel workspace dell'istanza e **non** nel contesto del turno),
  `media_propose_music`. Tutto è pubblico: nessuna sessione, nessun cookie. Il riassunto lo fa
  in chat leggendo il file; se vuole lo salva come **artefatto** (`write` in `out/` +
  `save_artifact` del Core: un `.md` con frontmatter, come Briefing e Studio).
- **Il passaggio** — quando la trascrizione nomina un artista o un brano, il `video` scrive
  una proposta `media.music_proposal` con `origin: "video"` (video, artisti, brani, nota):
  non tocca raccolte né like. Alla conferma è una ricevuta (`origin`, `videoId`, `artists`,
  `trackCount`) e il `musica` la riprende: cerca l'artista e propone **lui** la raccolta o i
  like. Nessun tool di handoff: il passaggio è una proposta scritta nel motore.

### Il wrapper di `ytm` e di `yt-dlp`

- **`ytm`** (`plugins/media/server/ytm.ts`): il CLI è **vendorizzato e pinnato** in
  `plugins/media/server/ytm/` (`ytm.py` + `ytmlib/`, hash in `PIN.json`; unico override
  `YTM_DATA_DIR` in `ytmlib/config.py`). Lo esegue `uv run` (dipendenze PEP 723 dichiarate in
  testa; `YTM_UV_BIN` per il percorso). I **codici di uscita sono il contratto**: `0` ok
  (JSON), `1` sessione morta (`YtmSessionDeadError`), `2` errore d'uso (`YtmUsageError`),
  `3` rate limit/gating (`YtmRateLimitError`), più timeout (`YtmTimeoutError`) e "errore" per
  il resto. Il comando `auth` **non è raggiungibile** dal wrapper.
- **La sessione è il segreto d'istanza `session`** (ticket 208; dichiarato in
  `defineBackendApp({ secrets: [{ key: "session", label: "Sessione YouTube Music" }] })`). A
  ogni chiamata il wrapper materializza `<DATA>/private/media/<instanceId>/browser.json`
  (0600, **fuori dal workspace**) e passa `YTM_DATA_DIR` al processo; il file e il segreto
  non compaiono **mai** in log, errori o risposte (`redactYtmText`). Se il segreto manca o è
  corrotto la sessione è morta e **nessun** processo parte. La carica il **titolare** dal
  proprio PC con l'helper `bun run ytm-login -- --instance <nome|id>` (login Google in un
  browser vero → cookie dei soli domini `youtube.com`/`music.youtube.com`, `SAPISIDHASH`
  calcolato, `PUT /api/v1/instances/:id/secrets/session`; ripiego `--manual --file`).
- **Una chiamata alla volta**: una coda **di modulo** (`enqueueYtm`) serializza **tutte** le
  chiamate a `ytm` del processo, anche fra istanze — InnerTube in parallelo risponde 429.
  Nessun retry automatico: sessione morta e rate limit sono esiti **tipizzati** che il tool
  traduce in `session_dead` / `rate_limited` con l'invito a fermarsi.
- **`yt-dlp`** (`plugins/media/server/ytdlp.ts`): solo dati pubblici — risoluzione del canale,
  catalogo leggero (`--flat-playlist --print`), sottotitoli (`--write-subs`/`--write-auto-subs`,
  mai audio/video, niente `ffmpeg`), con sonda preventiva e scelta della lingua. Serializzato
  anche lui, con un **delay minimo fra i video** (anti-ban, `minIntervalMs`); 429/gating →
  `YtDlpRateLimitError` → il tool risponde `rate_limited` e si ferma; niente sottotitoli →
  `no_subtitles`.
- **Sviluppo e test non li richiedono**: la suite usa un finto `ytm`
  (`__tests__/fixtures/fake-ytm.mjs`, che parla la stessa lingua del vero: codici 0/1/2/3,
  forme JSON di `ytmusicapi`, lucchetto per scoprire chiamate concorrenti) e un finto
  `yt-dlp` (`__tests__/fixtures/fake-ytdlp.ts`). In produzione servono `python` ≥ 3.11, `uv`
  e `yt-dlp` sulla macchina del server (README, sezioni «yt-dlp» e «YouTube Music (`ytm`) e
  sessione»).

### I pannelli: Musica e Video

- **`musica` attivo** → `MusicaPanel` (`plugins/media/web/MusicaPanel.tsx`): scheda
  **Raccolte** (nome, numero di brani, chip «YouTube Music» + `remotePlaylistId`, i brani con
  titolo/artista/durata dal catalogo), scheda **In coda** (le proposte in attesa dell'istanza
  — `GET /api/media/proposals`, la stessa fonte della card HITL — cliccabili per aprire la
  chat della proposta), scheda **Sessione** (riuso di `SessionPanel`: stato vivo/morto, data,
  comando `ytm-login` da copiare; avviso `role=alert` per il titolare se la sessione è morta o
  assente).
- **`video` attivo** → `VideoPanel` (`plugins/media/web/VideoPanel.tsx`): canali seguiti
  (attiva/spegni, rimozione a due tocchi, aggiunta con URL o handle via `POST
  /api/media/channels` che risolve con `yt-dlp`) e video del catalogo (titolo, canale, data,
  «trascritto» sì/no).
- Le card HITL (`media.collection`, `media.like`) sono dichiarate nel manifest
  (`hitlRenderers`: `plugins/media/web/hitl/mediaHitlRenderers.tsx`) e usano le stesse parole
  della coda (`proposalLabels.ts`): operazione, tono, titoli non id, ricevuta.
- **Istanza condivisa**: i dati (raccolte, canali, catalogo, workspace) sono dell'istanza e
  tutti i membri li vedono; la **sessione** è del titolare — solo lui la carica e ne vede lo
  stato (`GET /api/media/ytm/status` → 403 per un membro), le scritture vanno sul suo account.

### Le prove

- **`bun test plugins/media/server/__tests__/mediaE2E.test.ts`** — lo scenario 1–5, 7 e 8
  offline: due `FakeAgentSession` (una per agente) coi **tool veri** e le rotte vere del Core,
  finti `ytm` e `yt-dlp`. Musica: ricerca → item nel catalogo → proposta con i titoli →
  conferma → raccolta locale + `playlist create`/`playlist add` sul finto `ytm`; proposta
  annullata → niente. Like confermato → `like` sul finto `ytm`. Video: canale da handle →
  `channelId`, catalogo video, trascrizione (sottotitoli finti) → lettura del file →
  riassunto in chat → `.md` registrato come artefatto → `GET /api/media/videos` dice
  «trascritto». Passaggio: la trascrizione nomina un artista → `media.music_proposal` con
  `origin: video` → confermata → il `musica` cerca l'artista e propone la raccolta. Sessione
  morta: `search` con codice 1 → `session_dead`, una sola chiamata, nessun segreto; `GET
  /api/media/ytm/status` dice morta/viva. Serializzazione: due ricerche nello stesso turno,
  lucchetto del finto `ytm` mai in conflitto e log `start`/`end` alternati. Istanza condivisa:
  il secondo membro vede le stesse raccolte e gli stessi canali; il membro riceve 403 sullo
  stato della sessione, chi non è membro 404.
- **`bun test plugins/media/web/__tests__/mediaRailPanels.test.tsx`** — scenario 6: nel guscio
  vero (`MediaApp` → `AppWorkspace` con `mediaManifest`) il rail porta da Musica (raccolte,
  coda delle proposte) a Video (canali, video), con lo slug dell'URL che segue l'agente.
- Gli altri: `ytm.test.ts` (wrapper, codici, coda, segreto), `music.test.ts` (tool e proposte
  del `musica`), `video.test.ts` (tool del `video` e wrapper `yt-dlp`), `media.test.ts`
  (servizio e rotte), `mediaPanels.test.tsx` + `proposalLabels.test.ts` + `manifestPanels.test.tsx`
  (le due viste, le parole delle proposte, il manifest).
- Documentazione utente: `README.md` §«Media: YouTube Music e video» e le sezioni di
  installazione `ytm`/`yt-dlp`/`ytm-login`.

## Il contratto condiviso

`shared/src/plugin.ts` — nessun React, nessun database, leggibile da server e client:

```ts
export interface PluginMeta {
  id: string;              // "books", "fitness", "notes"
  name: string;
  tagline: string;
  basePath: string;        // "/books"
  accent: string;          // accento di default: green | purple | red | yellow | blue
  hasPanel: boolean;       // esiste una vista laterale?
  layout: WorkspaceLayout; // "focus" (pannello) | "split" (colonne fisse) | "tabs"
  frame: AppFrameMode;     // "core" (cornice del core) | "custom" (te la disegni tu)
  agents: PluginAgentMeta[];
  capabilities: PluginCapabilities; // tabelle e rotte di proprietà del plugin
}
```

Due estensioni lo completano nei rispettivi mondi:

- **web** — `FrontendAppManifest extends PluginMeta` con `icon` (componente lucide) e
  `RootComponent` lazy.
- **server** — `BackendAppDefinition` (`server/src/core/registry/types.ts`) con
  `agents` (prompt, modello, tool), `hitlHandlers`, `mountRoutes`.

## Cosa rende il core

`AppWorkspace` (`web/src/core/layout/AppWorkspace.tsx`) rende **tutto**:

| Pezzo | Chi lo decide |
| --- | --- |
| Barra unica (titolo, badge agente, segmented `Chat \| <pannello>`, storico, tema, nuovo) | core |
| Chat (streaming, HITL, cronologia) | core, alimentata dagli `agents` del plugin |
| Pannello laterale: trascinamento, 80%, soglia 85%, `Espandi`/`F`, `Esc` | core |
| Testata del pannello (titolo, contatore, linguette, chiudi) | core, alimentata da `panel` |
| Barra mobile a due voci e pagine esclusive (<768 px) | core |
| Due colonne su tablet (768–1199 px) | core |
| Contenuto del pannello | **plugin** — il pannello dell'agente attivo (195) o quello condiviso |
| Prompt, tool, schema, handler HITL | **plugin** |

Quindi l'app intera può essere ~100 righe:

```tsx
export default function BooksApp() {
  return (
    <AppWorkspace
      manifest={booksManifest}
      hitlRenderers={bookHitlRenderers}
      pendingDraft={draft}
      onActionsCommitted={reload}
      panel={{ label: t("books.tabLibrary"), count: books.length,
               content: <LibraryView onSelectBook={open} /> }}
      overlay={<BookDetailSheet … />}
    />
  );
}
```

Fitness fa la stessa cosa dichiarando `tabs: [Live, Dieta, Storico, Metriche]`: per
questo ha ereditato il pannello, il tutto schermo e le pagine su telefono senza
scriverne una riga.

## Il pannello per agente

Il pannello **segue l'agente attivo** (ticket 195): è una regola del prodotto, non
dell'app che la usa per prima (Media). Il plugin dichiara il pannello **dell'agente** nel
manifest, accanto alla sua icona:

```ts
// plugins/media/web/manifest.ts — il manifest web (FrontendAgentMeta.panel)
agents: [
  {
    id: "musica",
    name: "Musica",
    description: "Cerca su YouTube Music, legge libreria e ascolti, propone raccolte e like.",
    panel: { label: "Musica", component: MusicaPanel },   // tipicamente lazy, come la radice
  },
  {
    id: "video",
    name: "Video",
    panel: { label: "Video", component: VideoPanel },
  },
],
```

- **Agente attivo** (`pickActiveAgentId`): la chat aperta (dato vero), poi l'URL
  (`/app/a/<agente>`), poi l'ultimo usato in `localStorage`, poi il primo del manifest. Se
  l'istanza attiva esiste, gli agenti sono quelli dell'**istanza** (nel suo ordine); senza
  istanze — caricamento o default non ancora nato — il manifest intero.
- **Chi mostra cosa** (`activePanel(agents, activeAgentId, pannelloCondiviso)` in
  `web/src/core/layout/shell.ts`, funzione pura): l'agente dichiara un `panel` → si mostra
  quello; se non lo dichiara **eredita** il pannello condiviso del plugin (il `panel` che il
  `RootComponent` passa ad `AppWorkspace`: è l'eccezione, il caso di Libri e Fitness); se non
  c'è né l'uno né l'altro, l'agente non ha pannello e la pillola resta `Chat | Artefatti`.
- **Etichetta, pillola, URL**: `label` è la voce della pillola, la testata del pannello e lo
  slug dell'URL (`panelSegment(label)`): cambiando agente lo slug cambia con lui
  (`/media/a/musica/musica` → `/media/a/video/video`). Il parser accetta lo slug di qualunque
  pannello dichiarato (`panelSlugs`), perché l'agente attivo si legge proprio da quell'URL.
- **Il contenuto non riceve l'istanza dal guscio**: il pannello è un componente del plugin e
  rilegge l'istanza attiva con la stessa regola del guscio (stesso `?instance=` in URL, stessa
  cache di `useInstancesQuery(appId)`: una richiesta sola). Vedi
  `plugins/media/web/useActiveMediaInstance.ts` e, per Briefing,
  `plugins/briefing/web/useActiveBriefingInstance.ts`.
- **`hasPanel: true`** resta necessario perché la superficie esista; con `layout: "tabs"` il
  pannello non c'è (le linguette del plugin sono un'altra cosa).

Le prove: la regola pura in `web/src/core/layout/__tests__/shell.test.ts`, il comportamento
nel guscio vero (`AppWorkspace` con due agenti e due pannelli, cambio agente dal rail, slug
nell'URL) in `web/src/core/layout/__tests__/agentPanel.test.tsx`, e su un'app vera — Musica →
Video e ritorno — in `plugins/media/web/__tests__/mediaRailPanels.test.tsx` (ticket 201).

## Scrivere un plugin

1. **Capability** `plugins/<id>/capabilities.ts`: `tablePrefix`, `routePrefix`,
   `crossReadDeps` eventuali. Un file solo dati, condiviso da server e web.
2. **Manifest** `plugins/<id>/web/manifest.ts`, avvolto in `definePlugin({...})`, che
   importa le capability (`... , capabilities: noteCapabilities`).
3. **Entrypoint web** `plugins/<id>/web/index.ts`: `export { noteManifest as default }`.
4. **Server** `plugins/<id>/server/index.ts`: due export, entrambi obbligatori —
   `export function createNoteBackendApp(options: { db?: CoreDb })` che chiama
   `defineBackendApp({ id, capabilities, schema, migrationsDir, agents, hitlHandlers,
   mountRoutes })` usando `options.db`, e `export default noteBackendApp` (la
   **dichiarazione**, costruita senza db). Il core chiama la factory con lo **scoped db** del
   plugin; service, tool e handler HITL usano quello, mai il `db` globale (vedi §«Il confine
   delle tabelle»).
5. **Tabelle** (se servono): `plugins/<id>/server/schema.ts`, esportate anche come mappa
   (`export const notesSchema = { notesEntries }`) così `defineBackendApp` verifica i
   prefissi.
6. **Migration** (se ci sono tabelle): `plugins/<id>/server/drizzle/0000_*.sql` e
   `migrationsDir: path.resolve(import.meta.dir, "drizzle")`. Vedi §«Migration per plugin».
7. **Stringhe** nel catalogo `strings.it.ts` (lato web), mai inline.

Poi `bun run plugins:gen` (e i due `bun add --cwd server|web`). Nessun file del core cambia.

Gli import verso il core usano `@/core/...` (web) e `@core/...` (server), mappati dai
tsconfig; quelli verso altri pacchetti del workspace usano il nome npm.

## Migration per plugin

Il core ha la sua cartella (`server/drizzle/`, 0000–0006) e la sua tabella
`__drizzle_migrations`. Ogni plugin ha le sue migration in `plugins/<id>/server/drizzle/`,
tracciate in `__pos_plugin_migrations(plugin_id, filename, applied_at, baseline)`: due
journal separati, nessun SQL di plugin dentro la catena del core.

Il runner (`server/src/core/db/pluginMigrations.ts`) è usato sia da `createCore` sia dalla
CLI `bun run db:migrate`:

1. calcola le migration pendenti del core **e** dei plugin;
2. se c'è lavoro e il DB non è vuoto, fa **un solo** backup pre-migration (`VACUUM INTO`,
   ticket 121/132) che copre entrambi; se il backup fallisce non si applica niente;
3. applica il core (migrator Drizzle), poi i plugin in ordine di registry e di file, ognuno
   nella propria transazione (un file che fallisce non lascia righe a metà).

### Baseline: i DB che esistono già

Le tabelle dei plugin storici (books, fitness) sono nate nelle migration del core. Su un DB
esistente rieseguire quell'SQL fallirebbe. La regola è **calcolata guardando
`sqlite_master`**, non un flag scritto a mano:

| Stato del DB | Cosa fa |
| --- | --- |
| nessuna riga per il plugin e **tutte** le sue tabelle esistono | registra i file come *baseline* (`baseline = 1`) senza eseguirli |
| **nessuna** delle sue tabelle esiste | applica i file da zero (DB nuovo, o plugin appena aggiunto) |
| alcune sì e alcune no | errore esplicito, nessun SQL applicato: il DB è ambiguo |

Così un DB di produzione con 0000–0006 si aggiorna senza toccare i dati, e un plugin nuovo
parte da zero anche sullo stesso DB. Un plugin con `schema` ma nessuna cartella `drizzle/`
non è migrabile da qui: le sue tabelle le crea il core, e il prefisso dichiarato dice solo
chi le possiede.

## `frame: "custom"` — quando il core non basta

Un plugin può disegnarsi la sua interfaccia e **non usare affatto la chat**: per esempio
un agente che è solo una dashboard, o che parla via comandi con un output suo. In quel
caso `RootComponent` ignora `AppWorkspace` e compone da sé. Resta responsabile di
responsive, temi e accessibilità; perde però ogni miglioria futura del core, quindi è
l'eccezione, non la strada normale.

## Aggiungere una capacità al core (per tutti)

Se un plugin ha bisogno di qualcosa che manca (per esempio un'azione nella barra, una
seconda area nel pannello, un tipo di HITL nuovo), la strada **non** è forkarne una copia
nell'app: si estende il contratto (`AppWorkspacePanel`, `AppWorkspaceTab`, …) e lo si
implementa nel core. Così la feature arriva a tutte le app, presenti e future — che è
esattamente il motivo per cui vale la pena avere il core.

## Cosa può fare un agente: tre interruttori indipendenti

Nel `BackendAgentDefinition`:

```ts
toolbox: {
  workspace: true,          // legge e scrive i suoi file (read, write)
  sandbox: true,            // esegue comandi (bash) nel container
  skills: "readwrite",      // "readwrite" | "readonly" | "off"
}
```

Sono **indipendenti**: con `workspace: true` e `sandbox: false` l'agente ha un workspace
suo, legge e scrive file, ma non ha nessun modo di lanciare comandi. Tutto spento = solo
i tool del plugin, come prima del workspace.

Due interruttori globali, per spegnere in fretta senza toccare i plugin:

| variabile | effetto |
| --- | --- |
| `SANDBOX_URL` + `SANDBOX_TOKEN` assenti | nessun agente ha `bash` (il resto funziona) |
| `SANDBOX_BASH=off` | idem, con l'infrastruttura in piedi: utile per un deployment "solo file" |

### Delegare a uno slave in background: `policy.slaveTools`

Gli **slave in background** sono un servizio del Core (protocollo completo in
`11-slaves.md`): il plugin non li implementa, dichiara solo **quale agente può delegare**.
È un permesso per-agente nella stessa `policy` dei confini di scrittura:

```ts
export const masterAgent = {
  id: "master",
  // …
  toolbox: { workspace: true, sandbox: false, skills: "readonly" },
  policy: { slaveTools: true },   // monta slave_spawn/check/wait/show/answer/release
};
```

- `slaveTools: true` monta i sei tool del master (`CORE_SLAVE_TOOLS`) su quell'agente e li
  aggiunge alla sua allowlist se dichiara `toolNames`; senza il flag i tool non esistono
  proprio nella sessione né nella tool policy (`resolveAgentToolPolicy` → `slaveTools: false`).
- Un agente che non dichiara `slaveTools` non può spawnare slave; uno slave derivato ha
  sempre `slaveTools: false` e i soli tool worker (`slave_done`, `slave_progress`,
  `slave_note`, `slave_ask`): la ricorsione è assente dalla superficie dei tool.
- I limiti (4 slave in parallelo condivisi fra pi e agy, report oltre 50 KB troncato con
  nota, cap del nome e della sintesi) sono del Core e non si configurano dal plugin.
- Per lo slave `agent: "agy"` il CLI Antigravity è un prerequisito del **server** (CLI
  installato e login con l'abbonamento Antigravity, `AGY_BIN` per il percorso): dettagli in
  `11-slaves.md`.
- La diagnostica `GET /api/apps/:appId/agents/:agentId/capabilities` espone
  `slaveTools` e i tool effettivi, così l'audit vede la stessa superficie della sessione.

Nota che spegnere `bash` rende **realmente efficace** `skills: "readonly"`: il blocco è
applicato dal tool `write`, mentre `bash` potrebbe aggirarlo con `rm -rf skills/`.

### Tipi di file allegabili

Il filtro sui tipi vive **nel server** ed è deciso dal `toolbox` dell'agente della chat:

- `toolbox.sandbox: true` (ha la shell) → **qualsiasi formato** è accettato. Ha senso:
  con bash può convertirlo, estrarlo o ispezionarlo (`pandoc`, `ffmpeg`, `unzip`,
  `heif-convert`). Il limite di 20 MB per file resta.
- altrimenti → vale la lista di `shared/src/attachments.ts` (immagini comuni, PDF, testo,
  CSV/TSV, JSON, YAML/XML/HTML, ZIP, Office/OpenDocument, presentazioni, EPUB, RTF,
  calendari). Un `.exe` viene rifiutato con 415.

Il MIME **si normalizza dall'estensione** (`resolveAttachmentMime`): su Windows un CSV di
Excel arriva come `application/vnd.ms-excel`, un `.xlsx` come `application/octet-stream`,
un `.jpg` come `image/jpg`. Se l'estensione è nota vale il suo MIME canonico, sia nella
chat sia nell'upload del workspace (`/api/workspace/upload`); un file senza estensione
resta al MIME dichiarato.

Senza shell il `read` del Core **estrae il testo** dai documenti comuni
(`server/src/core/attachments/documents.ts`): PDF (`unpdf`), `.xlsx/.xlsm`, `.docx`,
`.odt/.ods`, `.pptx`, `.epub`, ZIP (elenco), RTF e testo in UTF-8/UTF-16/Windows-1252;
CSV/TSV dicono anche il delimitatore. I formati legacy `.xls/.doc/.ppt` rispondono con un
messaggio che chiede di salvarli come `.xlsx/.docx/PDF`. Oltre 50 KB o 2000 righe si
continua con `offset`/`limit`. Così anche un agente senza `bash` (come il Pianificatore di
Viaggi) legge i file caricati; se il formato non è leggibile il messaggio non promette
conversioni con bash ma chiede all'utente di convertirlo.

Nel manifest web l'agente dichiara `attachments: "any"` solo per far sì che il **selettore
di file del browser** non filtri: è una comodità, non un permesso. Togliendolo, il server
accetterebbe comunque quei file; aggiungendolo a un agente senza shell, il browser
mostrerebbe file che il server rifiuta.
