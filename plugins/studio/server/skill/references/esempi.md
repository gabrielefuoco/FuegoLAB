## Esempi: `fonti.md`, lezione, pubblicazione

### `studio/python/fonti.md`

```markdown
# Fonti — Python

| Fonte | Tipo | Cosa ne ho tratto | Letto |
| --- | --- | --- | --- |
| python-crash-course.pdf | PDF | cap. 1-4: tipi, liste, cicli, funzioni | sì |
| appunti-lezione.pdf | PDF | scaletta su decoratori e generatori | no |
| esercizi.md | appunti | 20 esercizi con soluzioni | sì |
```

### `studio/python/01-tipi.md` — una lezione in bozza

````markdown
---
title: "I tipi in Python"
date: 2026-12-16
tags: [python, basi]
status: bozza
order: 1
---

# I tipi in Python

_Ogni valore ha un tipo: è quello che decide cosa puoi farci._

In Python una variabile è un nome che punta a un valore; il **tipo** è una proprietà del
valore. I quattro tipi che si incontrano subito sono `int`, `float`, `str` e `bool`.

## I quattro tipi fondamentali

| Tipo | Esempio | Uso tipico |
| --- | --- | --- |
| `int` | `42` | conteggi, indici |
| `float` | `3.14` | misure |
| `str` | `"ciao"` | testo |
| `bool` | `True` | scelte |

> [!NOTE] Il tipo è del valore
> `type(42)` risponde `int`: la variabile è solo un nome che lo punta.

> [!WARNING] `1` non è `True`
> In Python `True == 1` è vero, ma `type(True)` è `bool`: non usarli come sinonimi.

```mermaid
flowchart LR
  A["valore"] --> B{"ha un tipo?"}
  B --> C["int / float / str / bool"]
```

## Fonti

- *Python Crash Course*, cap. 2, pp. 21-34.
````

Registrazione:

```
save_artifact({ path: "studio/python/01-tipi.md" })
```

Se `save_artifact` risponde con un errore, il file c'è ma l'artefatto no: correggi e
richiama (vedi `skills/artefatti/SKILL.md`).

### Pubblicare una lezione

La persona in chat: «pubblicala» (o «segnala come pubblicata»). Allora:

1. `read("studio/python/01-tipi.md")`;
2. nel frontmatter cambi `status: bozza` in `status: pubblicata` (il resto resta com'è);
3. riscrivi il file con `write` e richiami `save_artifact` sullo stesso path.

Nessuna conferma da chiedere: la decisione è già della persona.

### Una lezione nuova in una materia nuova

La persona: «carico gli appunti di reti, inizia a spiegarmi TCP e UDP». Giro:

1. `read("inbox/")` — vedi il nuovo file (es. `reti.pdf`); crea
   `studio/reti/fonti.md` con la sua riga;
2. converti e leggi il PDF con `bash` (`pdftotext -layout inbox/reti.pdf out/reti.txt`),
   poi `read("out/reti.txt")` e aggiorni `fonti.md` (`Letto: sì`, cosa ne hai tratto);
3. scrivi `studio/reti/01-tcp-udp.md` con frontmatter (`status: bozza`, `order: 1`,
   `tags: [reti, protocolli]`) e la struttura di `references/lezione.md`;
4. `save_artifact({ path: "studio/reti/01-tcp-udp.md" })`;
5. in chat: due righe su cosa contiene la lezione, che è una bozza, e eventualmente
   proponi il prossimo argomento.
