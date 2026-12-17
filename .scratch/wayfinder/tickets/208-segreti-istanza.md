---
id: 208
title: "Segreti delle istanze: servizio del Core — dichiarati dai plugin, cifrati, scritti solo dal titolare"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170, 172]
milestone: M14
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling dei trasversali (2026-12-16): i segreti dei plugin sono **cose di un'istanza**
(la sessione di YouTube Music, una futura chiave API) e li custodisce il **Core**. Il primo
consumatore è `media.session` (ticket 197).

- **Dichiarazione**: un plugin dichiara i segreti che usa (chiave + etichetta leggibile, es.
  `session` → «Sessione YouTube Music») nel suo contratto di backend (`defineBackendApp`; il posto
  esatto nel contratto si decide lì, vedi `server/src/core/registry/types.ts`).
- **Custodia**: una tabella `instance_secrets` (instanceId, key, valore **cifrato**, updatedAt,
  updatedBy) — cifratura simmetrica con una chiave del server in `.env` (es. `SECRETS_KEY`, 32
  byte, `openssl rand`). Il valore non si legge mai dai dump/log.
- **Rotte**: `GET /api/instances/:id/secrets` → elenco dichiarati con `set: true|false`,
  etichetta, data (mai il valore); `PUT` per scrivere; `DELETE` per azzerarlo. **Solo il titolare.**
- **Accesso dei plugin**: il contesto del plugin (server) può leggere il segreto dell'istanza
  (`getSecret(instanceId, key)`) — mai il client, mai il prompt, mai i log.
- **Test**: set/list/lettura dal plugin; un membro non-titolare riceve 403; il valore non compare in
  risposte, log né errori; in DB è cifrato (non in chiaro).

## Material

- `server/src/core/registry/defineBackendApp.ts` — il contratto del plugin; `shared/src/plugin.ts`
- `server/src/core/db/schema.ts`, `server/drizzle/` — tabella e migration
- `server/src/core/env.ts` — `SECRETS_KEY`
- `tickets/170`, `tickets/172` (istanze e membri), `tickets/197` (consumatore: sessione Media)
- `CONTEXT.md` — Segreto
- `.scratch/wayfinder/map-9-trasversali.md`

## Acceptance / Done when

- Un plugin dichiara un segreto; il titolare lo scrive dal pannello (o via rotta) e il plugin lo
  legge lato server; nessun client e nessun log lo vedono; il valore in DB è cifrato.
- Il titolare può azzerarlo; un membro non può (403); l'elenco mostra solo `set` e data.
- `bun run typecheck && bun test` verdi.

## Risks

- Perdere o cambiare `SECRETS_KEY` rende illeggibili i segreti (vanno ricaricati a mano): va detto nel
  README e previsto.
- I log del server sono lo stesso posto dei log del plugin: i test devono guardare che un errore non
  porti nello stack il segreto.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `38cb087`): **dichiarazione** `defineBackendApp({ secrets: [{ key, label }] })` validata (slug, etichetta non vuota, niente duplicati) ed esposta in `RegisteredBackendApp.secrets`; la factory del plugin riceve **`getSecret(instanceId, key)`** (confinato alle chiavi dichiarate e alle istanze del plugin); **custodia** tabella `instance_secrets` (`instanceId`, `key`, `value_ciphertext`, `updatedAt`, `updatedBy`) + migration `0021_instance_secrets`, AES-256-GCM con AAD istanza+chiave e `SECRETS_KEY` (32 byte hex/base64) da `.env` — se manca il Core parte e ogni lettura/scrittura dà un errore chiaro, se è malformata errore all'avvio; **rotte** `GET/PUT/DELETE /api/v1/instances/:id/secrets(/:key)` solo titolare (membro 403, non membro 404), mai il valore in risposta. 22 test nuovi (set/list/lettura dal plugin, 403/404, valore assente da risposte/errori/log, DB cifrato, `SECRETS_KEY` assente). Su master `bun run typecheck && bun test` verdi.
