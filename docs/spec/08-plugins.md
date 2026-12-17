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
vuoto e l'istanza nasce dal «+» (è il caso di Viaggi e Studio). Il catalogo storico di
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
| Contenuto del pannello | **plugin** |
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
  csv, json, zip, office). Un `.exe` viene rifiutato con 415.

Nel manifest web l'agente dichiara `attachments: "any"` solo per far sì che il **selettore
di file del browser** non filtri: è una comodità, non un permesso. Togliendolo, il server
accetterebbe comunque quei file; aggiungendolo a un agente senza shell, il browser
mostrerebbe file che il server rifiuta.
