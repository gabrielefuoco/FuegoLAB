---
id: 102
title: "Markdown e formule nel chat (KaTeX)"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: []
milestone: D1
created: 2026-12-09
closed: 2026-12-10
---

## Question

Le risposte dell'agente arrivano in markdown (elenchi, grassetti, tabelle, blocchi di codice, formule) e
vengono mostrate come testo piatto. Serve un renderer che usi i token del tema.

## Material

- `web/src/core/chat/ChatWorkspace.tsx` (dove viene mostrato `msg.content`)
- `docs/spec/05-web.md`

## Lavoro

1. Componente `<Markdown source>` in `web/src/core/markdown/` con `react-markdown` + `remark-gfm` +
   `remark-math` + `rehype-katex` + CSS di `katex`, **stilizzato con i token** (niente colori propri).
2. Copre: paragrafi, grassetto/corsivo, liste, titoli (scalati dentro una bolla), link (con
   `rel="noopener noreferrer"` e apertura esterna), codice inline, blocchi di codice con `pre` scrollabile,
   tabelle con overflow orizzontale, citazioni, e formule `$…$` / `$$…$$`.
3. **Sicurezza**: niente HTML raw (no `rehype-raw`), link sanitizzati.
4. Usato per i messaggi **assistant**; il messaggio utente resta testo semplice (è la sua voce, non un
   documento).
5. Streaming: durante il `text_delta` il markdown è incompleto — deve degradare con grazia (niente
   blocchi che saltano). Se serve, renderizzare il markdown completo solo alla fine del turno e mostrare
   testo semplice durante lo streaming; documenta la scelta.

## Done when

- una risposta con elenco + tabella + blocco di codice + formula si legge correttamente, in entrambi i
  temi;
- nessuna scïssura visibile durante lo streaming;
- `typecheck`, `test`, `build` verdi.

## Risks

- KaTeX aggiunge peso al bundle: caricare il CSS in modo che non blocchi il primo render.
- Le formule dentro una bolla larga 86% su mobile vanno in overflow: serve scroll orizzontale.

## Resolution (verificato da me)

`web/src/core/markdown/Markdown.tsx` con `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex`
(niente `rehype-raw`: HTML raw escluso). Usato per i messaggi **assistant** in `ChatWorkspace`, caricato
lazy per non pesare sul primo render.

Visto funzionare nello screenshot del prototipo A: elenco, **tabella** e formula `r(t) = 7,4 + 0,18t`
renderizzata da KaTeX.
