# 08 · Plugin: il contratto per aggiungere un agente

Un'app di Personal OS (Libri, Fitness, …) è un **plugin**: un pacchetto che dichiara
agenti e, se vuole, una vista laterale. Il core fornisce la cornice — barra unica, chat,
pannello trascinabile, barra mobile, tablet, telefono — una volta sola, per tutte le app.

Il punto: **aggiungere un agente non deve richiedere di riscrivere l'interfaccia**, e
ogni miglioria fatta nel core (per esempio il pannello a tutto schermo) arriva a tutte le
app senza toccarle.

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

- **web** — `FrontendAppManifest extends PluginMeta` con `icon` (componente lucide),
  `accent` tipizzato e `RootComponent` lazy.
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

## Aggiungere un plugin

1. **Dichiarazione** `plugins/<id>/manifest.ts`:

```ts
export const noteManifest: FrontendAppManifest = {
  id: "note", name: t("note.appName"), tagline: t("note.appTagline"),
  basePath: "/note", icon: NotebookPen, accent: "blue",
  hasPanel: true, layout: "focus", frame: "core",
  agents: [{ id: "scribe", name: t("note.scribeName"), description: t("note.scribeDesc") }],
  RootComponent: lazy(() => import("./NoteApp")),
};
```

2. **Server** `plugins/<id>/server.ts`: un `BackendAppDefinition` con
   `agents.<id>.systemPrompt`, `createTools(ctx)`, `hitlHandlers`, `mountRoutes`.
   I tool usano `ctx.userId` / `ctx.chatId` e passano da `emitHitlProposed` per le
   azioni che scrivono: la conferma resta dell'utente.
3. **Registrazione**: aggiungere il manifest a `web/src/apps/registry.ts` e la
   definizione a `server/src/core/registry/index.ts`.
4. **Stringhe**: tutte le etichette vanno nel catalogo (`strings.it.ts`), mai inline.
5. **Controllo**: `bun run typecheck && bun test` — il contratto è tipizzato, quindi un
   manifest incompleto non compila.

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

## Stato attuale e prossimo passo

Oggi i plugin vivono in `web/src/apps/<id>` e `server/src/apps/<id>` e i due registri
sono scritti a mano. Il passo successivo (ticket dedicato) è estrarli in **pacchetti npm**
— `@personal-os/plugin-books` con entrypoint `./web` e `./server` — elencati come
dipendenze, così un plugin può stare in un repo separato senza toccare il core.

L'indipendenza c'è già a livello di contratto: la migrazione è meccanica (spostare le
cartelle, aggiungere un `package.json` per plugin, sostituire gli import relativi del
server con l'alias del core), non un riscritto.
