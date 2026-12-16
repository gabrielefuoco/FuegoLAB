# Mappa 7 — Studio: code-teacher generalizzato, l'agente che insegna dentro le lezioni

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `202+`

Nasce dal brainstorming del 2026-12-16. Quarta per priorità: l'unica dove dati e UI esistono già
(code-teacher), e il posto dove il markdown ricco si vede.

## Destination

L'engine di **code-teacher** diventa l'app **Studio** di FuegoLAB: una libreria di lezioni in
markdown (sezioni `NN-slug`, callout, mermaid, KaTeX) che l'**Insegnante** scrive e corregge
direttamente nell'interfaccia; si **sottolinea** un paragrafo e la spiegazione arriva ancorata lì (con
la possibilità di riparare la lezione); le sottolineature si accumulano in una **coda di ripasso** e
diventano carte; un secondo agente, l'**Interrogatore**, ti esamina. Il motore è già agnostico
rispetto alla materia: "code" è solo il primo corpus.

## Notes

- **Da dove viene**: `C:/Users/gabri/APP/code-teacher` — sito statico: `data/lessons/**/*.md`,
  `AGENT.md` (le regole di scrittura), `tools/render.js` (markdown-it + callout), `app.js` (router
  hash, barra laterale), `data/vendor/mermaid.min.js` self-hosted, `data/vendor/katex`.
- **Cosa si porta**: il formato delle lezioni (sezioni `NN-slug`, ordine per prefisso, `# Titolo`
  come prima riga), i quattro callout (`NOTE`, `TIP`, `WARNING`, `IMPORTANT`), il renderer con
  mermaid lazy, le regole di `AGENT.md` → prompt + tool dell'Insegnante.
- **Cosa si butta/riconsidera**: il build statico come *prodotto* (resta eventualmente come export
  del corpus) e "un sito pubblico": in FuegoLAB il corpus è dell'utente/istanza.
- **Il renderer**: il core ha già `Markdown.tsx` con GFM + KaTeX. Manca **mermaid** (lazy, solo se
  c'è un fence) e **HTML sanificato**; e i widget OpenUI (oggi solo in chat) dentro un documento.
- **I tre gesti**: (1) la lezione appare nella libreria (bozza/pubblicata), la chat è il canale
  laterale; (2) selezione → thread ancorato (quote + offset + lessonId); (3) le sottolineature sono
  la coda di ripasso → carte (`anki-generator`).
- **Dipende da**: markdown ricco nel core; l'istanza d'agente (una materia / un progetto).
- Skill da consultare: `anki-generator` (le carte), `teach` (il mestiere dell'Insegnante),
  `grilling` per dove vivono le lezioni.

## Decisions so far

Presa a monte, in brainstorming (2026-12-16), senza ticket:

- **Studio è code-teacher generalizzato**: il motore non sa nulla della materia, "code" è solo il
  primo corpus.
- **L'Insegnante scrive nella stessa interfaccia** dove si studia: la lezione è il prodotto, non il
  messaggio in chat.
- **Sottolineatura → thread ancorato** e l'agente può correggere la lezione (callout).
- **Sottolineature accumulate → coda di ripasso → carte**, con l'`anki-generator`.
- **Due agenti**: Insegnante (scrive e spiega) e Interrogatore (esamina, genera le carte).
- **I contenuti restano markdown** (il tool `write` dell'agente funziona già, ed è git-abile).

## Not yet specified

<!-- in scope, ma non abbastanza nitido per un ticket -->

- **Dove vivono le lezioni**: file markdown (nel workspace dell'agente) o righe in tabella? I
  metadati (sezione, ordine, letto/non letto, sottolineature) vanno in tabella in ogni caso; il
  contenuto?
- **Il sito pubblico resta?** code-teacher oggi è pubblicato (Cloudflare). In FuegoLAB il corpus è
  personale: l'export statico resta, e con quale comando?
- **Bozza vs pubblicata**: chi decide cosa entra in barra laterale, l'agente o l'utente?
- **Selezione → thread**: come si ancora un thread a un paragrafo (offset nel markdown? id di
  heading? quote e fuzzy match?) e cosa succede alla lezione quando la riscrivi.
- **Le carte**: tabelle proprie (SRS: ripetizione, scadenze) o solo un export verso Anki? La coda di
  ripasso è un oggetto del plugin o una routine che manda un messaggio all'Insegnante?
- **Leggibilità delle lezioni**: il formato di code-teacher è pensato per il web, ma qui la lezione
  sta nel pannello, in ~300px di larghezza: va adattata?
- **Import del corpus attuale**: come si porta dentro `code-teacher/data/lessons` e cosa ne resta
  quando il sito sparisce.

## Out of scope

- **Un'app per ogni materia** (una per il codice, una per l'università): Studio è una app sola.
- **Video-corso / player**: le lezioni sono testo.
- **Moderazione o marketplace di lezioni altrui**: il corpus è personale.
- **Cambiare il formato di lezione** (si resta su markdown + callout): non si inventa un DSL.
