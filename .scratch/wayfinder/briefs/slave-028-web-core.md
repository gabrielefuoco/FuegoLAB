Sei un ingegnere frontend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
Il Core frontend che ogni app eredita: tema, primitive, Launcher, login, chat con streaming SSE,
carosello HITL. Chiude il ticket `028` in `.scratch/wayfinder/tickets/028-web-core.md`.

PERIMETRO
Tuo: `web/src/core/**`, `web/src/main.tsx`, `web/src/App.tsx`, `web/src/apps/registry.ts` (che resta
**vuoto** o con array vuoto), `web/package.json` (aggiungi solo le dipendenze che ti servono),
`web/vite.config.ts` (estendi: **non** aggiungere il plugin PWA, è del ticket 031).
Non tuo: `web/src/apps/books/**` (ticket 029), `server/**` (finito e testato), `shared/src/**` (leggi e
usa, non modificare).

IL BACKEND È GIÀ IN FUNZIONE, non inventare il contratto — leggilo
1. `shared/src/sse.ts`, `shared/src/hitl.ts`, `shared/src/apps.ts`, `shared/src/books.ts`: **sono la
   verità** per i tipi. Usali direttamente (`@personal-os/shared/...`), non ridefinirli.
2. `docs/research/chat-sse-report.md` — il contratto SSE definitivo e le rotte come sono state
   implementate davvero.
3. `docs/research/hitl-report.md` e `docs/research/auth-report.md`.
4. `docs/spec/05-web.md` — design system, contratti dei componenti, PWA, viewport.
5. `docs/source/transcript.txt:2155-3414` (tokens, Launcher, `useChatStream`, `HitlCarousel`,
   `ChatWorkspace`) e `:4534-5307` (AuthContext, ThemeProvider, LoginPage, App.tsx). Sono il punto di
   partenza, **non** copiare i difetti elencati in `docs/spec/90-gaps.md` (G-11: `useChatStream` con
   `isStreaming` nelle deps e `toolsSnapshot` per chiusura stale).

LAVORO
1. **Design system**: `core/theme/tokens.css` con i tre livelli di nero, hairline, i 5 accenti via
   `[data-accent]`, e `@theme inline` di Tailwind v4. Aggiungi `tailwindcss` + `@tailwindcss/vite` se
   mancano. `ThemeProvider`: legge `localStorage` **prima** del primo render (zero flash), poi si
   sincronizza con `user.accentColor`.
2. **Primitive** in `core/ui/`: `Button` (primary/secondary/ghost/danger), `SegmentedControl`,
   `ResponsiveSheet` (bottom sheet su mobile, drawer laterale su desktop), `ListRow`, `Chip`, `Toast`,
   `IconButton`, `BottomTab`, `Stepper` (dal transcript: `initialUpValue`, `initialDownValue`,
   `allowClear`, tap sul centro per azzerare), e l'helper `cn()`. Regola visiva: **niente card dentro
   card**; le uniche superfici con bordo chiuso sono card HITL, sheet e modali.
3. **Auth**: `AuthContext` con `createAuthClient({ baseURL, plugins: [inferAdditionalFields<typeof auth>()] })`
   — il plugin serve per tipizzare `accentColor` (vedi `docs/research/better-auth.md`); `LoginPage`
   (accedi/registrati, campo codice invito); `AuthGuard`.
4. **Router** in `App.tsx`: `QueryClientProvider` → `AuthProvider` → `ThemeProvider` → rotte `/login`,
   `/` (Launcher protetto) e una rotta per ogni manifest in `apps/registry.ts` (oggi vuoto: la rotta non
   deve rompersi con array vuoto).
5. **Launcher**: griglia flat delle app registrate, header con nome utente, selettore accento inline,
   logout, icona «Launcher» riusabile per le app.
6. **Chat**: `useChatStream` (fetch + ReadableStream, parsing dei frame SSE **anche spezzati tra due
   chunk**; `useRef` per lo snapshot dei tool; gestione `steer_queued`, `error`, 401; abort),
   `ChatWorkspace` (header con cronologia/titolo/contatore contesto/nuova chat, params `appId`, `agents`,
   `hitlRenderers`, `pendingDraft`, `onActionsCommitted`, `showLauncherButton`; picker agente se
   `agents.length > 1`; pillole di stato dei tool; textarea che cresce), `HistoryDrawer` con **attive e
   archiviate, rinomina, elimina** (il backend ha già `PATCH` e `DELETE`).
7. **HITL**: `HitlCarousel` (strip `snap-x snap-mandatory`, card larghe 86%, contatore 1/N, Scarta /
   Conferma / «Conferma tutti (N)», collasso a `ReceiptRow` dopo la risoluzione) e il contratto
   `HitlRendererEntry` (`getHeader`, `CardBody`, `ReceiptRow`). Il carosello non conosce nessuna app.
8. **Viewport**: root `h-[100dvh] overflow-hidden`, `padding-bottom: env(safe-area-inset-bottom)` sulla
   bottom bar, input che resta sopra la tastiera.

CONTRATTO CHAT (dal backend, verificalo in `chat-sse-report.md` e non a memoria)
`GET /api/apps/:appId/chats` · `POST /api/apps/:appId/chats {agentId}` ·
`GET /api/chats/:chatId/messages?before&limit` → `{ messages, actions, activeTurnId }` ·
`POST /api/chats/:chatId/messages` → **SSE** · `POST /api/chats/:chatId/abort` ·
`PATCH|DELETE /api/chats/:chatId` · `POST /api/actions/:id/confirm {payload}` ·
`POST /api/actions/:id/reject` · `POST /api/actions/batch-confirm {items:[{id,payload}]}`.
Secondo messaggio durante un run: il server risponde con **`steer_queued`** sullo stesso turno — non è un
errore, mostralo come «aggiunto al turno in corso».

VERIFICA
- `bun run typecheck` → exit 0; `bun --cwd web run build` → exit 0.
- **Test unitari** per la parte pura, senza DOM: il parser SSE (frame spezzato tra due chunk, più frame
  in un chunk, evento sconosciuto, `steer_queued`, `error`), il reducer dei tool, il calcolo del
  contatore contesto con `tokens` **nullable**. `bun test` deve includerli.
- `bun run dev:web` con il backend acceso (in locale o contro `https://mate.hyena-alphard.ts.net:8444`):
  documenta nel report cosa hai visto — login, Launcher, e una chat che streama con il finto? Se non hai
  un'app registrata, spiega come hai verificato il `ChatWorkspace` (es. un harness temporaneo non
  committato).
- Nessun `as any` per far tacere TypeScript sui tipi di `shared/`.

OUTPUT
`docs/research/web-core-report.md` (max ~70 righe): albero di `web/src/core`, primitive esportate,
contratto di `ChatWorkspace`/`HitlCarousel` come implementati, esito dei test, cosa hai visto nel browser,
e l'elenco esatto di cosa deve fornire l'app Libri al Core (ticket 029).
Ultima riga: `REPORT: web-core — <una riga con l'esito>`, poi stampa solo quella.
