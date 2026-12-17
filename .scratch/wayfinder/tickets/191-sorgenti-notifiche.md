---
id: 191
title: "Le quattro sorgenti: menzione, artefatto salvato, proposta HITL dell'agente, aggiunto/rimosso da un'istanza"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [189, 190, 172, 173, 174, 182]
milestone: M10
created: 2026-12-16
closed: 2026-12-17
---

## Question

Accendere le quattro sorgenti decise nel grilling del 2026-12-16 (mappa 8) — tutte chiamano
`notify()` (189), che applica presenza (190) e preferenze per tipo (189).

| Evento | Destinatari | Titolo (esempio) | Collegamento |
|---|---|---|---|
| **Menzione** in una chat | il menzionato (`@nome`) | «Marco ti ha menzionato in Cracovia» | la chat |
| **Artefatto salvato** dall'agente (`save_artifact`) | i membri dell'istanza | «Nuovo artefatto: Il briefing di oggi» | l'artefatto |
| **Proposta HITL** dell'agente | i membri dell'istanza | «Il Curatore propone: …» | la chat con la proposta |
| **Aggiunto / rimosso** da un'istanza | la persona aggiunta/rimossa | «Ti ha aggiunto a Cracovia con Marco» | l'istanza (o il launcher per la rimozione) |

- Menzione: dal percorso del messaggio (173) — è già lì che si sa chi è taggato.
- Artefatto: da `save_artifact` (182) — non notifica chi sta guardando (presenza).
- HITL: da `proposeAction` (174) — la proposta è già una card in chat; la notifica serve a chi *non*
  è in quella chat.
- Membro: dalle rotte dei membri (172) — **anche la rimozione** notifica la persona rimossa.
- Test per ciascuna sorgente: destinatari giusti, nessuna riga a chi ha la presenza sul bersaglio,
  nessuna riga a un tipo spento nelle preferenze.

## Material

- `tickets/189`, `tickets/190` (mappa 8)
- `tickets/173`, `tickets/174`, `tickets/172`, `tickets/182`
- `server/src/core/hitl/propose.ts` — dove nasce una proposta
- `server/src/core/chat/routes.ts` — il messaggio con la menzione
- `server/src/core/artifacts/store.ts` — il salvataggio dell'artefatto

## Acceptance / Done when

- Per ognuno dei quattro eventi la riga nasce con destinatari, titolo, link, autore giusti; le
  soppressioni (presenza, preferenze) valgono.
- Nessuna sorgente notifica chi ha causato il fatto (chi scrive la menzione, chi salva l'artefatto).
- `bun run typecheck && bun test` verdi.

## Risks

- La menzione la genera chi ha scritto il messaggio: se il messaggio si ripete (retry dello steer),
  la notifica non deve duplicarsi (idempotenza — vedi `clientMessageId`).
- La proposta HITL arriva a *tutti* i membri, compreso chi ha appena chiesto la modifica: la
  presenza lo copre solo se è in quella chat; accettabile.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `e67bc57`): menzione (173) e artefatto (182) erano già accesi — corretto il retry in coda che duplicava la menzione; aggiunte le due sorgenti mancanti: **HITL** (`notifyHitlProposed` in `hitl/propose.ts`, chiamata da `chat/routes` su `onHitlProposed`: destinatari i membri dell'istanza, titolo «<agente> propone: …», link la chat della proposta) e **membri** (`instances/routes.ts`: aggiunta → link istanza, rimozione → link app/launcher, destinatario la persona aggiunta/rimossa, `actorId` = titolare che agisce). 14 test nuovi (`sources191.test.ts` + rotte chat): destinatari, presenza, preferenze, attore escluso.
