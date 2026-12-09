# Report Ticket 028 — Web Core

## Albero `web/src/core`
```text
web/src/core/
  auth/     AuthContext.tsx · AuthGuard.tsx · LoginPage.tsx
  chat/     ChatWorkspace.tsx · HistoryDrawer.tsx · useChatStream.ts · sseParser.ts · chatState.ts · types.ts · index.ts · __tests__/{chatCore.test.ts,bun-test.d.ts}
  hitl/     HitlCarousel.tsx · types.ts · index.ts
  launcher/ LauncherPage.tsx · LauncherButton.tsx · index.ts
  registry/ types.ts
  theme/    tokens.css · ThemeProvider.tsx
  ui/       Button · IconButton · SegmentedControl · ResponsiveSheet · ListRow · Chip · Toast/ToastProvider/useToast · BottomTab · Stepper · cn · index.ts
```
Estesi `web/vite.config.ts` (`tailwindcss()`), `web/src/main.tsx`, `web/src/App.tsx` e `web/src/apps/registry.ts` (`frontendApps = []`).

## Primitive esportate (`@/core/ui` + `@/core/launcher`)
- `cn`, `Button` (`primary|secondary|ghost|danger`), `IconButton` (`ghost|surface|accent|danger`), `SegmentedControl`, `ResponsiveSheet` (`fixed inset-0 z-50`, bottom sheet mobile / side drawer desktop), `ListRow`, `Chip`, `Toast` / `ToastProvider` / `useToast`, `BottomTab`, `Stepper` (`initialUpValue`, `initialDownValue`, `allowClear`, tap centrale per reset a `null`), `LauncherButton`.

## Contratti `ChatWorkspace` e `HitlCarousel`
- `ChatWorkspaceProps`: `{ appId, agents, hitlRenderers, pendingDraft?: { text, agentId?, forceNewChat?, nonce }, onActionsCommitted?, showLauncherButton? }`. Header `[LauncherButton?] [Cronologia] Titolo (ctx nullable) [+]`, picker agente se `agents.length > 1`, `HistoryDrawer` con Attive/Archiviate + rinomina/archivia/elimina (`PATCH`/`DELETE`), paginazione `?before=`, rendering azioni HITL orfane (`G-41`), `useChatStream` con `useRef` per tool e `isStreaming` (`G-11`), parsing SSE multi-chunk, `steer_queued` («Aggiunto al turno in corso») e rimozione del messaggio ottimistico su errori (`401`/`409 CHAT_BUSY`/`413`).
- `HitlRendererEntry<T>`: `{ getHeader(draft) -> { label, tone }, CardBody({ action, draft, onDraftChange, disabled }), ReceiptRow({ action, onQuickEdit? }) }`. `HitlCarousel` gestisce strip `snap-x snap-mandatory` (86% / 340px), contatore `1 / N`, `Scarta` / `Conferma` / `Conferma tutti (N)`, errori `HitlErrorResponse` e collasso a `ReceiptRow`.

## Esito verifiche
- `bun run typecheck`: exit 0 (`shared`, `server`, `web`, `cli`), zero `as any` sui tipi `shared/`.
- `bun test`: `74 pass, 0 fail` su 8 file (inclusi 8 test puri in `web/src/core/chat/__tests__/chatCore.test.ts`: parser SSE spezzato su `\r\n`, multi-frame, evento sconosciuto, `steer_queued`, `error`, `flushSseBuffer`, `reduceActiveTools`, `formatContextTokens` nullable, `classifyChatHttpError` 401/`CHAT_BUSY`).
- `bun run --cwd web build`: exit 0 (`dist/assets/index-*.css` 22.74 kB, `index-*.js` 341.68 kB).

## Verifica browser (`bun run dev:web` + backend locale con `FakeAgentSession`)
- Verificato in Chromium headless (Playwright 390×844) con un harness temporaneo non committato (`_harness.tsx` + backend effimero in scratch con `createAuth`, `createChatRoutes`, `createHitlRoutes` e `FakeAgentSession`):
  1. Redirect da `/` a `/login`, registrazione con `x-invite-code` e ingresso nel Launcher (`Mario Rossi`).
  2. Cambio accento da `green` a `purple` e reload: `<html data-accent="purple">` persistito senza flash (`localStorage` + `updateUser`).
  3. Invio primo messaggio su chat nuova: creazione chat, pillola tool `Cerco metadati libri...`, secondo messaggio durante lo stream (`steer_queued` → «Aggiunto al turno in corso»), contatore `420 ctx`, card HITL `Solaris`, incremento `Stepper` 8→9, `Conferma` → ricevuta `Confermato (9/10)`.
  4. `HistoryDrawer`: rinomina, archiviazione (tab Archiviate), eliminazione, picker multi-agente (`ResponsiveSheet`) e logout → `/login`, zero errori console.

## Cosa deve fornire l'app Libri al Core (ticket 029)
1. `web/src/apps/books/manifest.ts`: `FrontendAppManifest` (`id: "books"`, `name`, `tagline`, `basePath: "/books"`, `icon`, `defaultAccent: "yellow"`, `agents: [{ id: "librarian", name: "Libraio", description }]`, `RootComponent: lazy(() => import("./BooksApp"))`) + registrazione in `web/src/apps/registry.ts`.
2. `web/src/apps/books/hitl/bookHitlRenderers.tsx`: mappa `Record<string, HitlRendererEntry<any>>` per `"book.upsert"` (`BookUpsertPayload` / `BookUpsertResult`, con `Stepper` 1..10 e sheet selezione edizioni) e `"book.delete"` (`BookDeletePayload`), usando `@personal-os/shared/books` e `@/core/ui`.
3. `web/src/apps/books/BooksApp.tsx` e `components/{LibraryView,BookDetailSheet}.tsx`: shell split-view desktop / `BottomTab` mobile, `<ChatWorkspace appId="books" agents={booksManifest.agents} hitlRenderers={bookHitlRenderers} pendingDraft={...} onActionsCommitted={...} showLauncherButton />`, e query/mutazioni REST `/api/books*` con invalidazione cache su `onActionsCommitted`.

REPORT: web-core — Design system Dark Flat, 10 primitive UI, Auth/Theme/Launcher/Router, ChatWorkspace+SSE+HistoryDrawer e HitlCarousel implementati e verificati (typecheck 0, 74/74 test, build web ok, flusso E2E su Chromium con FakeAgentSession).
