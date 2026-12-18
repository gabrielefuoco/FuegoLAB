---
name: artefatti
description: "Come scrivere un documento che resta — briefing, lezione, digest, report — come artefatto del workspace: una cartella per obiettivo, il prefisso d'ordine nel nome, il frontmatter con title, date, tags, status, order e la registrazione con save_artifact. Usala prima di salvare un documento."
---

# Artefatti: documenti che restano

Un **artefatto** è un documento del workspace che la persona ritrova nella superficie
**Artefatti**: markdown (prosa, embed, widget in una fence `openui-lang`, diagrammi) o una
pagina `.html`. Il file vive su disco, la riga in tabella è solo l'indice: **il file
comanda**.

Il giro è sempre lo stesso, in tre passi:

1. **Cartella e nome** — una cartella per obiettivo, il prefisso d'ordine nel nome del file.
2. **Il frontmatter in testa** — le proprietà standard, in YAML fra due righe `---`.
3. **Scrivi e registra** — `write` sul file, poi `save_artifact` con il suo `path`.

## 1. Una cartella per obiettivo

Ogni artefatto sta in una cartella che dice **a cosa serve**, non chi lo scrive:

| Obiettivo | Cartella | Esempio |
| --- | --- | --- |
| i briefing del giorno | `briefings/` | `briefings/2026-12-16.md` |
| le lezioni di una materia | `studio/<materia>/` | `studio/python/01-tipi.md` |
| i digest periodici | `digests/` | `digests/2026-12-rassegna-ai.md` |

- Una cartella nuova per ogni obiettivo nuovo (es. `reports/`, `studio/reti/`); mai
  sparse nella radice del workspace e mai dentro `notes/`, `scripts/`, `out/` o `inbox/`
  (quelle non sono per gli artefatti).
- Le immagini stanno accanto al documento (`studio/python/img/x.png`), riferite in
  relativo: `![x](img/x.png)`.
- **Stesso path = stesso artefatto.** Per aggiornare un documento si riscrive lo stesso
  file e si richiama `save_artifact` sullo stesso path: niente nuova notifica, niente
  duplicato. Un path nuovo è un artefatto nuovo.
- **Spostare o eliminare senza doppioni.** Se devi spostare, rinominare o eliminare un
  documento o un artefatto usa `move_file` o `delete_file` invece di copiare lasciando
  l'originale sul disco: aggiornano o rimuovono automaticamente anche l'indice degli artefatti.

## 2. Il nome dice l'ordine

Il prefisso numerico nel nome è ciò che ordina dentro la cartella: due cifre, minuscolo,
trattini.

- **Cronologico** — `AAAA-MM-GG`, la data del giorno in cui il documento nasce:
  `briefings/2026-12-16.md`, `digests/2026-12-rientro.md`.
- **Serie** — `NN-slug`, numerazione a due cifre che riparte da `01` in ogni cartella:
  `studio/python/01-tipi.md`, `studio/python/02-funzioni.md`. Il numero è anche l'`order`
  del frontmatter (restano allineati).
- Mai spazi, accenti o maiuscole nel nome: slug minuscolo con i trattini.

## 3. Il frontmatter (le proprietà)

Le proprietà stanno in un blocco YAML **in testa al file**, fra due righe `---`. Il Core
ne legge cinque standard e le usa per filtrare, ordinare e raggruppare; l'agente le
**scrive nel file**, non in un tool.

```markdown
---
title: "TCP e UDP"
date: 2026-12-16
tags: [reti, protocolli]
status: bozza
order: 1
---

# TCP e UDP

Il corpo del documento comincia qui.
```

- `title` — il titolo mostrato nelle viste (fra virgolette se contiene `:` o simboli).
- `date` — `AAAA-MM-GG`, la data del documento.
- `tags` — lista YAML (`[a, b]` o una riga per tag); sono i filtri per argomento.
- `status` — solo `bozza` o `pubblicata`.
- `order` — un numero, per le serie (`1`, `2`, …).

Altre proprietà sono ammesse (restano nel frontmatter grezzo), ma il Core indicizza solo
queste cinque: se serve una proprietà di dominio, si aggiunge senza toccare le standard.
Il blocco deve essere una mappa `chiave: valore` e deve chiudersi: un YAML rotto fa
fallire `save_artifact` con un errore chiaro e l'artefatto **non** nasce.

Dettagli, errori tipici e regole dell'YAML: `references/proprieta.md`.

## 4. Registrare con `save_artifact`

Dopo aver scritto il file con `write` (il file deve esistere già), chiama:

```
save_artifact({ path: "briefings/2026-12-16.md" })
```

- Il path è **relativo alla radice del workspace** (`briefings/…`, `studio/…`), senza
  barra iniziale e senza `..`. È lo stesso path che vedi in `read`/`write`.
- Basta il `path`: titolo, data, tag, stato e ordine si leggono dal frontmatter. `title`
  e `kind` sono opzionali e servono solo a forzare qualcosa.
- **Salva diretto** — briefing, lezione, report, digest: è il lavoro richiesto, si scrive
  e si registra senza chiedere il permesso. Un secondo salvataggio sullo stesso path
  aggiorna in silenzio.
- **Chiedi conferma in chat solo quando salvare è una decisione della persona**: per
  esempio riscrivere un documento che aveva già approvato, pubblicare qualcosa
  (`status: pubblicata`), o creare un artefatto che non ti ha chiesto.

**Quando NON chiamare `save_artifact`**:

- bozze di lavoro, appunti e scalette in `notes/`;
- script, conversioni e file temporanei in `out/`;
- ciò che arriva dall'utente in `inbox/` (si legge, non si registra);
- indici e file di servizio (es. `fonti.md`), che restano file del workspace.

## Se `save_artifact` dice errore

Risponde `status: "error"` con il motivo, e l'artefatto **non** è registrato: il file
resta nel workspace ma non compare nelle viste.

- `Il file … non esiste` → scrivilo prima con `write`.
- `Frontmatter non valido` → correggi il blocco YAML (riga `---` di chiusura, `chiave:
  valore`) e richiama `save_artifact`.
- `non è un documento markdown o HTML` → cambia estensione (`.md` o `.html`) o `kind`.

## Leggi solo ciò che ti serve

| Ti serve… | Leggi |
| --- | --- |
| le cinque proprietà nel dettaglio, YAML valido ed errori tipici | `references/proprieta.md` |
| esempi completi (cronologico, serie, aggiornamento) | `references/esempi.md` |

Esempio minimo, già valido in ogni sua parte:

```markdown
---
title: "Rassegna AI — 16 dicembre 2026"
date: 2026-12-16
tags: [ai, rassegna]
status: bozza
---

# Rassegna AI — 16 dicembre 2026

Due righe su cosa è successo e perché conta.
```
