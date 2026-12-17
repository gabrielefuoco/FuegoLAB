---
id: 204
title: "La skill condivisa sugli artefatti: cartelle, nomi, frontmatter, save_artifact — a divulgazione progressiva"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [202]
milestone: M13
created: 2026-12-16
closed: 2026-12-17
---

## Question

La convenzione sugli artefatti decisa nel grilling del 2026-12-16 (mappa 7) deve essere **scritta
una volta e letta dall'agente quando serve** — non ripetuta nel prompt di ogni plugin.

- Una skill **`artefatti`** in `<DATA>/workspaces/_shared/skills/artefatti/SKILL.md` (+ eventuali
  `references/`), cioè nella cartella condivisa che `skillsDirsFor` già legge per tutti gli agenti
  (`server/src/core/workspace/skills.ts`).
- Contenuto: una **cartella per obiettivo** (`briefings/`, `studio/<materia>/`, `digests/`), il
  **prefisso d'ordine** nel nome (`AAAA-MM-GG` per il cronologico, `NN-slug` per le serie), il
  **frontmatter** con le cinque proprietà standard (`title`, `date`, `tags`, `status`, `order`) e un
  esempio minimo, quando chiamare `save_artifact` (diretto o con conferma HITL) e quando no.
- La **descrizione** della skill (quel che finisce nel prompt) dice in due righe quando serve —
  è tutto ciò che si aggiunge al system prompt, il resto si legge.
- Verificare che la cartella `_shared/skills` sia davvero letta anche con i workspace per istanza
  (`workspaces/_shared/skills`), e come/dove si semina (script, installazione: una volta per server).

## Material

- `server/src/core/workspace/skills.ts` — `skillsDirsFor` (`<workspace>/skills` + `../_shared/skills`)
- `server/src/core/workspace/openuiSkill.ts` — la skill `widget` seminata nel workspace: il precedente
- `shared/src/openui/skillFiles.ts` — come si scrive una skill a divulgazione progressiva
- `tickets/182`, `tickets/202`
- `CONTEXT.md` — Proprietà, Artefatto

## Acceptance / Done when

- La skill `artefatti` esiste nella cartella condivisa, è scoperta dagli agenti (nome + descrizione
  nel prompt, corpo letto su richiesta) e un test lo dimostra.
- Un agente che la legge produce un artefatto conforme (cartella + nome + frontmatter) e lo registra.
- `bun run typecheck && bun test` verdi.

## Risks

- Due skill con lo stesso nome (una nel workspace e una condivisa) si confondono nel prompt: nome
  unico, come la nota su `widget` vs `openui` in `openuiSkill.ts`.
- La cartella condivisa sta in `workspaces/_shared` (fuori dalle istanze): se si pulisce quel livello
  si perdono le skill di tutti — va seminata all'avvio, o documentata come installazione.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `3d42f52`): skill condivisa **`artefatti`** in `server/src/core/workspace/artefatti/` (`SKILL.md` + `references/proprieta.md`, `references/esempi.md`), seminata in modo idempotente all'avvio da `createCore` in `<DATA>/workspaces/_shared/skills/artefatti` (`workspace/artefattiSkill.ts`) e scoperta anche dai workspace d'istanza (test); la descrizione di due righe è ciò che entra nel prompt. Contenuto: cartella per obiettivo, prefisso d'ordine (`AAAA-MM-GG`, `NN-slug`), frontmatter con le cinque proprietà standard + esempio, quando chiamare `save_artifact` (diretto o con conferma).
