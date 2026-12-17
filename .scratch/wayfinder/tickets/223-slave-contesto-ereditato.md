---
id: 223
title: "Slave: il contesto ereditato dal master — istanza, autore, proposte HITL"
label: wayfinder:task
status: open
assignee: null
blocked_by: [216]
milestone: M16
created: 2026-12-17
closed: null
---

## Question

Promosso dalla nebbia della mappa 10 (2026-12-17), con un buco trovato guardando il codice: in
`server/src/core/slaves/service.ts` (`startRun`) il `ToolContext` dello slave copia `userId`,
`appId`, `agentId`, `chatId` del master e mette `turnId = runId`, ma **non** passa `instanceId`,
`chatInstanceId` né `authorId` (i campi di 171 e 174). Conseguenza: un tool di plugin chiamato da
uno slave (es. il Pianificatore che delega e poi usa `search_places` — ma anche gli altri tool di
dominio) filtra su `ctx.instanceId` e può trovarlo `undefined`.

- Lo slave eredita dal master **tutto** il contesto: `instanceId` (chiave del workspace),
  `chatInstanceId`, `authorId` (chi ha chiesto il lavoro: le proposte HITL nascono col
  `proposedBy` giusto), oltre a `userId`/`appId`/`agentId`/`chatId`.
- Decidere e documentare: le proposte HITL nate da uno slave restano **del master/chat** (stessa
  chat, stesso autore), non di un'entità slave.
- Test con modello finto: un tool chiamato dentro lo slave vede i campi del master (istanza,
  chatInstanceId, authorId); una proposta fatta da uno slave nasce nella chat del master col
  `proposedBy` del master.

## Material

- `server/src/core/slaves/service.ts` (`startRun`), `server/src/core/registry/types.ts`
  (`ToolContext`), `server/src/core/providers/pi/adapter.ts`
- `tickets/171` (`instanceId` nel ctx), `tickets/174` (`chatInstanceId`/`authorId`), `tickets/216`

## Acceptance / Done when

- Lo slave vede istanza, chatInstanceId e authorId del master; proposta HITL da slave → chat del
  master con l'autore giusto; test verdi; doc aggiornata.

## Risks

- Se `authorId` dello slave fosse lo slave stesso, il `proposedBy` diventerebbe nullo/ambiguo:
  meglio il master (l'ha chiesto lui).
