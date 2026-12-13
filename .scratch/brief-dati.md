# Un solo meccanismo per i dati freschi

## Obiettivo (una frase)

Oggi l'app ha **tre** modi diversi di leggere dati (React Query per libri e fitness, un contatore
`revision` per gli artefatti, `skipNext` per i messaggi) ed è **configurata per essere vecchia**
(`staleTime: 30s`, `refetchOnWindowFocus: false`). Serve un meccanismo solo, e una regola sola per
la freschezza: *una superficie si rilegge quando diventa visibile*.

## Contesto

FuegoLAB: Core (Hono+Bun+SQLite) + plugin. Leggi `DESIGN.md`, sezione «Fluido e aggiornato», e
`web/src/App.tsx` per la configurazione attuale di React Query.

Stato verificato oggi:

- `web/src/App.tsx`: `staleTime: 30_000`, `refetchOnWindowFocus: false`;
- `plugins/books/web/**` e `plugins/fitness/web/**`: `useQuery` con chiavi **costanti** (non per
  utente/app);
- `web/src/core/artifacts/ArtifactsSheet.tsx`: `fetch` in un `useEffect` con contatore `revision`;
- `web/src/core/chat/ChatWorkspace.tsx`: `fetch` manuale con `skipNextMessagesFetchRef` e
  `activeChatIdRef`; i messaggi arrivano anche via SSE (`useChatStream.ts`).

## Cosa implementare

1. **`web/src/core/data/`** (nuovo, tuo):
   - `queryClientOptions.ts` con i default nuovi: `staleTime: 0` per i dati volatili,
     `refetchOnWindowFocus: true`, `retry: 1`. **Non** modificare `App.tsx`: esporta l'oggetto e
     spiega nel report come va agganciato (`new QueryClient({ defaultOptions: ... })`).
   - `keys.ts`: chiavi **per utente e app** — es. `booksKeys.library(userId)`,
     `artifactsKeys.byApp(appId)`, `chatKeys.messages(chatId)`. Niente chiavi costanti: due account
     nello stesso browser non devono vedersi i dati.
   - `invalidation.ts`: `invalidateApp(queryClient, { userId, appId })` che invalida **libri,
     artefatti e chat** in un colpo — una conferma HITL tocca tutti e tre.
   - `useSurfaceRefresh.ts`: hook `useSurfaceRefresh(surface: "chat" | "libreria" | "file", attivo:
     boolean)` che, quando la superficie **diventa attiva**, rifà la query della sola superficie
     attiva (non tutte). Deve funzionare da solo, senza dipendere dalla cornice nuova: un altro
     slave la sta riscrivendo.
   - `useDataVersion.ts`: un contatore che cambia quando qualcosa viene invalidato, con
     `useSyncExternalStore`. Serve ai **widget**: usano `Query()` e risolvono al mount, quindi con
     un pannello sempre montato non si rileggono tornando sulla superficie. La `dataVersion` andrà
     usata come `key` del renderer dei widget (il collegamento lo fa l'integrazione, tu fornisci il
     contatore e spiega dove va messo).
2. **Artefatti su React Query**: `web/src/core/artifacts/**` — sostituisci `revision` +
   `useEffect` con `useQuery`; `pin`, `rename`, `delete` diventano `useMutation` con invalidazione.
   L'API `artifacts/api.ts` può restare com'è (funzioni pure): cambia chi le chiama.
3. **Messaggi su React Query**: `web/src/core/chat/**` — la lettura iniziale e la paginazione
   passano da `useQuery`/`useInfiniteQuery`. **Attenzione**: lo stream SSE resta com'è e ha la
   precedenza; `skipNextMessagesFetch` deve sparire senza rompere l'ordine dei messaggi in arrivo
   durante il turno. Se questo pezzo si rivela rischioso, **fermati e chiedi** invece di forzarlo.
4. **Plugin**: chiavi per utente/app in `plugins/books/web/**` e `plugins/fitness/web/**`; dopo una
   conferma HITL (o un'altra mutazione) chiamano l'invalidazione condivisa invece di rifare a mano.
5. **Test** (obbligatori): chiavi che contengono `userId`/`appId`; `invalidateApp` invalida le tre
   famiglie; `useDataVersion` cambia dopo un'invalidazione; nessuna chiave costante residua.

## Vincoli

- **Non toccare** `server/**`, `server/drizzle/**`, `data/**`.
- **Non toccare** `web/src/core/layout/**` (sidebar, top bar, shell) né
  `web/src/core/chat/ChatWorkspace.tsx` nella parte di render: un altro slave sta riscrivendo la
  cornice. Se ti serve una modifica lì, scrivila nel report come «da collegare», non farla.
- Non aggiungere dipendenze.
- Il gate `bun run gate:fourth-app` deve restare verde.

## Comandi di verifica

```bash
bun run typecheck
bun test
bun run gate:fourth-app
bun run build:web
```

## Cosa restituire nel report

1. File toccati, una riga di motivo ciascuno.
2. Le chiavi nuove e perché contengono utente/app.
3. Il pezzo di codice di `useSurfaceRefresh` e di `useDataVersion` (li collego io).
4. Come va agganciata la nuova configurazione in `App.tsx` (riga esatta).
5. Cosa del punto 3 (messaggi) hai fatto e cosa hai lasciato, con il motivo.
6. Esito dei quattro comandi.
7. Cosa NON hai fatto e perché.
