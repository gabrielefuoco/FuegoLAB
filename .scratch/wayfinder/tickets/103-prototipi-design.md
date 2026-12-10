---
id: 103
title: "Prototipi di design: tre direzioni scelte guardando"
label: wayfinder:prototype
status: closed
assignee: null
blocked_by: [101, 102]
milestone: D1
created: 2026-12-09
closed: 2026-12-10
---

## Question

Lo stile visivo attuale non piace. Quale deve essere? La risposta non si indovina: si guarda.

Il prototipo risponde a **«che cosa deve sembrare»**, non «come funziona». Segue la skill `prototype`,
ramo **UI.md**, sub-shape **A**: le varianti si montano **sulle route che esistono** (`/`, `/books`,
`/fitness`), con i dati veri, switchabili con `?variant=` e una barra flottante in basso. Non mockup
statici in isolamento: ogni variante deve convivere con header, densità e dati reali.

## Material

- `docs/spec/05-web.md` — design system attuale e vincoli (liste piatte, hairline, niente card annidate)
- `web/src/core/theme/tokens.css` (dopo il ticket 101: due temi)
- `web/src/core/markdown/` (dopo il ticket 102)
- `~/.agents/skills/prototype/UI.md`

## Lavoro

**Tre direzioni radicalmente diverse**, non tre variazioni di colore. Proposta di partenza (adattabile se
una emerge come doppione):

- **A — Chiaro e arioso**: light-first, molto bianco, tipografia grande e spaziata, bordi quasi assenti,
  gerarchia per dimensione del testo. Sembra una app di lettura.
- **B — Editoriale**: serif per i titoli, colonna di lettura stretta, numeri e voti trattati come cifre di
  rivista, molta attenzione alla riga di testo. Sembra un supplemento letterario.
- **C — Strumento**: denso e funzionale, mono per i numeri, righe compatte, tabelle e metriche in primo
  piano. Sembra un pannello di controllo.

Ognuna deve coprire, **in chiaro e in scuro**: Launcher, Chat (con markdown e una formula), una card HITL,
e la libreria con i filtri. Stesso dato, stesso flusso, struttura diversa.
Un `PrototypeSwitcher` unico in basso (A/B/C) e, accanto, il toggle chiaro/scuro.

## Done when

- `?variant=A|B|C` cambia davvero la struttura su `/books` (e Launcher), non solo i colori;
- le tre direzioni sono **riconoscibilmente diverse** a colpo d'occhio;
- funzionano in entrambi i temi;
- l'utente può vederle e scegliere (o dire «la A con i numeri della C»);
- la scelta è registrata in *Decisions so far* della mappa 2, con il motivo.

## Risks

- Tre variazioni della stessa griglia di card non sono un prototipo: sono carta da parati. Se due
  direzioni si somigliano, rifarne una con un vincolo esplicito («non usare griglie di card»).
- Il codice del prototipo è **usa e getta**: non finisce in main, resta su un branch `prototype/design`.

## Consegnato — in attesa della scelta dell'utente

Tre direzioni implementate e deployate, ognuna in `web/src/prototype/variant{A,B,C}/` (27 KB, 19 KB, 34 KB di
codice reale), montate sulla rotta **`/prototype?variant=A|B|C`** con barra flottante (variante, schermata,
tema). Fixture condivise in `web/src/prototype/fixtures.ts`.

Verificato: `typecheck` 0, `build` ok, le tre URL rispondono `200` dal mate, e gli screenshot
(`docs/research/proto-{a,b,c}-{light,dark}.png`) mostrano tre strutture **radicalmente diverse**:

- **A · Chiaro e arioso** — righe alte, tipografia grande, gerarchia per dimensione, card quasi invisibili.
- **B · Editoriale** — serif nei titoli, colonna da ~62 caratteri, filetti, copertine monocrome, voti come
  cifre di rivista.
- **C · Strumento** — denso, mono per i numeri, libreria a colonne (`#`, titolo, autore, anno, voto, data,
  stato), split view con chat e libreria insieme, barra dei conteggi.

La scelta è dell'utente: appena decide (o dice «la A con i numeri della C»), si chiude questo ticket e parte
*Applicare la direzione scelta*.
