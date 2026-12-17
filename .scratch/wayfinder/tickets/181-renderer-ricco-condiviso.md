---
id: 181
title: "Renderer ricco condiviso: mermaid, HTML sanificato, embed YouTube, anteprime dei link"
label: wayfinder:task
status: open
assignee: slave-181
blocked_by: []
milestone: M8
created: 2026-12-16
closed: null
---

## Question

Un solo motore di resa (deciso nel grilling del 2026-12-16, mappa 5): il corpo della risposta della
chat — `AssistantBody` (prosa markdown + fence `openui-lang`) e `Markdown` (GFM + KaTeX) — è già il
renderer più ricco del prodotto. Si estende una volta, e ne beneficiano chat, artefatti e viste dei
plugin.

Da aggiungere:

- **mermaid**: fence ` ```mermaid ` → diagramma, caricato **lazy** solo se il documento ne contiene uno
  (library self-hosted, come fa code-teacher in `data/vendor/mermaid.min.js`).
- **HTML**: blocchi HTML **sanificati** (niente script/on*); con le istanze condivise il contenuto di
  un altro utente è input non fidato — la sanificazione è un requisito, non un dettaglio.
- **YouTube**: un link YouTube da solo su una riga (o una fence dedicata) → player **embed** lazy
  (clicca per caricare, niente iframe a pagina aperta).
- **Anteprime dei link**: per un link nudo, titolo/descrizione/immagine OpenGraph — fetcher **lato
  server** con cache (niente CORS, niente IP del client esposto al sito). Timeout e fallimento
  silenzioso: se non c'è la preview, resta il link.
- I widget OpenUI ci sono già: in un documento/artefatto devono funzionare come in chat (stesse
  `Query`/`Mutation`, stesso `toolProvider`).

## Material

- `web/src/core/markdown/Markdown.tsx` — `remark-gfm`, `remark-math`, `rehype-katex`, `MARKDOWN_COMPONENTS`
- `web/src/core/widgets/AssistantBody.tsx` — `splitFences`, prosa + widget
- `web/src/core/widgets/WidgetRenderer.tsx`, `toolProvider.ts`
- `C:/Users/gabri/APP/code-teacher/data/vendor/mermaid.min.js` — mermaid già self-hosted lì
- `docs/spec/08-plugins.md` — `tools/provider` / skill widget in `shared/src/openui/skillFiles.ts`

## Acceptance / Done when

- In chat si vedono: un diagramma mermaid, un blocco HTML sanificato (script rimosso), un embed
  YouTube, un'anteprima di link (con cache lato server) — e i widget di prima funzionano ancora.
- mermaid e l'embed non finiscono nel bundle iniziale (caricamento lazy: verificare il build).
- Test del renderer (sanificazione, fence mermaid, link preview) e `bun run typecheck && bun test`.

## Risks

- Un sanitizer sbagliato è un XSS; con le istanze condivise vale doppio.
- L'anteprima dei link esce dal server: serve un limite (timeout, host bloccati) o diventa un SSRF.
