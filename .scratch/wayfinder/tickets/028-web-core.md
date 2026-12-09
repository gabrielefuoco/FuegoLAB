---
id: 028
title: "Web Core: design system, Launcher, chat, carosello HITL (M1)"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [017, 019, 020]
milestone: M1
created: 2026-12-08
closed: 2026-12-09
---

## Question

Esiste il Core frontend che ogni app eredita: tema, primitive, Launcher, `ChatWorkspace` con streaming
SSE e `HitlCarousel` con conferma.

## Material

- `docs/spec/05-web.md`
- `docs/source/transcript.txt:717-1085` (contratti), `:2155-3414` (tokens, Launcher, useChatStream,
  HitlCarousel, ChatWorkspace), `:4534-5307` (AuthContext, ThemeProvider, LoginPage, App.tsx)
- difetti: `docs/spec/90-gaps.md` G-11, G-12, G-20, G-30

## Lavoro

1. `tokens.css` con i cinque accenti + `@theme inline` di Tailwind v4.
2. `ThemeProvider` (localStorage + profilo utente), `AuthContext`, `LoginPage`, `AuthGuard`, router con
   app lazy e rotte `/` e `/<basePath>/*`.
3. Primitive **da scrivere** (G-20): `Button`, `SegmentedControl`, `ResponsiveSheet`, `ListRow`,
   `Chip`, `Toast`, `IconButton`, `BottomTab`, `Stepper` (dal transcript, funziona), `cn()`.
4. `LauncherPage` con griglia delle app registrate + selettore accento + logout.
5. `useChatStream` corretto (G-11): `useRef` per lo snapshot dei tool, `isStreaming` fuori dalle deps,
   gestione di `CHAT_BUSY` e del 401, abort con semantica del ticket 013 (G-12).
6. `ChatWorkspace`: header con cronologia/titolo/contatore contesto/nuova chat, drawer cronologia con
   **archiviate, rinomina, elimina** (G-30), picker agente se `agents.length > 1`, pillole di stato dei
   tool, input espandibile.
7. `HitlCarousel`: strip con `snap-x snap-mandatory`, card larghe 86%, contatore 1/N, Scarta/Conferma,
   «Conferma tutti (N)», collasso a `ReceiptRow` dopo la conferma.

## Done when

- login → Launcher → app → chat: un messaggio streama i delta e mostra le pillole dei tool.
- una card proposta si conferma dal carosello e la ricevuta sostituisce il form.
- la cronologia mostra le chat e il pallino sulle pending non confermate; archiviare/rinominare/eliminare
  funzionano.
- il cambio accento sopravvive al reload e si ritrova sul profilo.

## Risks

- Il carosello dentro un contenitore con `overflow` taglia i fogli modali: usare `fixed` (il transcript
  lo segnala esplicitamente).
- `useChatStream` riscritto senza test diventa il punto in cui si perdono i messaggi.

## Note dalla review (2026-12-08)

Due precisazioni dalla review:

- `vite.config.ts` è conteso tra questo ticket e il 031: la parte **PWA/workbox** appartiene al 031, la
  parte **React + alias `@` + proxy `/api`** è già necessaria in M0 (ticket 015). Scriverlo qui come
  «si estende la config esistente», non «si crea».
- I rischi citano test su `useChatStream` ma l'acceptance non li chiede: aggiungere i test del parser
  SSE (frame spezzato tra due chunk, frame multipli in un chunk, evento sconosciuto, `CHAT_BUSY`, 401).

Sul 409/`CHAT_BUSY`: il messaggio ottimistico aggiunto in locale va **rimosso o marcato fallito** quando
la richiesta non va a buon fine, altrimenti resta un messaggio che non esiste sul server.

## Resolution (verificato da me)

`typecheck` 0 · `bun test` **74 pass / 0 fail / 533 expect** · `bun --cwd web run build` produce
`web/dist` (index.html + assets).

Verificato nel codice: G-11 risolto — `useChatStream` tiene `isStreaming`, `toolsRef` e `callbacksRef` in
`useRef`, quindi la closure non si ricrea a metà stream e lo snapshot dei tool non è stale. Il parser SSE
è una funzione pura separata (`core/chat/sseParser.ts`) con test dedicati (`core/chat/__tests__/`).
`HitlCarousel` non conosce nessuna app: riceve `renderers` come mappa.

Playwright è stato usato per l'E2E ma **non** è finito nelle dipendenze del progetto (verificato in
`web/package.json`): le dipendenze aggiunte sono solo `tailwindcss` + `@tailwindcss/vite`.

Eredità per l'app Libri (ticket 029): un `manifest.ts` (`id`, `basePath: "/books"`, `icon`,
`defaultAccent`, `agents`, `RootComponent` lazy), i `bookHitlRenderers` e le viste. Il Core è pronto e
non va toccato.
