# Ticket T09 · Dati per la Home: pin, categorie, chat recenti, `useAutosave`, `status`

**Fase**: 2 · **Stato**: fatto — `28a6526, 2b807dd, c3f9cb0, e82db55, 564c513, d8220e7` · **Chi**: pi
**Dipende da**: niente (indipendente da T02–T08, tocca file diversi) · **Decisioni**: D11, D15

## Obiettivo

Tutto il lato non visivo che le schermate delle fasi 3–4 consumeranno: pin delle app sul server,
categoria nel manifest, endpoint delle chat recenti, hook di autosalvataggio, campo `status`.

## Perimetro file

`shared/src/plugin.ts` (o dove vive `PluginMeta`), `shared/src/pluginValidation.ts`, i 7
`plugins/*/web/manifest.ts` (campo `category`), `server/src/core/` (nuova tabella+rotte per i pin,
rotta `/api/chats/recent`), `web/src/core/registry/types.ts`, `web/src/core/launcher/*` (modulo API
dei pin), `web/src/core/chat/chatListApi.ts` (client per recenti), `web/src/core/ui/useAutosave.ts`
(nuovo) + test, `web/src/core/i18n/strings.it.ts` se serve. **Non toccare** `tokens.css`, `theme/`,
`LauncherPage.tsx`.

## Passi

1. **Categoria app** (D11): aggiungi `category` a `PluginMeta` con union `"quotidiano" |
   "conoscenza" | "vita" | "strumenti"`; validalo in `pluginValidation.ts` (come prima faceva
   `accent`); valorizzalo nei 7 manifest: books/studi → conoscenza, briefing → quotidiano, trips/fitness/media
   → vita, files → strumenti. (Se un'app non lo dichiara, la validazione fallisce: è voluto.)
2. **Pin app** (D11): tabella `app_pins(user_id, app_id, created_at)` con chiave unica
   `(user_id, app_id)`; rotte `GET /api/me/pins` (lista di app id, ordinate per `created_at`),
   `PUT /api/me/pins/:appId` (idempotente), `DELETE /api/me/pins/:appId`; validazione che `appId` sia un
   plugin registrato. Cap non lato server (4 è solo il layout mobile); lato client un hook
   `usePinnedApps()` con mutation ottimistica e invalidazione. Test d'integrazione come gli altri del
   core.
3. **Chat recenti** (D11): `GET /api/chats/recent?limit=10` → `ChatSummary` + `appId` + `instanceId`,
   delle chat non archiviate delle istanze di cui l'utente è membro, ordinate per `updated_at` desc,
   cap a 50; rispetta la stessa serializzazione di `serializeChatSummary`. Client
   `fetchRecentChats()` in `chatListApi.ts`. Test.
4. **`useAutosave`** (D15): hook in `core/ui`:
   ```ts
   useAutosave<T>({ value, onSave, delay = 400, enabled = true }) → { state: "idle"|"saving"|"saved"|"error", retry(): void, reset(): void }
   ```
   debounce sul valore, ignora il primo valore, `saving` immediato alla partenza del salvataggio,
   `error` con `retry`, cleanup su unmount (cancella il timer, non salva dopo lo smontaggio). Test con
   `happy-dom` e timer finti.
5. **`status` per plugin** (D11): nel manifest web `FrontendAppManifest` aggiungi
   `status?: () => string | null` (hook React, non componente) e un helper `useAppStatus(app)` in
   `core/registry` che restituisce la riga o `null`; non implementare ancora gli hook dei plugin
   (ticket T16 per Libri/Viaggi/Briefing/Studio: là ogni plugin scrive il suo contro una query
   leggera — descrivi la convenzione in un commento).
6. Aggiorna i test esistenti che costruiscono manifest finti (mancherà `category`).

## Criterio di accettazione

- `bun run typecheck`, `bun test`, `bun run build:web` verdi.
- `curl` manuale (o test): pin → lista → unpin; `/api/chats/recent` non mostra chat archiviate né di
  istanze non mie.
- `useAutosave` ha test per: debounce, nessun salvataggio allo smontaggio, errore + retry.
- `vendor`/`shared` export aggiornati; nessun import circolare.
