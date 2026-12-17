# Mappa 7 — Studio: l'Insegnante è una skill, le lezioni sono artefatti

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `202`–`207`

Nasce dal brainstorming del 2026-12-16 e si è **rimpiccolita** nel grilling del 2026-12-16: il
meccanismo di resa è quello deciso per la Briefing (markdown ricco + artefatti come documenti), quindi
Studio non ha dominio proprio. È una **skill** e un agente; l'unica cosa nuova che porta è la
**disciplina degli artefatti** (frontmatter, cartelle, filtri), che vale per tutte le app.

## Destination

Studio è un **plugin minimale**: un agente (l'**Insegnante**), **zero tabelle, zero pannello, zero
rotte**, e la sua **skill** nel workspace. Le fonti che carichi finiscono in una cartella, l'agente
le legge e le organizza, e scrive le **lezioni come artefatti** (file markdown con il frontmatter di
proprietà, in una cartella per obiettivo). Nella superficie **Artefatti** — raggruppata per cartella
e filtrabile per proprietà — le leggi; selezioni un pezzo e chiedi «spiega all'agente». Il sito
code-teacher resta dov'è (l'export statico è fuori scope in v1).

## Notes

- **Core ↔ plugin**: **tutto** lo strato (renderer, artefatti con frontmatter, selezione→chat,
  istanze) è Core/condiviso; il plugin Studio è la prova del confine: **zero tabelle, zero pannello,
  zero rotte** — un agente e una skill.
- **Da dove viene**: `C:/Users/gabri/APP/code-teacher` — `data/lessons/**/*.md` (sezioni `NN-slug`,
  ordine per prefisso, `# Titolo` come prima riga), `AGENT.md` (regole di scrittura del sito),
  `tools/render.js` (markdown-it + callout), `data/vendor/mermaid.min.js`. Le regole di `AGENT.md`
  si distillano nella skill dell'Insegnante.
- **Le fondamenta che già ci sono**: il **renderer ricco condiviso** (181), gli **artefatti come
  documenti** con `save_artifact` (182–183), le **istanze** (170–171). Studio non aggiunge nulla a
  questo strato: lo usa.
- **La cosa nuova che si porta dietro (per tutte le app)**: gli **artefatti con il frontmatter**
  (proprietà `title`, `date`, `tags`, `status`, `order`; l'agente le scrive, il Core le legge),
  cartelle per obiettivo, superficie raggruppata e filtrabile — 202 — e la **selezione** di un
  pezzo di artefatto che manda in chat la citazione col contesto (203).
- **Un fatto che il parsing delle fonti deve tenere presente**: il lettore del Core **non legge i
  PDF** (li elenca fra i non leggibili): `read` fa testo e immagini, per i PDF serve `bash` nel
  sandbox (`pdftotext`/`pypdf`) — la skill lo dice.
- **Dipende da**: 170, 171 (istanze), 181, 182, 183 (renderer, artefatti, superficie).
- **Skill da consultare**: `domain-modeling` (fatto), `ponytail`.

## Decisions so far

Dal grilling del 2026-12-16:

- [Artefatti con frontmatter](tickets/202-frontmatter-artefatti-filtri.md) — **chiuso il 2026-12-17**
  (`b2177b8`): proprietà YAML scritte dall'agente, lette dal Core; cartelle per obiettivo;
  superficie raggruppata e filtrabile.
- [Selezione → «chiedi all'agente»](tickets/203-selezione-chiedi-agente.md) — **chiuso il
  2026-12-17** (`b2177b8`): funzione del renderer condiviso: da un pezzo selezionato in un
  artefatto, in chat la citazione col contesto.
- [La skill condivisa sugli artefatti](tickets/204-skill-artefatti.md) — **chiuso il 2026-12-17**
  (`3d42f52`): la convenzione (cartella, nomi, frontmatter, save_artifact) in una skill a
  divulgazione progressiva, più due righe nel system prompt.
- [Il plugin minimale Studio](tickets/205-plugin-studio.md) — **chiuso il 2026-12-17** (`37f3e3a`):
  agente Insegnante, la sua skill, nessuna tabella, nessun pannello; istanza di default «Studio».
- [Import del corpus code-teacher](tickets/206-import-corpus-code-teacher.md) — **chiuso il
  2026-12-17** (`a39ef25`): `data/lessons/**/*.md` → artefatti in `studio/<materia>/` con
  frontmatter; il sito statico non si tocca.
- [Studio end-to-end e documentazione](tickets/207-studio-e2e-docs.md) — **chiuso il 2026-12-17**
  (`5cd1c68`): fonte caricata → lezione → artefatto con proprietà → selezione → chat; e i docs.

Risolte nel giro corto (2026-12-16):

- **`status` lo cambia l'agente**, chiedendolo in chat: l'Insegnante scrive `status: bozza` di
  default, si pubblica chiedendolo; nessun editor di proprietà in UI in v1. Le bozze si vedono come
  le altre, con l'etichetta e un filtro → 202, 205.
- **Le fonti si caricano in `inbox/`** (la cartella standard dei file dell'utente) e l'Insegnante
  tiene l'indice `fonti.md` nella cartella della materia (nome, tipo, cosa ne ha tratto, letto sì/no)
  → 205.

Decisioni prese senza ticket, sempre nel grilling del 2026-12-16:

- **Studio è un plugin minimale (agente + skill)** — non un'app con tabelle, viste o carte: il
  rendering è quello della Briefing, la superficie è la stessa.
- **Le lezioni sono artefatti** (file markdown), non righe in tabella.
- **Il frontmatter** è la fonte delle proprietà; **l'agente lo scrive nel file**, il Core lo legge.
- **Cartelle per obiettivo** (raggruppano) **+ frontmatter** (filtra, ordina) — la superficie
  Artefatti raggruppa per cartella e filtra per proprietà.
- **«Spiega» da una selezione** è una funzione del renderer condiviso, non di Studio.
- **Niente sito pubblico** in v1: code-teacher resta dov'è; l'export è fuori scope.
- **Import del corpus esistente** una volta.

## Not yet specified

<!-- vuota: nebbia chiusa il 2026-12-17, le voci sono in Out of scope -->

## Out of scope

- **Un'app per ogni materia** (una per il codice, una per l'università): Studio è una app sola.
- **Video-corso / player**: le lezioni sono testo.
- **Il sito pubblico / l'export statico di code-teacher**: resta dov'è; in v1 non si genera.
- **Cambiare il formato di lezione** (si resta su markdown + callout + widget): non si inventa un DSL.
- **Moderazione o marketplace di lezioni altrui**: il corpus è personale.

- **Nebbia chiusa il 2026-12-17** (deciso: queste voci non si fanno; restano qui per memoria).
- **Le carte / il ripasso a intervalli**: con Studio ridotto a skill + artefatti, l'idea delle carte
  (`anki-generator`) resta un possibile allargamento — si apre quando la lezione si legge davvero.
- **Le altre proprietà di dominio** (es. `materia`, `fonte`) sono ridecise dall'app o dalla skill: si
  vedrà scrivendo la skill dell'Insegnante.
- **Cosa succede quando l'agente riscrive una lezione**: la citazione di una selezione vecchia non
  regge più. V1: la citazione è testo, non un puntatore — si vedrà se basta.
