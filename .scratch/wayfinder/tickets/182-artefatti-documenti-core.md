---
id: 182
title: "Artefatti come documenti: tabella nel Core, il tool che registra un path, la notifica"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [181]
milestone: M8
created: 2026-12-16
closed: 2026-12-17
---

## Question

Riscrittura degli artefatti decisa nel grilling del 2026-12-16 (mappa 5): **un artefatto non è più
una spec di widget fissata ma un documento prodotto dall'agente** — markdown (che può contenere
widget ed embed) o una pagina HTML — che vive nel workspace e che l'agente registra passando il path.

- Tabella `artifacts` rinnovata: `id`, `instanceId`, `appId`, `path` (relativo al workspace),
  `kind` (`md | html`), `title`, `createdBy` (l'utente o l'agente), provenienza (`chatId`), `createdAt`,
  `updatedAt`. Il path è unico per istanza: **stesso path = stesso artefatto** — `save_artifact` fa
  **upsert** (titolo e proprietà riletti, `updatedAt` cambia).
- Tool dell'agente: `save_artifact({ path, title?, kind? })` (o `show_artifact`) — registra il file
  nelle viste. **Default: salva diretto**; l'agente può chiedere conferma (HITL) quando lo ritiene
  opportuno, in base a cosa salva — la regola sta nella skill/prompt, non nel codice. Il brief
  giornaliero e le lezioni si salvano senza conferma.
- **Notifica**: un artefatto salvato genera una voce in inbox **solo se la persona non sta
  guardando** (concretizzare: connessione aperta sull'app / finestra in focus; vedi 183) e **solo
  alla prima creazione**: un aggiornamento sullo stesso path è silenzioso.
- Le convenzioni di cartella sono suggerite, non imposte: l'agente mette gli artefatti in una
  cartella per obiettivo (es. `briefings/2026-12-16.md`).
- Migrazione degli artefatti esistenti (spec di widget in tabella): → file markdown con la fence
  `openui-lang` nel workspace, registrati come artefatti. Niente perdita di ciò che è fissato.
- La skill widget (`shared/src/openui/skillFiles.ts`) resta la documentazione a divulgazione
  progressiva dell'agente per ciò che sta dentro il markdown.

## Material

- `server/src/core/db/schema.ts:301` — `artifacts` (userId, appId, chatId, scope, library, title, spec…)
- `server/src/core/artifacts/store.ts`, `routes.ts`, `pinPage.ts`
- `server/src/core/workspace/tools.ts` — `createWriteToolDefinition` (il tool write dell'agente)
- `server/src/core/workspace/paths.ts` — il workspace dell'istanza
- `server/src/core/inbox/` — notifiche
- `web/src/core/artifacts/` — l'API web da rifare (renaming, aggiorna, ecc. — vedi ticket 165)
- `CONTEXT.md` — Artefatto

## Acceptance / Done when

- L'agente scrive `briefings/x.md` col tool write, chiama `save_artifact` con il path, e l'artefatto
  è in tabella (istanza, app, kind md) con il titolo; una seconda chiamata sullo stesso path aggiorna.
- Un artefatto HTML (file `.html`) è registrato con `kind: html`.
- La notifica in inbox arriva solo se la persona non stava guardando (test con e senza connessione).
- `bun run typecheck && bun test` verdi; test del confine (l'artefatto è dell'istanza).

## Risks

- Toccare `artifacts` rompe `web/src/core/artifacts/*` e i test: rifare le API web insieme (183).
- I file degli artefatti devono stare nel workspace dell'istanza e non uscirne (path traversal).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `5f05a36`): tabella `artifacts` rinnovata (`instanceId`, `path` unico per istanza, `kind` `md|html`, `title`, `createdBy` utente/agente, `chatId`, `createdAt`/`updatedAt`) con migration `0020_artifacts_documents.sql`; migrazione dei vecchi artefatti (spec di widget) in file markdown con fence `openui-lang` nel workspace dell'istanza (`core/db/artifactsLegacy.ts`, idempotente); tool del Core **`save_artifact({ path, title?, kind? })`** con upsert su (istanza, path), kind dedotto dal file, titolo dal documento, path traversal vietato; notifica `notify(..., type: "artifact")` **solo alla prima creazione** a tutti i membri con `link { kind: "artifact", appId, artifactId }` (presenza e preferenze applicate da `notify()`); rimossi `pin_page`/`propose_page` del vecchio modello e aggiornata la skill widget; web adeguato (api/query per istanza, `FilePage` con markdown via `AssistantBody` e HTML in iframe sandbox, rinomina/elimina/modifica in chat, command palette). Test: rotte, `saveArtifactTool`, `artifactsLegacy`. Su master `bun run typecheck && bun test && bun run build:web` verdi (1433 pass, 8 skip).
