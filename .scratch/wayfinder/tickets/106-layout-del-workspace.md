---
id: 106
title: "Layout del workspace: dare il centro alla chat, laterale a scomparsa"
label: wayfinder:prototype
status: closed
assignee: null
blocked_by: [101, 102]
milestone: D1
created: 2026-12-10
closed: 2026-12-10
---

## Question

Su desktop, chat e libreria affiancate **confondono**: non si capisce quale delle due è il centro. Ma la
soluzione non può essere unica: alcuni agenti beneficiano di una visione rigida con entrambe visibili,
per Libri la chat deve poter prendere il centro e la parte laterale deve **arretrare, chiusa**.

Qual è il modello di layout? E deve essere **dichiarabile per app** (e in prospettiva per agente), non
deciso una volta per tutte.

## Material

- Prototipi esistenti: `web/src/prototype/variantA1/`, `variantA2/` (stili approvati) e `variantA3/`
  (struttura a pillole approvata, **colori scartati**)
- `web/src/prototype/PrototypeRoute.tsx` — gli assi `style` e `layout`
- `docs/research/proto-a{1,2,3}-report.md`

## Lavoro

Tre shell, ognuna una risposta diversa, montate su `/prototype?layout=…`:

- **focus** — chat a tutta larghezza; libreria in pannello laterale che si apre su richiesta (pulsante,
  `L`, `Esc`, click fuori) e **restringe** la chat invece di coprirla; si apre da sola dopo una conferma.
- **rail** — striscia verticale discreta sempre presente (48–56 px) con le icone; si espande a ~380 px al
  click, si richiude al secondo click. Sempre a un tap, mai invadente.
- **tabs** — una sola vista alla volta anche su desktop, segmented nell'header. Zero affiancamento, zero
  confusione; si perde la simultaneità.

Tutte: chat come colonna di lettura sensata (~72ch) quando è sola, mobile invariato (chat o libreria, tab in
basso), pillole morbide dalla A3 con i colori di A1/A2.

## Done when

- le tre shell sono visibili e switchabili con la barra del prototipo, in chiaro e in scuro;
- ognuna mostra i tre stati che contano: laterale **chiuso**, **aperto**, e cosa succede quando arriva una
  card HITL;
- l'utente sceglie la shell (o dice «focus, ma con la striscia sempre visibile»);
- la scelta è registrata in *Decisions so far* **con la regola per-app**: quale layout di default per
  Libri, quale per Fitness, e come un'app lo dichiara nel manifest.

## Risks

- Un pannello che si apre da solo è meraviglioso o insopportabile: va deciso *quando*, non solo *se*.
- Se il layout è per-app, il manifest deve dichiararlo e il Core deve rispettarlo: altrimenti ogni app
  reinventa il proprio.

## Resolution (2026-12-10)

Scelto **focus** per Libri (chat al centro, libreria chiusa), con **barra A2.2c** e **pannello trascinabile
A2.2b**: 360–820 px, larghezza ricordata per app, maniglia sul bordo sinistro, frecce/Home/End da tastiera.

**Soglia**: `min(760 px, 55% dello spazio)` → la chat sparisce e la libreria va a tutto schermo; con isteresi
di 40 px per evitare sfarfallii; tornando sotto, la chat riappare. Il controllo (segmented, maniglia, `Esc`)
resta sempre raggiungibile, quindi non ci si chiude fuori.

**Flessibilità per app**: `FrontendAppManifest.workspaceLayout` — Libri `focus`, Fitness `split`. I tre layout
sono implementati una volta sola nel Core.
