---
id: 225
title: "Caricamenti del client: niente markdown grezzo alla prima risposta e chunk dei widget preloadati"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M17
created: 2026-12-22
closed: 2026-12-22
---

## Question

Il caricamento della UI non ha uno skeleton unico: la shell si monta subito (paint dei token
dell'aspetto da `index.html`) e ogni superficie usa `Skeleton` (`core/ui/shadcn/skeleton.tsx`) dove
c'è attesa dati (lista messaggi, artefatti, notifiche, chat recenti, file del workspace). I
problemi visti a schermo vengono dai **due confini `React.lazy`**:

- `web/src/core/widgets/AssistantBody.tsx`: `const Markdown = lazy(() => import("@/core/markdown/Markdown"))`
  (chunk ~195 kB JS + ~37 kB CSS, include `katex.min.css`) con fallback
  `<div className="whitespace-pre-wrap">{value}</div>` → alla prima risposta della sessione si vede
  il markdown **grezzo** per ~mezzo secondo, poi il testo renderizzato. Anche il CSS arriva col
  chunk, quindi non basta renderizzare prima. Su mobile la PWA riparte da zero a ogni apertura e
  il flash si rivede ogni volta.
- `web/src/core/widgets/WidgetRenderer.tsx`: `lazy(() => import("./OpenUIRenderer"))`
  (~2,1 MB JS + ~357 kB CSS, escluso dal precache da `globIgnores` in `web/vite.config.ts`). Il
  primo widget di una sessione paga quindi un download dietro `WidgetSkeleton` (senza label nel
  fallback del lazy); in streaming il blocco `openui-lang` non chiuso mostra lo skeleton
  «preparazione» già oggi.

Cosa deve succedere: il primo messaggio della sessione appare **già renderizzato** (o, se il chunk
non è pronto, con uno skeleton della stessa forma — mai testo grezzo), e il primo widget non aspetta
la rete.

## Material

- `web/src/core/markdown/Markdown.tsx` (importa `katex/dist/katex.min.css`, `./markdown.css`,
  rehype raw/sanitize/katex), `web/src/core/widgets/AssistantBody.tsx` (`MarkdownPart`),
  `web/src/core/widgets/WidgetRenderer.tsx` (`WidgetRenderer`, `WidgetSkeleton`),
  `web/src/core/widgets/OpenUIRenderer.tsx`.
- `web/src/main.tsx` (punto di ingresso, dopo il primo paint), `web/src/App.tsx`.
- `web/src/core/ui/shadcn/skeleton.tsx`.
- `web/vite.config.ts` — `workbox.globIgnores` esclude `OpenUIRenderer-*.js|css` e
  `vendor/mermaid.min.js`; `maximumFileSizeToCacheInBytes` è 3 MB.
- `web/dist/index.html` (oggi nessun `modulepreload` per i chunk lazy; solo l'entry).

## Acceptance / Done when

1. **Preload del markdown**: dopo il primo paint (idle) — o all'apertura di una chat — il chunk
   `Markdown` viene importato in anticipo (es. `preloadMarkdown()` esportata da `core/markdown/`,
   chiamata da `main.tsx`/`App` in `requestIdleCallback`, con fallback `setTimeout`; oppure
   `<link rel="modulepreload">` per il chunk nel build). Alla prima risposta il modulo è già in
   memoria e il testo si renderizza subito.
2. **Fallback senza testo grezzo**: il `Suspense` di `MarkdownPart` mostra uno `Skeleton` con le
   stesse misure (righe `h-3.5`/`h-4`, stessa larghezza di colonna) invece di
   `whitespace-pre-wrap`. Decidere e documentare se il grezzo resta solo per i blocchi di codice
   (o per niente): la scelta va scritta in un commento o in `DESIGN.md`.
3. **Widget**: preload di `OpenUIRenderer` quando serve davvero — all'apertura di una chat con un
   agente che dichiara la capability `ui` (o quando `splitFences` vede la prima fence
   `openui-lang` in streaming) — senza precacherlo all'installazione e senza scaricarlo per chat
   di soli testi. Il fallback del `lazy` in `WidgetRenderer` porta la label coerente con
   `WidgetSkeleton` (stato «preparazione»), non resta muto.
4. Test: `preloadMarkdown()` chiama l'import una volta sola ed è sicura in ambiente di test (niente
   `window`/`requestIdleCallback`); il fallback di `MarkdownPart` non contiene il testo grezzo
   (test esistente aggiornato); il preload dei widget parte solo con capability `ui`.
5. Verifica a schermo su 390×844 (telefono) e desktop: prima risposta di una sessione nuova senza
   flash di markdown grezzo; primo widget senza attesa di rete percepibile; nessun salto di layout
   (lo skeleton occupa lo spazio del contenuto).
6. `bun run typecheck`, `bun test`, `bun run build:web` verdi; chunk e `index.html` generati
   contengono il preload atteso.

## Risks

- Preloadare `OpenUIRenderer` a ogni apertura costa ~2,5 MB di traffico su mobile per chi non
  userà widget: legarlo alla capability `ui` dell'agente della chat, non a `App` in generale.
- Se si tocca `globIgnores` per mettere `OpenUIRenderer` nel precache, l'installazione della PWA
  cresce di ~2,5 MB: oggi è escluso di proposito, non rimetterlo senza decisione.
- `import()` nei test (happy-dom) non deve toccare `requestIdleCallback` assente: guardia
  `typeof requestIdleCallback === "function"` con fallback.
- Il CSS del markdown/KaTeX arriva col chunk: preloadare solo il JS lascerebbe il primo frame
  senza stile → preloadare il modulo (che tira anche il CSS) non un `<script>` isolato.

## Resolution

Commit: `f9a5512` — `perf(web): preload markdown e widget, fallback skeleton senza testo grezzo`.

- **Preload markdown**: `web/src/core/markdown/preload.ts` (`preloadMarkdown` idempotente via
  `createPreloader` in `core/lib/preload.ts`, `schedulePreloadMarkdown` con
  `requestIdleCallback` + fallback `setTimeout`, guardia `typeof window`); chiamata da
  `main.tsx` dopo il primo render. Il modulo `Markdown` resta dietro `import()` dinamico
  (chunk `Markdown-*.js` ~195 kB + CSS ~37 kB, nessun `modulepreload` nell'`index.html`).
- **Fallback senza testo grezzo**: in `AssistantBody.tsx` il `Suspense` di `MarkdownPart`
  mostra `MarkdownFallback`, skeleton con righe `h-4`/`h-3.5` nella colonna di lettura,
  `role="status"` con `common.loading`. Vale per tutto il testo, blocchi di codice compresi
  (scelta documentata nel commento del componente). Test: `assistantBodyFallback.test.tsx`.
- **Preload widget solo quando serve**: rimosso l'import nell'idle a ogni apertura di app in
  `AppWorkspace`; `shouldPreloadWidgets(capabilities)` (puro, via `resolveUi`) e
  `preloadWidgets` in `core/widgets/preload.ts`; `AppWorkspace` preloada solo con capability
  `ui` **e** una chat aperta. Fallback del `lazy` in `WidgetRenderer` con
  `WidgetSkeleton label={t("widget.preparing")}` (stato annunciato). Test:
  `core/widgets/__tests__/preload.test.tsx`.
- **Invarianti**: `web/vite.config.ts` non toccato (`globIgnores` esclude ancora
  `OpenUIRenderer-*`, verificato: 0 occorrenze in `sw.js`); nessuna chiave i18n nuova.

Verifiche: `bun run typecheck` verde; `bun test` 2116 pass / 8 skip / 0 fail (258 file);
`bun run build:web` verde (chunk `Markdown-BcpgUE5q.js` 195 kB, `Markdown-DQlpjhdb.css`
37 kB, `OpenUIRenderer-CxcU2sYi.js` 2126 kB, `OpenUIRenderer-DaqCBlHY.css` 357 kB).
Code review a due assi (Standards + Spec) sul diff `master...f9a5512`: un rilievo Standards
(lo skeleton markdown era `aria-hidden` senza stato annunciato, a differenza dello skeleton
messaggi) corretto con `role="status"` + `common.loading`; nessun rilievo Spec.

**Non verificato a schermo** (nessun browser/telefono in questo worker): prima risposta di
una sessione nuova senza flash di grezzo, primo widget senza attesa di rete percepibile,
assenza di salto di layout, su 390×844 e desktop → da controllare in QA manuale / deploy.
