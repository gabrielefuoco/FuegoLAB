# Tracker locale — convenzioni

Non c'è un issue tracker esterno: il repo non ha remote e la mappa vive in `.scratch/wayfinder/`.
Questo file definisce **le operazioni di wayfinding** per questo repo, così che la mappa sia
leggibile da più sessioni in parallelo.

## Dove stanno le cose

| Cosa | Dove |
| ---- | ---- |
| La mappa | `.scratch/wayfinder/map.md` (label `wayfinder:map`) |
| I ticket | `.scratch/wayfinder/tickets/NNN-slug.md` |
| La frontiera | output di `bash .scratch/wayfinder/frontier.sh` |

## Formato di un ticket

```markdown
---
id: 012
title: "Titolo breve, leggibile a sé stante"
label: wayfinder:task          # research | grilling | prototype | task
status: open                   # open | closed
assignee: null                 # il claim: nome/ruolo di chi lo lavora
blocked_by: [005, 009]         # blocking nativo: id numerici
milestone: M0                  # M0 | M1 | M2 | —
created: 2026-12-08
closed: null
---

## Question
## Material
## Acceptance / Done when
## Risks
```

Per i ticket chiusi si aggiunge `## Resolution` con la risposta, e `status: closed` + `closed: <data>`.

## Operazioni

**Frontiera** = ticket aperti, non assegnati, con tutti i `blocked_by` chiusi:

```bash
bash .scratch/wayfinder/frontier.sh              # tutta la frontiera
bash .scratch/wayfinder/frontier.sh M0           # solo i ticket di un milestone
```

**Claim**: prima di lavorare, scrivi il tuo nome in `assignee:` e committa subito. Un ticket aperto e
senza assignee è libero; assegnato è preso. Con più sessioni in parallelo questo è l'unico lock.

**Chiudere un ticket**: aggiungi `## Resolution`, `status: closed`, `closed: <data>`, e **una riga**
nella sezione *Decisions so far* della mappa che linka il ticket e ne dice il succo in una riga. Il
dettaglio resta nel ticket: la mappa non lo ripete.

**Nuovi ticket**: creali con il numero successivo, poi in una **seconda passata** aggiungi i
`blocked_by` (servono gli id prima di potersi referenziare).

**Scope**: se un ticket si rivela oltre la destinazione, **chiudilo** e metti una riga in *Out of
scope* della mappa. Non si riapre: è un confine, non un passo del percorso.

## Regole di lavoro

- **Un solo ticket risolto per sessione** (eccezione: i ticket `research`, che possono andare in
  parallelo).
- Un ticket `grilling` si risolve **con la persona**, non al posto suo: l'agente non risponde alle
  proprie domande.
- Riferisciti sempre ai ticket **per nome**, non per id.
- Un ticket `task` non deve contenere decisioni ancora aperte: se ne contiene una, quella decisione
  manca e va creato il `grilling` che la precede (esempio: la CLI era bloccata da una decisione
  sull'autenticazione che non aveva ticket).
- **Confine Core/plugin**: ogni meccanismo nuovo nasce come **servizio del Core**, riusabile e
  componibile da qualunque agente o plugin (slave, notifiche, segreti, artefatti, Places…); il
  plugin dichiara solo ciò che è ad hoc per sé e resta leggero. Vale per ogni ticket e ogni mappa
  (`docs/spec/00-overview.md`, «I due livelli»). Ogni mappa ha la sua nota **Core ↔ plugin**.
