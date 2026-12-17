# Gli artefatti sono documenti nel workspace, e la resa è un motore solo

Dal grilling del 2026-12-16 (mappa 5, Briefing). Un **artefatto** è un documento prodotto
dall'agente — markdown (con widget OpenUI, embed, HTML sanificato) o una pagina HTML — che vive nel
workspace e che l'agente **registra** in un tool passando il path; la persona lo ritrova nella
superficie **Artefatti** (il terzo pannello, di pari importanza alla chat) e riceve una notifica se
non sta guardando. I file del workspace si spostano nelle impostazioni, con una vista a pagina
intera raggiunta di lato.

Un solo motore di resa: il renderer della chat (`web/src/core/markdown/Markdown.tsx` +
`web/src/core/widgets/AssistantBody.tsx`) si estende con mermaid, HTML sanificato, embed YouTube e
anteprime dei link, e serve chat, artefatti e viste dei plugin — un'estensione, tutti i benefici.

**Alternative scartate**: una tabella `pages` nuova nel Core (un concetto in più da mantenere); la
pagina come messaggio fissato (una chat non è un archivio); l'artefatto come spec di widget in
tabella (quello che era: non può contenere prosa).

Vedi `.scratch/wayfinder/map-5-briefing.md` e i ticket 181–188. Glossario in `CONTEXT.md`.

## Proprietà: il file comanda, la riga è una copia indicizzata (ticket 202)

Le proprietà di un artefatto stanno nel **frontmatter YAML** in testa al file, stile Obsidian:

```markdown
---
title: "La lezione sulle fonti"
date: 2026-12-01
tags: [studio, ia]
status: bozza        # bozza | pubblicata
order: 1             # numero, per le serie
corso: diritto       # proprietà dell'app: resta nel frontmatter grezzo
---
```

Cinque proprietà sono **standard del Core** — `title`, `date`, `tags`, `status`, `order` — e ogni
app può aggiungerne di sue. L'agente le scrive nel file; il Core le legge alla registrazione
(`save_artifact` o la rotta) e ne tiene una **copia indicizzata** nella riga `artifacts`:
`title`, `date`, `tags`, `status`, `order` come colonne (per filtrare e ordinare in SQL) più il
frontmatter grezzo in JSON. Default: `title` dal primo H1 o dal nome del file, `date` dalla data di
salvataggio, `tags` vuoti. Un frontmatter **rotto** (YAML invalido, blocco mai chiuso, YAML che non
è una mappa) è un errore chiaro al tool e non lascia righe a metà; una proprietà **storta** (una
`date` che non è una data, uno `status` sconosciuto) si ignora — resta visibile nella scheda dal
frontmatter grezzo.

**Il file comanda, la riga è stantia se il file cambia senza registrarlo**: modificare un artefatto
a mano nel workspace non aggiorna la riga (titolo, tag, status, data restano quelli dell'ultima
registrazione) finché non lo si ri-registra con `save_artifact` o dalla superficie. È il prezzo
dichiarato di avere colonne vere per filtrare in SQL invece di un JSON da rileggere a ogni lista.

La **cartella** (`path` → segmenti) raggruppa nella superficie, che ora è una libreria:
gruppi per cartella collassabili, filtri per proprietà (`status`, `tag`), ordinamento per `date`
del documento o per `order` (le serie). Spostare o rinominare il file e registrarlo di nuovo crea
un artefatto **nuovo sul nuovo path**: il vecchio resta (il file è la verità, la riga non si
cancella da sola) e si toglie dalla superficie con Elimina, che non tocca il file.

## Selezione → «chiedi all'agente» (ticket 203)

«Mi spiega la parte che sottolineo» è una funzione del **renderer degli artefatti**, non di una
singola app: vale per ogni artefatto markdown (briefing, lezione, digest). Selezionando del testo
compare un'azione discreta — «Spiega» / «Chiedi all'agente»; al click si va alla chat che ha
prodotto l'artefatto (o a una nuova dell'agente attivo) con il **composer precompilato**: il
testo si vede, si corregge, e **non parte da solo** (stesso canale di «Modifica in chat», senza
`send`). Il messaggio è: istruzione, la citazione in blocco `>`, poi il contesto minimo —
`Artefatto: <titolo> — <path>` e `Sezione: <heading più vicino>`. V1: la citazione è **testo**,
non un puntatore al file: se il documento viene riscritto, la citazione resta quello che era.
Non vale per la chat (il testo è già nella conversazione) né per le pagine HTML (stanno in un
`iframe` sandbox: la selezione non si legge da fuori).
