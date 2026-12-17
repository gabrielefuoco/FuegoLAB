---
name: artefatti-esempi
description: "Reference della skill artefatti — esempi completi e canonici di artefatti: briefing cronologico, lezione in serie, digest e aggiornamento di un esistente."
---

# Esempi

Tutti gli esempi sono file completi: frontmatter chiuso, poi il corpo. Si scrivono con
`write` e si registrano con `save_artifact({ path })` — il path è quello relativo alla
radice del workspace.

## 1. Cronologico: briefing del giorno

`briefings/2026-12-16.md`

```markdown
---
title: "Briefing — 16 dicembre 2026"
date: 2026-12-16
tags: [briefing, ai]
status: bozza
---

# Briefing — 16 dicembre 2026

> **Executive summary** — in due righe: cosa è successo e perché conta.

## In evidenza

### Titolo della notizia

- **Cosa è successo**: i fatti, con i numeri verificati.
- **Perché conta**: l'impatto pratico.

## Radar per tema

### AI
- **Titolo**: una riga di sintesi. *Perché conta.*

## Fonti

- [Titolo](https://example.com/articolo)
```

Registrazione:

```
save_artifact({ path: "briefings/2026-12-16.md" })
```

Stesso giorno dopo un aggiornamento: si riscrive lo stesso path e si richiama
`save_artifact` — un artefatto solo, si aggiorna in silenzio.

## 2. Serie: una lezione

`studio/python/01-tipi.md`

```markdown
---
title: "I tipi in Python"
date: 2026-12-16
tags: [python, basi]
status: bozza
order: 1
---

# I tipi in Python

_Una riga di sottotitolo in corsivo, se serve._

In Python ogni valore ha un tipo: `int`, `float`, `str`, `bool`, `None`. Il tipo decide
quali operazioni funzionano e quali no.

## I quattro tipi fondamentali

| Tipo | Esempio | Uso tipico |
| --- | --- | --- |
| `int` | `42` | conteggi, indici |
| `float` | `3.14` | misure |
| `str` | `"ciao"` | testo |
| `bool` | `True` | scelte |

> [!NOTE] Il tipo è del valore
> `type(42)` risponde `int`; la variabile è solo un nome che lo punta.

> [!WARNING] `1` non è `True`
> In Python `True == 1`, ma `type(True)` è `bool`: non usarli come sinonimi.

```mermaid
flowchart LR
  A["valore"] --> B{"ha un tipo?"}
  B --> C["int / float / str / bool"]
```

## Fonti

- *Python Crash Course*, cap. 2, pp. 21-34.
```

Registrazione:

```
save_artifact({ path: "studio/python/01-tipi.md" })
```

Per pubblicarla, quando la persona lo chiede in chat: `status: pubblicata` nel
frontmatter, riscrivi il file e richiama `save_artifact` sullo stesso path.

## 3. Digest: una serie con nome (non cronologico)

`digests/2026-12-rassegna-ai.md`

```markdown
---
title: "Rassegna AI — dicembre 2026"
date: 2026-12-16
tags: [ai, digest]
status: bozza
---

# Rassegna AI — dicembre 2026

Le tre cose del mese: cosa sono cambiate e cosa guardare.

## 1. Titolo del primo fatto

Due righe concrete. Dettaglio nel link: [Titolo](https://example.com).
```

## 4. Aggiornare un artefatto esistente

```
1. read("studio/python/01-tipi.md")          # prima si legge quello che c'è
2. write("studio/python/01-tipi.md", ...)    # si riscrive lo stesso path
3. save_artifact({ path: "studio/python/01-tipi.md" })  # upsert, nessun duplicato
```

- **Non rinominare** un file già registrato per "spostarlo": un path nuovo è un artefatto
  nuovo e il vecchio resta. Se serve spostarlo davvero, lo chiedi o lo dici chiaramente
  alla persona.
- Per una serie mantieni il numero (`NN`) e l'`order`; una lezione nuova va in coda
  (`NN+1`), non rimescola gli ordini esistenti.

## 5. Cosa non è un artefatto

| File | Perché |
| --- | --- |
| `inbox/reti.pdf` | è la fonte caricata dall'utente: si legge, non si registra |
| `out/reti.txt` | conversione temporanea di `bash` per leggere il PDF |
| `notes/scaletta-python.md` | bozza di lavoro, resta in `notes/` |
| `studio/python/fonti.md` | indice di servizio della materia, resta un file del workspace |
