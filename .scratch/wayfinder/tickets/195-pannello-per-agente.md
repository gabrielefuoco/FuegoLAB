---
id: 195
title: "Pannello per agente: il pannello segue l'agente attivo; il pannello condiviso è l'eccezione"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [175]
milestone: M11
created: 2026-12-16
closed: 2026-12-17
---

## Question

Regola generale decisa nel grilling del 2026-12-16 (mappa 6): **ogni agente ha il suo pannello** —
cambiando agente nel rail, il pannello cambia; il pannello condiviso fra più agenti è l'eccezione.
Il workspace (file, artefatti) e i dati restano comuni a tutti gli agenti dell'istanza; i **tool**
sono dell'agente. Oggi il contratto web ha un solo `RootComponent` per plugin e `hasPanel` a livello
di plugin (`FrontendAppManifest`), quindi tutti gli agenti del plugin condividono lo stesso pannello.
La regola è del **Core web** (contratto `FrontendAgentMeta` + `AppWorkspace`), non di Media: qualunque
plugin con più agenti la eredita, come il pannello per-agente è capacità del Core.

- `FrontendAgentMeta` (contratto web) può dichiarare il **proprio pannello** (es. `Panel?:
  LazyExoticComponent<ComponentType>`, o un oggetto con label/componente); il core rende quello
  dell'**agente attivo**.
- Se l'agente non dichiara un pannello → si usa il `RootComponent` del plugin (pannello condiviso =
  l'eccezione: è il caso di Fitness, coach + dietista, che non deve cambiare).
- Se nessuno dei due c'è → niente pannello (come oggi con `hasPanel: false`).
- `AppWorkspace` passa il pannello dell'agente attivo; la superficie `panel` e il suo slug nell'URL
  (`shell.ts`) continuano a funzionare (etichetta/segmento: decidere se per-agente o di plugin).
- La superficie **Artefatti** non cambia: è di tutti gli agenti (i file stanno in una cartella).
- Test: plugin con due agenti e due pannelli diversi → cambiando agente cambia il pannello; plugin
  con un solo pannello → si comporta come oggi; `gate:fourth-app` verde.

## Material

- `web/src/core/registry/types.ts:24-37` — `FrontendAgentMeta`, `FrontendAppManifest` (`RootComponent`)
- `shared/src/plugin.ts:24` — `PluginAgentMeta`, `PluginMeta` (`hasPanel`)
- `web/src/App.tsx:116` — `app.RootComponent`
- `web/src/core/layout/AppWorkspace.tsx` — rende il pannello; `panelAvailable`, `panelSlug`
- `web/src/core/layout/shell.ts` — `panelSlug`, `ShellSurface`
- `plugins/fitness/web/manifest.ts` — i due agenti col pannello condiviso (l'eccezione da non rompere)
- `scripts/fixtures/fourth-app/` — la fixture del gate

## Acceptance / Done when

- Un plugin con due agenti può dichiarare due pannelli diversi; cambiando agente nel rail il
  pannello mostra quello dell'agente attivo.
- Fitness (pannello condiviso) e Libri si comportano come prima; nessuna regressione nei test web.
- `bun run typecheck && bun test && bun run gate:fourth-app` verdi.

## Risks

- Tocca la shell che sta già cambiando per le istanze (175): farlo dopo, non in parallelo.
- Il pannello dell'agente può avere etichette diverse (per lo slug dell'URL): scegliere e testare la
  grammatica, o due pannelli diversi si pestano i piedi nell'URL.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `d861e07`): `FrontendAgentMeta.panel?: FrontendAgentPanel { label, component }`; in `shell.ts` `activePanel`/`panelSlugs` puri e `parseShellPath` accetta la lista di slug; `AppWorkspace` rende il pannello dell'agente attivo (lazy + Suspense) con fallback al pannello condiviso del plugin (Fitness e Libri invariati) e niente pannello se manca; etichetta/slug per-agente quando il pannello è dell'agente, del plugin quando condiviso (`/a/<agente>/<slug>`). 5 test puri + `agentPanel.test.tsx`. `bun run gate:fourth-app` verde.
