---
id: 206
title: "Import del corpus code-teacher: `data/lessons/**/*.md` → artefatti in `studio/<materia>/` col frontmatter"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [202, 205]
milestone: M13
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16 (mappa 7): si importa una volta il corpus esistente di
code-teacher e il sito statico si lascia dov'è (nessun export in v1).

- Script/seed (`bun run ...` o una CLI) che legge `C:/Users/gabri/APP/code-teacher/data/lessons/`:
  sezioni `NN-slug/*.md` e file sciolti → artefatti nel workspace di un'istanza Studio
  (`studio/<sezione-slug>/NN-argomento.md`), con il **frontmatter** ricavato: `title` dal primo H1,
  `order` dal prefisso numerico, `tags` dalla sezione, `date` dal mtime o da oggi, `status:
  pubblicata`.
- Ogni file viene registrato come artefatto (`save_artifact` o inserimento diretto equivalente) e
  resta idempotente (rieseguibile senza duplicare).
- Le immagini accanto (`img/…`) si copiano nella stessa cartella, coi riferimenti relativi intatti;
  il markdown coi callout resta com'è (il renderer ricco lo regge).

## Material

- `C:/Users/gabri/APP/code-teacher/data/lessons/` — le sezioni e i file (es. `00-python-base/01-…md`)
- `C:/Users/gabri/APP/code-teacher/AGENT.md` — formato e convenzioni di numerazione
- `tickets/202`, `tickets/205`
- `scripts/` — dove vivono gli script operativi del repo

## Acceptance / Done when

- Lo script importa il corpus in un'istanza Studio: gli artefatti compaiono nella superficie
  raggruppati per `studio/<sezione>/`, i filtri per tag/sezione funzionano, l'ordine è `order`.
- Rieseguito non duplica; le immagini si vedono; un campione di markdown (callout, tabelle, mermaid,
  formule) si legge reso.
- `bun run typecheck && bun test` verdi (almeno un test sullo script).

## Risks

- Il corpus è grande (decine di file): lo script non deve passare dagli LLM — è una conversione di
  file, non un turno dell'agente.
- Nomi con spazi/accenti o file sciolti fuori sezione: decidere la cartella e documentarlo.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `a39ef25`): seed `plugins/studio/server/seed/importCorpus.ts` (CLI `bun run --cwd plugins/studio seed -- [--src] [--instance] [--user] [--data]`): legge `C:/Users/gabri/APP/code-teacher/data/lessons/`, mappa sezioni `NN-slug/*.md` e file sciolti in `studio/<sezione>/<file>.md` con frontmatter derivato (`title` dal primo H1, `order` dal prefisso, `tags` dalla sezione, `date` dal mtime, `status: pubblicata`), copia le `img/` nella stessa struttura relativa, registra ogni file come artefatto via `resolveArtifactProperties` + `saveArtifact` (upsert idempotente); crea l'istanza di default `inst-studio-<userId>` se manca. 7 test su corpus di fixture; smoke sul corpus reale: 183 lezioni importate, secondo giro 0 creati / 183 invariati.
