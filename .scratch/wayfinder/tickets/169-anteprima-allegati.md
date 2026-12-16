---
id: 169
title: "Anteprima in dialog per allegati (immagini, PDF, testo) e Esc per fermare il turno"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [161]
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

`AttachmentPill` scarica a scatola chiusa: non si vede un'immagine o un PDF senza scaricarlo. E nella
chat manca `Esc` per fermare il turno quando il composer è a fuoco.

Decisioni prese (grilling 2026-12-16): anteprima per **immagini, PDF e testo**; **il microfono resta**
(serve dopo: non si tocca).

## Acceptance

- click su un allegato di tipo `image/*`, `application/pdf` o `text/*` (e markdown) apre un dialog
  (ricetta `Dialog` dell'id 161, se già presente; altrimenti dialog interno con focus trap) con:
  anteprima (immagine `<img>`; PDF `<iframe>`/`<object>` con fallback link «Apri in una scheda»;
  testo in `<pre>` con `max-h` e `scroll-slim`), titolo = nome file, pulsante «Scarica» e «Chiudi»;
- su 390×844 il dialog è un foglio che sta nello schermo, il contenuto scorre dentro di lui;
- errori di caricamento mostrati nel dialog (nessun vuoto silenzioso);
- niente `title=` nativo, raggi/token nostri;
- `Esc` nel composer: se c'è un turno in corso e il campo è vuoto, ferma il turno (stesso percorso di
  «Stop», con la conferma/abort attuale); se il campo non è vuoto, `Esc` svuota il campo o non fa
  nulla (scegli e scrivilo);
- test: apre il dialog per un'immagine e per un testo, non per un binario; `Esc` chiama l'abort solo
  quando il campo è vuoto;
- `bun run --cwd web typecheck`, `bun test`, `bun run ui:check --only=geometria`,
  `bun run gate:fourth-app` verdi.

## Risks

- Gli URL degli allegati possono richiedere le credenziali: usare il percorso autenticato già usato
  dal download, non un `href` grezzo nuovo.
- Niente anteprime attive di HTML/SVG (rischio XSS): solo immagini, PDF e testo.

## Resolution

Chiuso il 2026-12-16 in `a141efd`; deploy su `mate` (`index-Cle8U86Q.js`).
