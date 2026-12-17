---
id: 170
title: "Istanze nel Core: tabella, agenti, membri, istanza di default e workspace per istanza"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M6
created: 2026-12-16
closed: 2026-12-17
---

## Question

Oggi in FuegoLAB l'unità di proprietà è l'utente (`userId` dappertutto), il workspace è
`<DATA>/workspaces/<userId>/<agentId>` e gli agenti sono solo quelli dichiarati dal plugin.
Serve il modello deciso nel grilling del 2026-12-16 (mappa 4): **l'istanza** è il contenitore con
un nome creato dall'utente, che possiede dati, file e membri, e contiene 1..N agenti (definizioni
del plugin). Vedi `CONTEXT.md`.

Cosa deve esserci:

- Tabelle: `instances` (id, appId, name, createdAt), `instance_agents` (instanceId, agentId —
  la definizione del plugin —, name?, sort), `instance_members` (instanceId, userId, role
  `owner | member`). Il titolare è chi ha creato l'istanza.
- `chat_sessions`: aggiungere `instanceId` (la chat è dell'istanza; `userId` resta come autore);
  resta `agentId` = definizione dell'agente.
- Anche il resto che oggi pende da `userId` prende l'istanza: **`routines`** (una routine è
  dell'istanza: serve alla Briefing delle 06:00, ticket 186), `waits` e `inbox` (notifiche per
  istanza). Scoperto nel grilling della Briefing (2026-12-16).
- **Istanza di default**: l'app dichiara il nome della sua istanza di default (`PluginMeta`,
  `shared/src/plugin.ts`) oppure niente. Libri → «La mia libreria», Fitness → «Palestra»;
  Viaggi e Studio non la dichiarano (il rail parte vuoto, ci pensa il «+»). Va aggiornata
  `definePlugin`/`pluginValidation.ts`.
- **Workspace per istanza**: `workspaceDirFor(instanceId)` in `server/src/core/workspace/paths.ts`
  (unico, condiviso da agenti e membri) e relativo path per il sandbox. La sessione Pi resta per
  chat (`buildPiSessionPath` in `server/src/core/pi/paths.ts`).
- Migration del Core: per ogni utente esistente e ogni app con istanza di default, creare
  l'istanza (titolare = utente, tutti gli agenti del manifest dentro), backfillare
  `chat_sessions.instanceId`, spostare i workspace esistenti da `<userId>/<agentId>` a
  `<instanceId>`.
- Helper di appartenenza (`assertMember(instanceId, userId)`, `roleOf`) da usare nelle rotte — le
  rotte / le guardie arrivano in 172.

## Material

- `server/src/core/db/schema.ts` — `chatSessions`, `chatMessages`, `routines`, `pendingActions`
- `server/drizzle/` — catena migration del Core (la nuova è l'ultima)
- `server/src/core/workspace/paths.ts` — `workspaceDirFor`, `workspaceRelativePath`, `ensureWorkspace`
- `server/src/core/pi/paths.ts:105` — `buildPiSessionPath(userId, appId, agentId, chatId)`
- `shared/src/plugin.ts:175` — `PluginMeta`; `shared/src/pluginValidation.ts` — `definePlugin`
- `plugins/books/web/manifest.ts`, `plugins/fitness/web/manifest.ts` — dove dichiarare il default
- `CONTEXT.md` — Istanza, Titolare, Membro, App
- `.scratch/wayfinder/map-4-viaggetto.md`

## Acceptance / Done when

- Migration applicata su un DB con utenti e dati esistenti: ogni utente ha la sua istanza di
  default per Libri e Fitness, `chat_sessions.instanceId` valorizzato, i workspace spostati.
- `PluginMeta` accetta il nome dell'istanza di default (facoltativo) e la validazione lo controlla;
  Libri e Fitness lo dichiarano, Viaggi/Studio no.
- Le funzioni di path accettano l'istanza e i test lo dimostrano; `bun run typecheck && bun test`
  verdi.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `4026df5`): tabelle `instances`, `instance_agents`,
`instance_members`; `instance_id` su `chat_sessions`, `routines`, `agent_waits`; migration
`0015_clammy_mariko_yashida` con backfill idempotente per ogni utente × app con istanza di default
(Libri «La mia libreria», Fitness «Palestra») e spostamento/fusione dei workspace;
`PluginMeta.defaultInstanceName` + validazione (Libri e Fitness lo dichiarano, Viaggi/Studio no);
`workspaceDirFor(instanceId)` e tutti i chiamanti aggiornati; helper `roleOf`/`assertMember` in
`core/instances`. Test: migration su DB esistente, membership, defaults, pluginValidation.
`bun run typecheck && bun test` verdi su master (1039 pass, 8 skip, 0 fail).

## Risks

- La migration sposta file su disco: deve essere idempotente e non perdere workspace esistenti.
- Toccare `PluginMeta` tocca tutti i plugin: il default facoltativo evita di rompere quelli nuovi.
