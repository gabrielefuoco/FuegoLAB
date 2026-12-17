---
id: 202
title: "Artefatti con frontmatter: proprietà YAML scritte dall'agente e lette dal Core; cartelle e filtri nella superficie"
label: wayfinder:task
status: open
assignee: slave-202
blocked_by: [182, 183]
milestone: M13
created: 2026-12-16
closed: null
---

## Question

Deciso nel grilling del 2026-12-16 (mappa 7): gli artefatti portano **proprietà in testa al file**,
in YAML (stile Obsidian). **L'agente le scrive nel file, il Core le legge** e le usa per organizzare,
filtrare, ordinare.

- **Proprietà standard del Core** (cinque): `title`, `date`, `tags` (lista), `status` (`bozza` |
  `pubblicata`), `order` (numero, per le serie). Ogni app può aggiungere proprietà sue (restano nel
  frontmatter e si vedono nella scheda).
- `save_artifact` (182) **legge il frontmatter** dal file al momento della registrazione e lo salva
  nella riga dell'artefatto: le cinque standard come colonne (per filtrare/ordinare in SQL) più il
  frontmatter grezzo in JSON. `title` mancante → dal primo H1 o dal nome del file; `date` mancante →
  la data di `save_artifact`.
- **Cartelle per obiettivo**: la cartella (`path` → segmenti) resta un raggruppamento; rinominare il
  file o spostarlo e salvare di nuovo aggiorna l'artefatto (stesso path = stesso artefatto).
- **Superficie Artefatti** (183): raggruppa **per cartella** (collassabile), e permette di **filtrare
  per proprietà** (tag, status) e ordinare (data, `order`). Come una libreria.
- Frontmatter rotto (YAML invalido) → errore chiaro al tool, niente riga a metà.
- Test: parsing (proprietà mancanti, frontmatter assente, YAML rotto), filtri/ordinamento, cartella
  dal path.

## Material

- `tickets/182-artefatti-documenti-core.md`, `tickets/183-superficie-artefatti-file-in-impostazioni.md`
- `server/src/core/artifacts/store.ts`, `routes.ts`
- `web/src/core/artifacts/*` — la lista e la scheda da raggruppare/filtrare
- `CONTEXT.md` — Artefatto, Proprietà
- `C:/Users/gabri/APP/code-teacher` — il precedente delle sezioni `NN-slug` (cartella = sezione)

## Acceptance / Done when

- Un file con il frontmatter `title/date/tags/status/order` registrato con `save_artifact` compare
  nella superficie con quelle proprietà; filtri e ordinamenti funzionano; `order` ordina le serie.
- Un file senza frontmatter resta registrabile (title dal primo H1, date da oggi, tags vuoti).
- Cartelle mostrate come gruppi collassabili; spostare un file = nuovo artefatto sul nuovo path,
  quello vecchio resta o si pulisce (decidere e documentare).
- `bun run typecheck && bun test` verdi.

## Risks

- Il frontmatter è input dell'agente: va parsato in modo tollerante (niente YAML che esplode), e le
  proprietà arrivano anche da altri utenti nelle istanze condivise.
- Due fonti di verità (file e riga): la riga è una **copia indicizzata**, il file comanda. Se
  l'artefatto viene modificato a mano nel workspace senza `save_artifact`, la riga è stantia: dirlo
  nel documento e, se serve, rileggere al bisogno.
