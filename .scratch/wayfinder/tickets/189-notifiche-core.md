---
id: 189
title: "Notifiche nel Core: tabella, helper `notify()`, letto/non letto, preferenze per tipo, potatura"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170]
milestone: M10
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16 (mappa 8): le notifiche hanno **memoria**. Oggi l'inbox
(`GET /api/inbox`, ticket 168) è una vista derivata (HITL in attesa + run di routine, per `userId`)
senza letto/non letto. Serve il modello nuovo.

- Tabella `notifications`: `id`, `instanceId`, `recipientId` (userId), `type`
  (`mention | artifact | hitl | member`), `title`, `link` (app / istanza / chat / artefatto: il
  collegamento che apre il click), `actorId` (chi l'ha causata: un utente o `null` per l'agente),
  `createdAt`, `readAt` (null = non letta).
- Helper `notify()` nel Core (usato dal Core e dai plugin): crea la riga **solo** se il destinatario
  non è presente su ciò di cui si parla (vedi 190) e se il tipo è acceso per quel destinatario (vedi
  sotto).
- Rotte: `GET /api/notifications` (quelle di oggi + conteggio non lette), `POST
  /api/notifications/:id/read`, `POST /api/notifications/read-all`. Lo scope: solo le proprie; una
  notifica di un'istanza di cui non si è più membri non si vede.
- **Preferenze per tipo**: tabella `notification_preferences` (userId, type, enabled) — default
  tutti accesi; API per leggerle/scriverle.
- **Potatura**: all'apertura (la GET) si eliminano tutte le notifiche che non sono di **oggi**
  (lette o no). L'inbox tiene solo il giorno corrente.
- Test: creazione, lettura, potatura, preferenza spenta → niente riga, membro rimosso → non vede.

## Material

- `server/src/core/db/schema.ts`, `server/drizzle/` — catena migration del Core
- `server/src/core/inbox/` — `store.ts`, `routes.ts`: l'inbox di oggi (vista derivata) e i suoi test
- `shared/src/inbox.ts` — i DTO dell'inbox
- `server/src/core/registry/` — come i plugin chiamano il Core (per `notify()`)
- `CONTEXT.md` — Notifica
- `.scratch/wayfinder/map-8-notifiche.md`

## Acceptance / Done when

- `notify()` crea la riga giusta (destinatario, istanza, tipo, titolo, link, autore, data).
- `GET /api/notifications` ritorna solo quelle di oggi, con il conteggio non lette; la GET pota tutto
  ciò che non è di oggi.
- `POST /:id/read` e `POST /read-all` funzionano; una notifica di un altro utente dà 404.
- Preferenza spenta per un tipo → `notify()` non scrive niente (test).
- `bun run typecheck && bun test` verdi.

## Risks

- La potatura dentro una GET è una scrittura su lettura: se la GET viene ritentata in parallelo, due
  delete concorrenti — è idempotente, ma va testato.
- `link` come JSON o come campi espliciti: scegliere e documentare (lo usano 192 e 193).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `41b3047`): tabelle `notifications` (link come campi espliciti `link_kind`/`link_app_id`/`link_chat_id`/`link_artifact_id`) e `notification_preferences` (assenza di riga = tipo acceso) + migration `0017_notifications`; `notify(db, {...}, { now, presenceCheck, newId })` in `core/notifications/notify.ts` — scrive solo se il destinatario non è presente (**presenza iniettabile**, default nessuno presente: la collega 190) e se il tipo è acceso; rotte `GET /api/notifications` (solo oggi + conteggio non lette + potatura idempotente), `POST /api/notifications/:id/read`, `POST /api/notifications/read-all` (404 per id altrui o di un'istanza di cui non si è più membri). 18 test. Su master `bun run typecheck && bun test` verdi (1207 pass, 8 skip).
