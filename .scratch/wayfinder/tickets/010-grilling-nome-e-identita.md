---
id: 010
title: "Nome e identità del progetto"
label: wayfinder:grilling
status: open
assignee: null
blocked_by: []
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Il transcript chiama tutto `personal-os` (package `@personal-os/shared`), la cartella si chiama
`multipiagent`, e il prodotto è un launcher di agenti. Un nome sbagliato qui costa un rename su ogni
import del monorepo.

Da decidere con la persona:

1. **Nome del prodotto** (quello che si legge nel Launcher e sotto l'icona sul telefono).
2. **Scope npm** dei workspace: `@personal-os/*`? `@<nome>/*`? `@multipiagent/*`?
3. **Nome del container e della cartella sul mate** (`/srv/<nome>`), che determina i path dei volume e
   il nome nei comandi di deploy.
4. **`AppId`**: `books`, `fitness` — restano questi? E la CLI si chiama `pos`, `<nome>`, altro?

## Material

- `docs/source/transcript.txt:1745-2154` (package.json, compose, container_name)
- `.scratch/wayfinder/map.md` (Out of scope: nessun multilingua, l'italiano è la lingua della copy)

## Done when

Una riga in *Decisions so far* con: nome prodotto, scope, nome container, comando CLI. Nessuna
ambiguità residua: chi apre il repo trova il nome scritto e lo usa.

## Risks

- Rimandare questa decisione significa scrivere `@personal-os/*` in 40 file e rinominarli dopo.
