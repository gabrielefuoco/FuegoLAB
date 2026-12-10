---
id: 112
title: "La cornice la rende il core: AppWorkspace e plugin come pacchetti npm"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [106]
milestone: D2
created: 2026-12-10
closed: 2026-12-10
---

## Question

Il core forniva componenti ma non il contratto: Fitness aveva riscritto la cornice a mano
(259 righe) e quindi non ereditava nulla — né il pannello laterale né le correzioni
successive. Come si evita che ogni app nuova ricopi l'interfaccia?

## Resolution

- `AppWorkspace` (`web/src/core/layout/AppWorkspace.tsx`) rende **tutto**: barra unica,
  chat, pannello trascinabile con `Espandi`/`F`, testata e linguette del pannello, barra
  mobile, pagine esclusive su telefono, due colonne su tablet. Il plugin dà solo
  `panel: { label, count, tabs, content }`.
- Contratto in `shared/src/plugin.ts` (`PluginMeta`, `frame: "core" | "custom"` per il
  caso in cui un agente non usi affatto la chat).
- Conformità verificata a runtime da `definePlugin()` / `validatePluginSet()`: id e
  basePath a slug e coerenti, accento esistente, layout e frame noti, almeno un agente,
  niente id o percorsi condivisi. L'errore elenca tutti i problemi insieme.
- Libri e Fitness sono **pacchetti npm del workspace** (`@personal-os/plugin-books`,
  `@personal-os/plugin-fitness`) in `plugins/<id>` con entrypoint `./web` e `./server`;
  i registri importano per nome, quindi installare un plugin = `bun add` + una riga.
- Effetto: `BooksApp` 192 → 109 righe, `FitnessApp` 259 → 106, e Fitness **guadagna** il
  pannello laterale senza scriverlo.

## Risks rimasti

Un plugin esterno importa il core con gli alias del repo (`@/core`, `@core`): per
pubblicarlo serve un pacchetto `@personal-os/core` con export map proprio.
