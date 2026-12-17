---
id: 210
title: "Le rotte API e la CLI `fuego` con le istanze: token dell'utente, `--instance`, default l'istanza di default"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170, 172]
milestone: M14
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling dei trasversali (2026-12-16): il token resta **dell'utente** e vale per tutte le
sue istanze (da titolare o membro); i comandi/rotte accettano l'**istanza**, e senza indicazione
usano l'**istanza di default** dell'app. Oggi ogni rotta filtra per `userId` e la CLI (`fuego
auth|books|gym|diet|agent`) non conosce le istanze.

- **Convenzione delle rotte** (decidere una e usarla sempre: es. header `X-Instance` o parametro
  nell'URL, dato che le rotte di 172 già prendono l'istanza): ogni rotta che tocca dati risolve
  l'istanza dal parametro; senza parametro → l'istanza di default dell'app per quel chiamante
  (auto-creata se l'app la dichiara); se le istanze sono più d'una e nessuna è la default → errore
  chiaro (`VALIDATION`).
- **La CLI `fuego`**: opzione globale `--instance <nome|id>` sui comandi che toccano i dati (books,
  gym, diet, agent); risolve per nome o id fra le istanze del chiamante (titolare o membro); forse
  un `fuego instances` per elencarle. Errori chiari (nome sconosciuto, non membro).
- **Porta `AUTOMATION`** (`/api/v1/agents/<app>/<agent>/messages` con il token): accetta l'istanza
  (parametro o corpo); senza → default dell'app.
- **Routine**: le rotte delle routine (appId, agentId) seguono lo stesso schema (istanza → la
  routine è dell'istanza, nota in 170 e 186).
- Test: con due istanze, la CLI con e senza `--instance`; un membro accede all'istanza condivisa;
  un estraneo no; la porta AUTOMATION sceglie l'istanza giusta.

## Material

- `server/src/core/http/`, `server/src/core/chat/routes.ts` — le rotte e il filtro da cambiare
- `cli/src/commands/` (`books.ts`, `gym.ts`, `diet.ts`, `agent.ts`), `cli/src/parse.ts`, `cli/src/config.ts`
- `server/src/core/automation/` — la porta `AUTOMATION`
- `server/src/core/routines/` — le rotte delle routine
- `tickets/170`, `tickets/172`, `tickets/186`
- `README.md` — la tabella dei comandi della CLI

## Acceptance / Done when

- Con due istanze, `fuego books list` legge la default e `fuego books list --instance <nome|id>`
  l'altra; un membro legge la condivisa; un errore chiaro se il nome non esiste o non si è membri.
- La porta `AUTOMATION` e le rotte delle routine indicano l'istanza (o ricadono sulla default).
- `bun run typecheck && bun test` verdi; README aggiornato.

## Risks

- Nomi d'istanza non unici o che cambiano: la CLI deve accettare anche l'id, e il default non deve
  diventare ambiguo.
- Toccare lo schema delle rotte senza toccare il contratto condiviso (`shared/src/version.ts`,
  `X-Client-Version`) fa sbattere i client vecchi: coordinare con 172.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `344a463`): convenzione unica per l'istanza — `?instance=`/`?instanceId=` nell'URL, `instanceId`/`instance` nel corpo delle POST; senza parametro l'istanza di default dell'app, per le app senza default una sola istanza se ne vede una, `400 VALIDATION` se più d'una (elenca i nomi), `404` se zero. Applicata a rotte plugin, porta AUTOMATION (`/api/v1/agents/:appId/:agentId/messages`, chat e delivery dell'istanza), routine (store/scheduler) e CLI: `fuego --instance <nome|id>` globale sui comandi dati (`books`, `gym`, `diet`, `agent run`) e nuovo `fuego instances [--app <id>] [--json]`; `ensureDefaultInstance` legata all'id deterministico. `docs/spec/04-cli.md` aggiornato. Test: 10 CLI + integrazione server (automation, routines, request). Su master `bun run typecheck && bun test` verdi.
