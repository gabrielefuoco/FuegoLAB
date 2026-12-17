---
name: artefatti-proprieta
description: "Reference della skill artefatti — le cinque proprietà del frontmatter nel dettaglio: tipi, YAML valido, cose che il Core accetta e cose che rompono il salvataggio."
---

# Le proprietà (frontmatter)

Il frontmatter è un blocco YAML che **apre** il file, fra la prima riga `---` e la riga
`---` che lo chiude. Non è un commento né una convenzione del renderer: lo legge il Core
al momento di `save_artifact` e lo indicizza nella riga dell'artefatto (colonne `title`,
`date`, `tags`, `status`, `order` + il grezzo JSON). Il file è la verità: se lo modifichi
a mano senza `save_artifact`, la riga resta indietro finché non lo ri-registri.

## Le cinque proprietà standard

| Proprietà | Tipo | Cosa fa | Default se manca |
| --- | --- | --- | --- |
| `title` | stringa | titolo nelle viste | primo `# Titolo` del documento, o nome del file |
| `date` | `AAAA-MM-GG` (o ISO con ora) | data del documento, ordinamento cronologico | data del salvataggio |
| `tags` | lista di stringhe (`[a, b]`) | filtri per argomento | nessun tag |
| `status` | `bozza` \| `pubblicata` | etichetta di stato e filtro | nessuno stato |
| `order` | numero | ordine nelle serie | nessun ordine (si usa la data) |

- **`tags`**: lista YAML. `tags: [python, basi]` oppure
  ```yaml
  tags:
    - python
    - basi
  ```
  In alternativa una stringa separata da virgole funziona, ma la lista è più chiara.
  I tag si ripetono uguali fra lezioni della stessa materia (`python`, `basi`): è così che
  il filtro li raggruppa. Niente `#` davanti.
- **`status`**: solo `bozza` o `pubblicata` (minuscolo; il confronto ignora le maiuscole,
  ma scrivilo minuscolo). Un valore diverso non è un errore: la proprietà resta vuota.
- **`order`**: numero intero (o decimale, `1.5`, per inserire in mezzo dove manca un
  intero). Per una serie `NN-slug.md` usa lo stesso numero del prefisso: `01-…` →
  `order: 1`. Per i cronologici `order` non serve.
- **`date`**: `2026-12-16` (la forma più semplice) o un ISO con ora. Un numero o una data
  storta vengono ignorati (resta la data del salvataggio), quindi controlla il formato.
- **`title`**: fra virgolette doppie se contiene `:` , `#`, virgolette o simboli YAML
  (`title: "Nota: TCP e UDP"`). Se non c'è, il Core usa il primo H1 del corpo.

## Proprietà di dominio

Si possono aggiungere altre chiavi (`materia: python`, `fonte: reti.pdf`, …): restano nel
frontmatter grezzo e non rompono niente. Non inventare proprietà quando basta un tag o la
cartella: il Core ne indicizza cinque, il resto è contorno.

## YAML valido = niente sorprese

Il blocco deve essere una **mappa** di `chiave: valore`, una per riga, e deve chiudersi:

```markdown
---
title: "TCP e UDP"
date: 2026-12-16
tags: [reti, protocolli]
status: bozza
order: 1
---
```

Cose che fanno fallire `save_artifact` (`Frontmatter non valido`, e l'artefatto non nasce):

- `---` aperto e mai chiuso da una seconda riga `---`;
- YAML che non parsa (due punti non quotati, virgolette spaiate, tabulazioni al posto
  degli spazi nell'indentazione);
- un blocco che non è una mappa (una lista `- a` o una stringa sola).

Cose che invece passano, ma la proprietà si perde in silenzio:

- `date: 12/16/2026` → `date` vuota, resta la data del salvataggio;
- `status: finito` → nessuno stato;
- `order: uno` → nessun ordine;
- `tags: []` → nessun tag.

## Frontmatter variabile per tipo di artefatto

- **Lezione** (`studio/<materia>/NN-slug.md`): `title`, `date`, `tags`, `status: bozza`,
  `order: NN`. La pubblicazione (`status: pubblicata`) si fa quando la persona la chiede.
- **Briefing / digest cronologico** (`briefings/AAAA-MM-GG.md`): `title`, `date`, `tags`;
  niente `order`.
- **Aggiornamento**: non cambia il path; si riscrive il file (frontmatter compreso) e si
  richiama `save_artifact` sullo stesso path.
