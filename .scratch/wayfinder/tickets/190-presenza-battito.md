---
id: 190
title: "La presenza: battito del client quando la vista è in primo piano, e la soppressione della notifica"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [189]
milestone: M10
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16 (mappa 8): una notifica non si genera per **ciò che la persona
sta guardando in quel momento** («non dirti quello che hai già visto»). Il server lo sa grazie a un
**battito di presenza** del client. Oggi il server sa solo che una connessione SSE è aperta per
un'app.

- **Client** (`web/`): quando la finestra è in primo piano (`document.visibilityState === "visible"`
  e finestra con focus), manda un battito leggero con cosa si sta guardando: app, istanza, chat,
  artefatto. Continua a bassa frequenza mentre è in primo piano; smette quando la tab va in
  background o la finestra perde il focus.
- **Server**: `POST /api/presence` (o equivalente) aggiorna l'ultimo battito per utente; la
  presenza **scade** da sola se il battito smette (TTL breve, es. 30–60s). Sta **in memoria del
  server** (niente tabella: si riparte con la presenza vuota); **vince l'ultimo battito** — se un
  dispositivo batte su una vista in primo piano, sei presente lì.
- **Regola di soppressione** in `notify()`: se il destinatario è presente su ciò di cui parla la
  notifica (stessa chat per menzione/HITL, stesso artefatto per l'artefatto, stessa istanza per i
  membri), la riga non nasce. Nessun battito = notifica.
- Test: battito presente sul bersaglio → niente riga; battito su un'altra cosa o scaduto → riga.

## Material

- `server/src/core/inbox/`, `server/src/core/chat/` — SSE: cosa il server sa già
- `web/src/core/chat/`, `web/src/core/layout/shell.ts` — la vista attiva (app/istanza/chat/artefatto)
- `web/src/core/pwa/` — il client PWA
- `tickets/189` — dove si innesta la soppressione (`notify()`)
- `CONTEXT.md` — Presenza

## Acceptance / Done when

- Con la vista in primo piano su una chat, una menzione in quella chat non crea notifica, e la
  crea appena la tab va in background o si cambia vista (test del server + prova del client).
- La presenza scade da sola (senza battiti, dopo il TTL) e la notifica riprende a nascere.
- Un battito non gonfia il traffico: frequenza e payload minimi (misurare).
- `bun run typecheck && bun test` verdi.

## Risks

- La presenza è "best effort": se il battito si perde, si notifica una cosa già vista (male
  minore); se resta acceso per errore, si perde una notifica (peggio) — il TTL deve essere corto.
- Più dispositivi: l'ultimo battito di chiunque o per dispositivo? Vedi la nebbia della mappa.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `65504cc`): `server/src/core/presence/` — `PresenceStore` in memoria (ultimo battito per utente, TTL 45s letto alla lettura, `beatCoversTarget`: stessa chat per menzione/HITL, stesso artefatto, stessa istanza per i membri), rotta `POST /api/presence` (ack `{ ok, ttlMs }`), `setPresenceCheck(presence.isPresent)` in `core.ts` all'avvio (staccato allo shutdown). Client `web/src/core/presence/`: `PresenceHeartbeat` (batte solo con `visibilityState === "visible"` + focus, subito e ogni 20s; tace e cancella il timer su `visibilitychange`/`blur`), `sendPresenceBeat` best effort, `usePresenceHeartbeat` montato in `AppWorkspace`. 38 test nuovi. Nota: il client non emette ancora `artifactId` (nel guscio manca la vista singolo artefatto); API/store/hook lo supportano già.
