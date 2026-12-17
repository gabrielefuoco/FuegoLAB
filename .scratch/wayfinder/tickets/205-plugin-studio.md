---
id: 205
title: "Il plugin minimale Studio: l'agente Insegnante, la sua skill — zero tabelle, zero pannello"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [202, 204]
milestone: M13
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16 (mappa 7): Studio è un **plugin minimale** — un agente
(l'**Insegnante**) e la sua **skill**; nessuna tabella, nessun pannello, nessuna rotta. Le fonti e
le lezioni stanno nel workspace e negli artefatti dell'istanza; il renderer e la superficie sono
quelli del Core.

- Manifest: id `studio`, basePath `/studio`, capabilities coerenti col contratto
  (`tablePrefix: "studio_"`, `routePrefix: "/studio"`, anche se nessuna tabella/rotta esiste),
  **istanza di default**: «Studio» (il «+» per altre materie); un solo agente `insegnante`
  (nome «Insegnante», icona, starters), `hasPanel: false`.
- **La skill dell'Insegnante** (`studio/SKILL.md` + `references/`): distillata da
  `code-teacher/AGENT.md` — **le fonti si caricano in `inbox/`** e l'agente ne tiene l'indice
  **`fonti.md`** nella cartella della materia (nome, tipo, cosa ne ha tratto, letto sì/no); le
  legge con `read` (i **PDF si convertono con bash**: `pdftotext`/`pypdf`, perché `read` non li
  interpreta), struttura delle lezioni (sezioni, numeri, `# Titolo` in testa, callout
  `NOTE/TIP/WARNING/IMPORTANT`, mermaid, widget dove serve), scrivere la lezione come artefatto
  **con il frontmatter** (202) — `status: bozza` di default, che diventa `pubblicata` quando
  glielo si chiede in chat — e registrarla con `save_artifact` (la convenzione della skill
  `artefatti`, 204), rispondere sulle parti selezionate.
- **Semina della skill nel workspace**: come `seedOpenUiSkill` semina la skill `widget` per la skill
  UI, così il plugin porta la sua skill (o la semina in `_shared/skills`); deve essere idempotente e
  non toccare i file dell'utente.
- Nessun tool di dominio: l'Insegnante usa i tool del Core (`read`, `write`, `bash`, `save_artifact`).

## Material

- `C:/Users/gabri/APP/code-teacher/AGENT.md`, `docs/markdown.md`, `docs/esempio-argomento.md`
- `plugins/files/` — il plugin minimale esistente (per la forma del pacchetto e del manifest)
- `server/src/core/workspace/openuiSkill.ts` — `seedOpenUiSkill`: il modo in cui una skill arriva nel
  workspace (chiamato dall'adapter Pi per gli agenti con workspace)
- `server/src/core/workspace/skills.ts` — `loadAgentSkills`, `skillsDirsFor`
- `shared/src/pluginValidation.ts` — le regole del manifest (capability)
- `tickets/202`, `tickets/204`

## Acceptance / Done when

- Plugin `studio` registrato (`bun run plugins:gen`), un'istanza di default «Studio» nasce col
  workspace, l'agente `insegnante` esiste e vede la sua skill nel prompt (nome + descrizione).
- La skill è nel workspace dopo la semina (idempotente) e spiega il giro: fonte → lezione → artefatto
  con frontmatter.
- `bun run typecheck && bun test && bun run gate:fourth-app` verdi.

## Risks

- Un plugin senza tabelle né pannello deve comunque passare la validazione del manifest: verificare
  quali campi sono obbligatori (capability, layout) e usare i valori minimi.
- La skill dell'Insegnante non deve ripetere la convenzione degli artefatti: quella è di 204 (il
  nome della skill si cita, non si copia).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `37f3e3a`): plugin `studio` **minimale** (zero tabelle, zero rotte, zero pannello): manifest web (`id: studio`, basePath `/studio`, `hasPanel: false`, `defaultInstanceName: "Studio"`, agente `insegnante` «Insegnante» con starters) + plugin server (`defineBackendApp`: capabilities `studio_`/`/studio`, agente `insegnante`, prompt breve, skill seminata `studio/SKILL.md` + `references/{fonti,lezione,esempi}.md` distillata da `code-teacher/AGENT.md` — fonti in `inbox/` + indice `fonti.md`, PDF via bash `pdftotext`/`pypdf`, struttura lezione con callout/mermaid, frontmatter `status: bozza` → `pubblicata`, `save_artifact` con la convenzione `artefatti`, risposte sulle selezioni); registry rigenerati, dipendenze workspace, i18n. Test: skill seminata e scoperta, plugin registrato, istanza di default «Studio», skill dell'Insegnante nel workspace. `bun run build:web` e `gate:fourth-app` verdi.
