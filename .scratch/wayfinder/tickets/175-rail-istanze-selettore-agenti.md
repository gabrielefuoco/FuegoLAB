---
id: 175
title: "Cornice: rail delle istanze, selettore degli agenti, URL e creazione dal «+»"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [170, 172]
milestone: M6
created: 2026-12-16
closed: 2026-12-17
---

## Question

La gerarchia decisa nel grilling (2026-12-16): **launcher → app → rail delle istanze → dentro,
gli agenti dell'istanza (se più di uno) → chat**. Regola di sopravvivenza dell'esistente: se l'app
ha **una sola istanza**, il livello istanza salta e il rail mostra gli agenti come oggi (Libri e
Fitness non cambiano).

- `web/src/core/layout/shell.ts`: grammatica dell'URL con l'istanza (es. `/<app>/i/<instanceId>`,
  accanto all'attuale `/a/<agentId>`); funzioni pure + test. Aggiornare `localStorage`
  (chiave con `userId`): ultima istanza/agente usati.
- **Rail** (`AppSidebar`/`RailStrip`/`AppWorkspace`): elenca le istanze dell'app (da 172) quando
  sono più d'una; in fondo o in cima il «+» che apre la creazione: **nome** + gli **agenti**
  proposti (tutti quelli dell'app, deselezionabili; almeno uno).
- **Selettore degli agenti** dentro l'istanza, solo quando sono più d'uno (stessa idea del rail
  attuale, o segmented: decidere con il design system). Chip in top bar = agente attivo.
- Se l'app non ha istanza di default (Viaggi, Studio) il rail parte vuoto con l'invito a creare la
  prima.
- Telefono: la riga di avatar in cima alla sidebar (come oggi); niente rail a 56px.

## Material

- `web/src/core/layout/shell.ts` — grammatica URL, `localStorage`
- `web/src/core/layout/AppWorkspace.tsx`, `AppSidebar.tsx`, `RailStrip.tsx`
- `web/src/core/layout/__tests__/` — i test puri della shell
- `web/src/apps/registry.ts`, `web/src/apps/generated.ts`
- `tickets/158-piu-agenti-nella-cornice.md` — il rail degli agenti di oggi
- `DESIGN.md` — «Dove vive lo stato»: superficie/scheda/chat nell'URL

## Acceptance / Done when

- Con una sola istanza l'app si comporta come oggi (verifica su Libri e Fitness).
- Con più istanze: rail con i nomi, «+» crea (nome + agenti), si naviga via URL, l'istanza attiva
  e l'agente attivo sopravvivono a un reload.
- Test puri di parse/serialize dell'URL; `bun run typecheck && bun test` verdi.

## Risks

- Due livelli di selezione (istanza + agente) possono pesare a 1024px: rail 56 + cronologia 240 +
  pannello. Se non regge, dillo col numero (come da ticket 158).
- Non si rompono le rotte e i deep link esistenti (`/fitness/a/dietitian`, `/books/chat/<id>`).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `8cbcaab`): `shell.ts` con segmento `/i/<instanceId>` (parse/serialize, funzioni pure `instancePhase`/`instanceRailVisible`/`pickActiveInstanceId`/`instanceAgents` + localStorage `fuegolab:instance:<userId>:<appId>`); `web/src/core/instances/` (api `GET/POST /api/v1/instances`, query React Query, `CreateInstanceDialog`); rail delle istanze in `RailStrip`/`AppSidebar` (sopra gli agenti, 56px unica, «+» con nome e agenti), selettore agenti dentro l'istanza solo se >1, chip agente attivo in top bar, riga avatar su telefono, stato vuoto per app senza istanza di default; app con una sola istanza (Libri/Fitness) invariate. 22 test. Su master `bun run typecheck && bun test` verdi (1250 pass, 8 skip).
