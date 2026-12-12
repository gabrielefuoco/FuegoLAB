# Sorgenti `query`: dare dati freschi ai widget

## Obiettivo (una frase)

Un widget deve poter leggere dati **a runtime** invece di avere i numeri scritti dentro lo
spec: il plugin dichiara le sue sorgenti (`capabilities.ui.queries`), il renderer le risolve
con un `toolProvider`, e una vista generale di `books` mostra la libreria vera.

## Contesto che ti serve (non è nel codice)

- Il repo è **FuegoLAB**: Core (Hono+Bun+SQLite) + plugin che dichiarano agenti, rotte,
  tabelle, capability. `docs/` e `DESIGN.md` (radice) spiegano le decisioni.
- I widget sono **OpenUI Lang**: l'agente risponde in prosa e apre un blocco ```openui-lang.
  Il vocabolario è una **skill** in `shared/src/openui/` (generata), seminata nel workspace
  dell'agente in `<workspace>/skills/openui/` da `server/src/core/workspace/openuiSkill.ts`.
- Gli artefatti (widget fissati) hanno tre livelli: turno / `user` (tabella `artifacts`) /
  `global` (spec spedite dal plugin con `views` in `defineBackendApp`). Vedi `DESIGN.md`.
- **Oggi `toolCalls: false` e `bindings: false`** nelle opzioni del prompt
  (`scripts/gen-openui-artifacts.ts`): il modello non conosce `Query()`.

## Cosa fare

1. **Capability**: `PluginUiCapability.queries` esiste già (`shared/src/plugin.ts`, campi
   `name`, `route`, `description`) ma nessuno la usa. Servono almeno:
   - la rotta che risponde (per `books` c'è `GET /api/books`);
   - una query dichiarata in `plugins/books/capabilities.ts`, es. `library` → `/books`.
2. **Renderer**: `web/src/core/widgets/WidgetRenderer.tsx` e `OpenUIRenderer.tsx` devono
   accettare un `toolProvider` opzionale e passthrough al `<Renderer>` di `@openuidev/react-lang`.
   Il `toolProvider` è una mappa `{ [nomeQuery]: async (args) => dati }`; per ogni query
   dichiarata dalla capability deve fare `fetch(<routePrefix><route>)` con `credentials:"include"`.
   Un solo posto che costruisce questa mappa (es. `web/src/core/widgets/toolProvider.ts`),
   usato sia dalla chat sia dal foglio degli artefatti (`web/src/core/artifacts/ArtifactsSheet.tsx`).
3. **Prompt/skill**: accendere `toolCalls: true` (+ `bindings` se serve ai filtri) in
   `scripts/gen-openui-artifacts.ts`, rigenerare con `bun run openui:gen`, e verificare
   l'aumento di dimensione della skill. **Attenzione:** le *descrizioni dei tool* sono
   per-plugin, mentre gli artefatti sono globali: la strada richiesta è **elencare le query
   nel system prompt del plugin** (`plugins/books/server/prompt.ts`), una riga per query,
   e lasciare che la skill spieghi solo la sintassi di `Query()`.
4. **Vista generale con dati**: aggiungi in `plugins/books/server/index.ts` una nuova voce
   `views` (accanto a quella esistente `guida`) il cui spec usi `Query("library", {})` e
   disegni 2–3 KPI + una tabella, **senza numeri scritti a mano**. Non toccare `LibraryView`.
5. **Test** (obbligatori):
   - unit test del costruttore del `toolProvider` (nome → URL, gestione errori);
   - test che uno spec con `Query(...)` **parsa** con lo schema (`shared/src/openui/chat.json-schema.json`);
   - test esistente `server/src/core/artifacts/__tests__/routes.test.ts` deve restare verde
     (le viste generali sono già coperte).

## Comandi di verifica (devono passare tutti)

```bash
bun run typecheck
bun test
bun run gate:fourth-app     # il confine dei plugin non deve rompersi
bun run openui:gen          # gli artefatti devono restare allineati (c'è un test)
```

Se `bun run openui:gen` cambia i file, committali insieme alle modifiche.

## Vincoli (importanti)

- **Non toccare** `server/src/core/chat/**` né la catena `server/drizzle/**`: nessuna nuova
  migration, nessuna nuova rotta core.
- **Non** sostituire `LibraryView` (vista scritta a mano): il pilota è una vista *nuova*.
- La shell non deve importare `@openuidev/*` fuori da `web/src/core/widgets/`
  (`WidgetRenderer.tsx` e `OpenUIRenderer.tsx` sono il confine).
- Niente modifiche a `CLAUDE.md`/`AGENTS.md`; non aggiungere dipendenze se non strettamente
  necessario (se serve, motivalo nel report).

## Cosa restituire nel report

1. File toccati, con una riga di motivo ciascuno.
2. La mappa `query → URL` e come viene costruita (con il test che lo prova).
3. **Delta di dimensione della skill** prima/dopo (`full` e `minimal`), in caratteri.
4. Esito dei quattro comandi di verifica (incolla le ultime righe).
5. Cosa NON hai fatto e perché (se qualcosa del punto 2–4 si è rivelato impraticabile).
6. Come si verifica a mano: quale prompt scrivere in chat per vedere la vista con dati veri.
