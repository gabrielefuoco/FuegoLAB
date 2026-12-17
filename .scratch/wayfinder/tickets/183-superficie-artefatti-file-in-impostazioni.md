---
id: 183
title: "Superficie Artefatti come terzo pannello; i File traslocano nelle impostazioni"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [182]
milestone: M8
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16 (mappa 5): oggi la superficie «File» ha due schede
(`file` e `artifacts`). Si separa:

- **Artefatti** prende tutto il terzo pannello: è una superficie **di pari importanza alla chat**,
  non una scheda. Elenca gli artefatti dell'app (per istanza, per data), li rende col motore
  condiviso di 181 (markdown + widget + embed; HTML in **iframe sandbox** senza same-origin).
  Si apre/si chiude dalla barra; la chat resta sempre viva (stessa regola di adesso).
- **File** (workspace) esce dalla superficie: va nelle **impostazioni** come vista a pagina intera,
  raggiunta in modo secondario (dalle impostazioni appunto). Il componente c'è già
  (`WorkspaceFilesView.tsx`): si sposta, non si riscrive.
- `shell.ts`: `ShellSurface` diventa `chat | panel | artifacts` (via `file` e `FileTab`); grammatica
  dell'URL + test puri; `localStorage` della superficie.
- La notifica di 182 (solo se non stai guardando) si aggancia alla presenza: con la superficie
  artefatti/chiusa o l'app non aperta → notifica; con l'app aperta in primo piano → niente.

## Material

- `web/src/core/layout/shell.ts` — `ShellSurface`, `FileTab`, `parseShellPath`, `shellPath`
- `web/src/core/layout/AppWorkspace.tsx` — `surface`, `fileTab`, `panelOpen`, `setSurface`
- `web/src/core/layout/FilePage.tsx`, `web/src/core/workspace/WorkspaceFilesView.tsx`
- `web/src/core/layout/SettingsDialog.tsx` — dove atterra il link ai File
- `web/src/core/artifacts/*` — lista e dettaglio da rifare (documenti, non spec)
- `web/src/core/artifacts/__tests__/` — test esistenti da aggiornare

## Acceptance / Done when

- `chat | panel | artifacts` funzionano da URL e da click; l'URL `/app/artifacts` apre la superficie.
- Un artefatto markdown si legge reso (widget, embed, mermaid, HTML sanificato); uno HTML si apre in
  iframe sandbox; il file si può anche scaricare.
- I File si raggiungono dalle impostazioni a pagina intera, e il vecchio percorso non è più tra le
  superfici.
- Test puri della shell + `bun run typecheck && bun test && bun run build:web`.

## Risks

- `localStorage` e i deep link esistenti (`/books/file`, `fileTab`) vanno migrati o fatti decadere
  senza crash (un URL vecchio ricade sulla chat).
- A 1024px: rail + cronologia + artefatti + chat. Se non regge, dirlo col numero (come 158).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `95b9c7a`): `ShellSurface` = `chat | panel | artifacts` (via `file` e `FileTab`; `/app/artifacts` apre la superficie, i vecchi `/app/file` ricadono su chat); nuova `ArtifactsSurface` (`web/src/core/artifacts/`): elenco per data, markdown via `AssistantBody`, HTML in **iframe sandbox**, download, rinomina/elimina, «modifica in chat», deep-link `?artefatto=`; **File** (workspace) e skill traslocano a pagina intera dentro le impostazioni (`WorkspaceFilesView`, `SkillsView`), non più superficie; presenza: il battito manda `artifactId` solo con l'artefatto aperto nella superficie (e `chatId` null quando la chat è nascosta), così la notifica di 182 è soppressa solo in quel caso; aggiornati i target delle notifiche e la command palette a `/artifacts?artefatto=`. Test: `artifactsSurface.test.tsx`, `artifactsShell.test.tsx`, `group.test.ts`, shell/commands aggiornati; `bun run build:web` verde.
