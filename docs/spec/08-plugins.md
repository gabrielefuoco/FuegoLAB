# 08 · Plugin: il contratto per aggiungere un agente

Un'app di Personal OS (Libri, Fitness, …) è un **plugin**: un pacchetto npm che dichiara
agenti e, se vuole, una vista laterale. Il core fornisce la cornice — barra unica, chat,
pannello trascinabile, barra mobile, tablet, telefono — una volta sola, per tutte le app.

Il punto: **aggiungere un agente non deve richiedere di riscrivere l'interfaccia**, e
ogni miglioria fatta nel core (per esempio il pannello a tutto schermo) arriva a tutte le
app senza toccarle.

## Installare un plugin

Un plugin è un pacchetto con due entrypoint: `./web` e `./server`.

```bash
bun add @personal-os/plugin-note   # da registry, git URL o path locale
```

Più una riga per lato, che lo dichiara:

```ts
// web/src/apps/registry.ts
import noteManifest from "@personal-os/plugin-note/web";
export const frontendApps = [booksManifest, fitnessManifest, noteManifest];

// server/src/core/registry/index.ts
import noteBackendApp from "@personal-os/plugin-note/server";
export const backendApps = [booksBackendApp, fitnessBackendApp, noteBackendApp];
```

Route, navigazione, launcher, tema, header e chat si costruiscono da quei due elenchi:
**non si tocca il core**. I plugin di questo repo sono `@personal-os/plugin-books` e
`@personal-os/plugin-fitness`, che vivono in `plugins/<id>` come qualunque pacchetto del
workspace.

### Conformità

`definePlugin()` (`shared/src/pluginValidation.ts`) verifica all'avvio che il plugin
rispetti il resto dell'app e, se non lo fa, **non parte**:

- `id` e `basePath` a slug, con `basePath === "/" + id`;
- `accent` fra quelli esistenti (`green`, `purple`, `red`, `yellow`, `blue`);
- `layout` fra `focus`/`split`/`tabs`, `frame` fra `core`/`custom`;
- almeno un agente, con id univoci, nome e descrizione pieni;
- nessun `id` o `basePath` condiviso fra due plugin (`validatePluginSet`).

L'errore elenca **tutti** i problemi insieme, non solo il primo.

## Il contratto condiviso

`shared/src/plugin.ts` — nessun React, nessun database, leggibile da server e client:

```ts
export interface PluginMeta {
  id: string;              // "books", "fitness", "note"
  name: string;
  tagline: string;
  basePath: string;        // "/books"
  accent: string;          // accento di default: green | purple | red | yellow | blue
  hasPanel: boolean;       // esiste una vista laterale?
  layout: WorkspaceLayout; // "focus" (pannello) | "split" (colonne fisse) | "tabs"
  frame: AppFrameMode;     // "core" (cornice del core) | "custom" (te la disegni tu)
  agents: PluginAgentMeta[];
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

1. **Manifest** `plugins/<id>/web/manifest.ts`, avvolto in `definePlugin({...})`.
2. **Entrypoint web** `plugins/<id>/web/index.ts`: `export { noteManifest as default }`.
3. **Server** `plugins/<id>/server/index.ts`: un `BackendAppDefinition` con
   `agents.<id>.systemPrompt`, `createTools(ctx)`, `hitlHandlers`, `mountRoutes(api)`,
   ed `export default` della definizione.
4. **Tabelle** (se servono): `plugins/<id>/server/schema.ts`, e va esteso il glob di
   `server/drizzle.config.ts` a `../plugins/*/server/schema.ts`; poi
   `bun run db:generate && bun run db:migrate`.
5. **Stringhe** nel catalogo `strings.it.ts`, mai inline.

Gli import verso il core usano `@/core/...` (web) e `@core/...` (server), mappati dai
tsconfig; quelli verso altri pacchetti del workspace usano il nome npm.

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
