---
id: 185
title: "Il Curatore: l'agente unico della Briefing, i suoi tool e la skill a divulgazione progressiva"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [184, 182]
milestone: M9
created: 2026-12-16
closed: 2026-12-17
---

## Question

L'agente della Briefing è **uno solo, il Curatore** (grilling del 2026-12-16): legge gli item nuovi,
rilegge gli ultimi briefing, scrive quello di oggi e lo salva come **artefatto**. L'approfondisci su
un item glielo si chiede in chat (un messaggio con il link/contesto) e lo fa lui; dove salva i suoi
approfondimenti (file `.md` nel workspace, o niente) lo decide lui.

- Definizione d'agente `curator` nel plugin: nome «Curatore», system prompt breve — ruolo, dove
  scrivere (`briefings/AAAA-MM-GG.md`), regola d'oro (scrive un artefatto: `save_artifact`; per il
  briefing giornaliero senza chiedere conferma), struttura editoriale consigliata (executive
  summary, in evidenza, radar per tema, action radar, link vault) e link ai rimandi (embed YouTube,
  widget OpenUI).
- **Tool del plugin**:
  - `briefing_list_sources` (nome, url, kind, tier, active, ultimo fetch)
  - `briefing_add_source` — dato un URL: derivazione del feed (canale YouTube/handle → feed nativo;
    sito → `<link rel="alternate">` + probing `/feed`, `/rss`) + validazione con una chiamata +
    proposta di nome; il tier lo decide l'utente o l'agente
  - `briefing_set_source` — tier / active / rinomina
  - `briefing_get_items` — item nuovi dall'ultimo briefing (o da una data)
- **Skill nel workspace** (`<workspace>/skills/briefing/SKILL.md` + `references/*.md`): la
  distillazione di `~/.agents/skills/rss-feed/SKILL.md` a divulgazione progressiva — il prompt
  nomina solo la skill, il corpo si legge quando serve (meccanismo già in
  `server/src/core/workspace/skills.ts`).
- Il resto (leggere i briefing passati, scrivere il file, salvarlo come artefatto) usa i tool del
  Core: `read`, `write`, `save_artifact`. Con l'accesso al web per tutti gli agenti (212) il Curatore
  ha anche `web_search` / `fetch_content`.

## Material

- `C:/Users/gabri/.agents/skills/rss-feed/SKILL.md` — la skill di partenza (245 righe, da distillare)
- `plugins/books/server/tools.ts`, `prompts.ts` — modello di tool e prompt
- `server/src/core/workspace/skills.ts` — `loadAgentSkills`, `<workspace>/skills/<nome>/SKILL.md`
- `shared/src/openui/skillFiles.ts` — la documentazione widget già esistente
- `plugins/briefing/server/` (da 184), `tickets/182`

## Acceptance / Done when

- Il Curatore, dati item nuovi, scrive il briefing e chiama `save_artifact`; il file nasce in
  `briefings/` e l'artefatto è in tabella.
- `briefing_add_source` con un URL di canale YouTube ricava il feed e lo valida (test con fixture);
  con un URL senza feed dice chiaramente perché.
- La skill è nel workspace e il prompt la nomina; `bun run typecheck && bun test` verdi.

## Risks

- La skill di partenza contiene molto che non serve (Notion, subagent, ricerca web): ciò che si
  taglia va tagliato **davvero** — la skill lunga è un costo a ogni briefing.
- Il tool `briefing_get_items` deve poter essere chiamato senza passare 200 item inutili: serve un
  tetto e un ordinamento per `publishedAt`.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `8b1f465`): agente `curator` con prompt breve (ruolo, dove scrivere `briefings/AAAA-MM-GG.md`, `save_artifact` senza conferma per il briefing, struttura editoriale, rimandi a embed/widget) e i **4 tool del plugin**: `briefing_list_sources`, `briefing_add_source` (discovery feed: canale YouTube/handle → feed nativo, sito → `<link rel="alternate">` + probing `/feed`/`/rss`, validazione con una chiamata, nome proposto), `briefing_set_source`, `briefing_get_items` (novità dall'ultimo briefing o da data, tetto e ordinamento per `publishedAt`); **skill `briefing`** a divulgazione progressiva in `<workspace>/skills/briefing/` (`SKILL.md` + 3 `references/`) seminata dai plugin tramite `seedSkillFiles`/`skillSeeds` nel Core (`workspace/skills.ts`, `registry/types.ts`, adapter); `briefings/` tra le aree scrivibili. 23 test nuovi (`curator.test.ts`). Su master `bun run typecheck && bun test` verdi.
