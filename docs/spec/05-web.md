# 05 · Frontend web (M1)

Riferimento codice: `transcript.txt:717-1085` (architettura, contratti, manifest, BooksApp, LibraryView),
`transcript.txt:2155-3414` (vite/pwa, tokens, Launcher, useChatStream, HitlCarousel, ChatWorkspace),
`transcript.txt:3415-4533` (Stepper, bookHitlRenderers, BookDetailSheet, LibraryView),
`transcript.txt:4534-5307` (shared/, AuthContext, ThemeProvider, LoginPage, App.tsx).

## Principio

Ogni app è un **modulo dichiarativo** che eredita chat, HITL, navigazione e stile. Aggiungere una
quarta app significa scrivere: manifest, tool Pi, viste custom e corpo delle card HITL. Nient'altro.

## Stack

React 19 · Vite 6 · Tailwind v4 (`@tailwindcss/vite`) · TanStack Query 5 · `vite-plugin-pwa` ·
`react-router-dom` 7 · `lucide-react` · `better-auth/react`.

## Struttura

```
web/src/
  main.tsx  App.tsx
  core/
    theme/     tokens.css · ThemeProvider
    ui/        Button · Stepper · SegmentedControl · ResponsiveSheet · ListRow · Chip · Toast · IconButton · BottomTab
    auth/      AuthContext · AuthGuard · LoginPage
    registry/  FrontendAppManifest
    launcher/  LauncherPage · ProfileSheet
    chat/      ChatWorkspace · HistoryDrawer · useChatStream · InputBar
    hitl/      HitlCarousel · ReceiptRow · types
  apps/
    registry.ts
    books/     manifest · BooksApp · hitl/bookHitlRenderers · components/{LibraryView,BookDetailSheet}
    fitness/   manifest · FitnessApp · hitl/* · components/*
```

## Design system Dark Flat

Tre livelli di nero, bordi hairline da 1px, **nessuna ombra e nessuna card dentro card**. Le uniche
superfici con bordo chiuso sono le card HITL (rappresentano azioni pendenti) e i fogli modali.

```css
--bg-canvas:#09090b  --bg-surface:#111114  --bg-elevated:#18181c
--border-subtle:#1f1f24  --border-strong:#2e2e36
--text-primary:#f4f4f5  --text-secondary:#a1a1aa  --text-muted:#71717a
--danger:#dc2626  --danger-soft:#dc26261f
/* accenti, via [data-accent="…"] */
fuego #f02030 (chiaro: #c81524) · green #22c55e · purple #a855f7 · red #ef4444 · yellow #eab308 · blue #3b82f6
```

`data-accent` su `<html>`, letto da `localStorage` **prima** del primo render (zero flash sulla PWA) e
sincronizzato con `user.accentColor` di Better Auth quando la sessione è pronta. Le chiavi sono
`fuegolab:accent` e `fuegolab:theme-mode`; le vecchie `personal-os:*` restano lette come fallback di
migrazione (e `fuego` è l'accento di default dei nuovi utenti).

## Contratti

```ts
interface FrontendAppManifest {
  id; name; tagline; basePath; icon: ComponentType; defaultAccent: AccentColor;
  agents: AgentMeta[];
  RootComponent: LazyExoticComponent<ComponentType>;
}

interface ChatWorkspaceProps {
  appId; agents: AgentMeta[];
  hitlRenderers: Record<string, HitlRendererEntry<any>>;
  pendingDraft?: { text; agentId?; forceNewChat?; nonce };
  onActionsCommitted?;
  showLauncherButton?;
}

interface HitlRendererEntry<T> {
  getHeader(draft): { label: string; tone: "accent"|"neutral"|"danger" };
  CardBody: ComponentType<HitlCardBodyProps<T>>;   // { action, draft, onDraftChange, disabled }
  ReceiptRow: ComponentType<{ action; onQuickEdit? }>;
}
```

Inversione di controllo: il Core possiede carosello, snap, contatore 1/N, Scarta / Conferma /
Conferma tutti, chiamate REST e collasso a ricevuta. L'app scrive solo il corpo del form e la riga di
ricevuta.

`ChatWorkspace` adattivo: con `agents.length === 1` il `+` crea subito la chat; con più agenti apre il
picker. L'header è `[Launcher?] [Cronologia] Titolo (4.2k ctx) [+]`.

## Streaming

`EventSource` supporta solo GET, quindi si usa `fetch` + `ReadableStream` con parsing manuale dei
frame SSE **anche se spezzati tra due chunk TCP**. Vedi `transcript.txt:2155-3414` per l'implementazione
di `useChatStream`. Errori noti da correggere: dipendenza `isStreaming` nelle deps del `useCallback`,
`toolsSnapshot` catturato per chiusura stale (`90-gaps.md` G-11).

`reduceStreamParts` (`shared/src/sse.ts`) produce le parti del messaggio: `text`, `thinking`, `tool` e
`compaction`. Il divisore di compaction mostra «compattazione…» durante la chiamata e «Contesto
compattato: X → Y token» alla fine; con un errore diventa «Compattazione non riuscita». Il divisore di
un `/compact` manuale vive solo nello stato locale del client (nessun messaggio in DB): **non
sopravvive al reload**, mentre uno scattato dentro un turno resta fra le `parts` dell'assistente.

## PWA

`registerType: "autoUpdate"`, `navigateFallback: "/index.html"` con
`navigateFallbackDenylist: [/^\/api\//]`, e `runtimeCaching` **NetworkOnly** per ogni path `/api/`:
il service worker non deve mai intercettare SSE, auth o mutazioni HITL. Shortcut nel manifest per
`/books` e `/fitness` (long-press sull'icona Android, salta il Launcher).

## Viewport e tastiera

`h-[100dvh] overflow-hidden`, `padding-bottom: env(safe-area-inset-bottom)` sulla bottom bar, textarea
che cresce fino a 4–5 righe: la barra di input resta incollata sopra la tastiera iOS/Android senza
schiacciare la chat. La dettatura del telefono è il modo più veloce per registrare un libro.

## Componenti da scrivere ex novo

Il transcript dà per esistenti, ma non implementa: `Button`, `SegmentedControl`, `ResponsiveSheet`,
`ListRow`, `Chip`, `Toast`, `IconButton`, `BottomTab`, e l'helper `cn()`. Vanno scritti in M1 e sono
prerequisito di ogni vista (`90-gaps.md` G-20).
