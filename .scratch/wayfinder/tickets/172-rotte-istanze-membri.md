---
id: 172
title: "Rotte delle istanze e dei membri: creare, elencare, rinominare, cancellare, aggiungere e togliere persone"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170]
milestone: M6
created: 2026-12-16
closed: 2026-12-17
---

## Question

Serve l'API delle istanze e dei membri (decisa nel grilling del 2026-12-16) e il cambio di guardia
di tutte le rotte esistenti: da «è mio (`userId`)» a «sono membro dell'istanza».

- `GET /api/v1/instances?app=<id>` → le istanze di cui sono **titolare o membro**, per quell'app.
- `POST /api/v1/instances` `{appId, name, agentIds?}` → crea l'istanza, titolare = chi la crea;
  gli agenti di default sono tutti quelli dell'app, ma si possono già togliere (almeno uno).
- `PATCH /api/v1/instances/:id` → rinomina (titolare). `DELETE` → solo titolare.
- Membri: `GET` lista; `POST /members` `{userId}` → **scelto fra utenti già registrati** sul
  server (serve un elenco utenti: nome, email; server self-hosted di persone fidate); `DELETE
  /members/:userId`. Solo il titolare aggiunge e rimuove. Il titolare non si rimuove da solo:
  prima passa il titolo o cancella l'istanza.
- Agenti dell'istanza: `POST/DELETE /agents` (minimo uno). Aggiungerli/toglierli è del titolare.
- Every existing route: chat, file/workspace, allegati, rotte dei plugin — da `userId` a
  appartenenza all'istanza. Un non-membro non vede nulla e non può indovinare gli id: `404`.

## Material

- `server/src/core/http/` — montaggio delle rotte, middleware auth
- `server/src/core/chat/routes.ts` — il filtro per `userId` da cambiare in appartenenza
- `server/src/core/registry/` — `defineBackendApp`, le rotte dei plugin
- `server/src/core/auth/` — utenti (Better Auth): campi `name`, `email`
- `server/src/core/workspace/`, `server/src/core/attachments/`
- `server/src/core/env.ts` — `SIGNUP_MODE` / `INVITE_CODE` (resta l'invito globale di registrazione)

## Acceptance / Done when

- Il titolare crea un'istanza, un secondo utente registrato viene aggiunto e vede l'istanza e i
  suoi dati; tolto, non li vede più.
- Un terzo utente non membro riceve 404 su ogni rotta dell'istanza (test di isolamento).
- Le rotte esistenti di Libri e Fitness funzionano con lo scope dell'istanza.
- `bun run typecheck && bun test` verdi.

## Risks

- Ogni rotta che oggi si fida di «sono loggato ⇒ sono io» va ripassata: è qui che si gioca
  l'isolamento.
- L'elenco utenti del server è visibile a ogni membro registrato: va bene per persone fidate, ma
  va limitato ai campi minimi (nome, email).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `5d5412e`): API sotto `/api/v1`: `GET /instances?app=` (titolare o membro), `POST /instances` (titolare = creatore, `agentIds?` almeno uno), `PATCH /instances/:id` (rinomina e passa il titolo), `DELETE` (solo titolare); membri `GET/POST/DELETE` (scelti fra utenti già registrati, solo il titolare, il titolare non si auto-rimuove); agenti `POST/DELETE` (minimo uno); `GET /api/v1/users` (solo id, name, email). Cambio di guardia delle rotte Core con `instances/access.ts`: chat, messaggi, workspace, allegati, artefatti, inbox → appartenenza all'istanza (le chat storiche senza `instance_id` restano dell'autore); non membro → **404**, azione riservata a un membro → **403**. Test di isolamento su tutte le rotte. Su master `bun run typecheck && bun test` verdi (1146 pass, 8 skip).
