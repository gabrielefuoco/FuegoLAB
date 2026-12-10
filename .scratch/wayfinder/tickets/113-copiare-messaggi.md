---
id: 113
title: "Copiare il testo di ogni messaggio"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: D2
created: 2026-12-10
closed: 2026-12-10
---

## Question

Ogni messaggio della chat deve poter essere copiato per intero, così com'è stato scritto
o ricevuto (markdown incluso, non il testo renderizzato). Serve sia sui messaggi
dell'assistente (per riusare un consiglio, un codice, una ricetta) sia su quelli
dell'utente.

## Material

- `web/src/core/chat/ChatWorkspace.tsx` — rendering dei messaggi
- `web/src/core/markdown/` — il markdown viene renderizzato, quindi `textContent` non basta
- `web/src/core/i18n/strings.it.ts` — catalogo delle stringhe
- tema A2.2 (`docs/spec/07-design-a22.md`): niente ombre decorative, forme a pillola

## Lavoro

1. Pulsante copia su ogni messaggio, discreto (visibile sempre su desktop, al tocco su
   telefono), con icona `Copy`.
2. Copia il **contenuto originale** del messaggio (il markdown), non il DOM renderizzato.
3. Feedback: l'icona diventa `Check` con etichetta "Copiato" per ~1,5 s, annunciata da
   `aria-live` per chi usa lo screen reader.
4. Fallback per contesti non sicuri in cui `navigator.clipboard` non esiste
   (`document.execCommand("copy")` su textarea temporanea).
5. Stringhe nel catalogo, nessun testo inline; funziona in entrambi i temi e con i 5 accenti.

## Acceptance / Done when

- Un messaggio dell'assistente con markdown, codice e formule si copia **identico**
  all'originale (verificato con clipboard reale, non solo a occhio).
- Il pulsante non ruba il focus al composer e non invia il form.
- `bun run typecheck`, `bun test`, build e deploy verdi; screenshot chiaro e scuro.

## Risks

- `navigator.clipboard` richiede contesto sicuro: in LAN su http il fallback deve scattare.
- Copiare `textContent` produrrebbe testo diverso dall'originale (tabelle e LaTeX):
  è il modo sbagliato, e va evitato esplicitamente.

## Resolution

Pulsante copia su ogni messaggio (utente e assistente), sempre visibile e raggiungibile
da tastiera. Copia il **contenuto originale** (markdown, tabelle, LaTeX), non il DOM:
verificato nei test che il testo restituito è identico alla sorgente.

- `web/src/core/lib/clipboard.ts`: API moderna con fallback `execCommand` per i contesti
  non sicuri (LAN su http); non lancia mai.
- `web/src/core/ui/CopyButton.tsx`: icona `Copy` → `Check` per 1,5 s, esito annunciato
  via `aria-live`.
- Verifica dal browser reale: click su «Copia messaggio» e `navigator.clipboard.readText()`
  restituisce il testo del messaggio.
- 6 test sull'helper (fallback, cleanup della textarea, testo vuoto, fedeltà del markdown).
