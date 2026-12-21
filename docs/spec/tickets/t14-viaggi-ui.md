# Ticket T14 · Viaggi (UI): timeline dell'itinerario e nuovo `PlacesCarousel`

**Fase**: 4 · **Stato**: fatto — `fd8f3ac` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T07 · **Decisioni**: D5, D16
**Nota**: il lato prompt dell'agente (via chip-giorno, flusso «Menziona in chat») è **T15** (pi):
tu non tocchi `plugins/trips/server/**`.

## Obiettivo

D16 lato UI: (a) `TripsPanel`/`StageCard` diventano una **timeline verticale** (orari `text-data`
allineati, punto + linea, nota di trasferimento fra tappe, chevron `▾` rotante, foto non ripetuta tra
miniatura e galleria); (b) `PlacesCarousel` (widget OpenUI in `core/widgets`) perde chip-giorno e
barra azione, guadagna `Maps ↗` e `Menziona in chat` (precompila l'input della chat, **non invia**).

## Perimetro file

`plugins/trips/web/components/TripsPanel.tsx`, `StageCard.tsx`, `stage-motion.css`, `tripUtils.ts`
(se serve l'ora di fine / durata del trasferimento), `plugins/trips/web/__tests__/tripsView.test.tsx`;
`web/src/core/widgets/PlacesCarousel.tsx` + `__tests__/placesCarousel.test.tsx`;
`web/src/core/chat/` solo se manca un modo pulito per precompilare l'input (cerca
`useTriggerAction`/draft esistente: c'è `askAgent.ts`/`chatDraft.ts`, **usalo** prima di inventare);
`web/src/core/i18n/strings.it.ts`. **Non toccare** `plugins/trips/server/**`, `plugins/trips/types.ts`
(se serve un campo nuovo, chiedi con `slaves ask`).

## Passi

1. **Itinerario**:
   - via la lista di card impilate: `li` con rail a sinistra (ora `text-data`, punto accent con alone
     `accent-soft`, linea hairline verticale fra le tappe), contenuto a destra; nota di trasferimento
     (`12 min a piedi`) in `text-data text-muted` fra una tappa e la successiva quando il dato esiste
     (dove lo prendi? vedi `tripUtils`/DTO; se non c'è, non inventare: solo quando presente).
   - tappa: titolo `text-title`, indirizzo `text-meta`, descrizione `text-meta` (2 righe chiuse);
     chevron `▾` che ruota (non `>`); espansione con lo stesso pattern già in `stage-motion.css`
     (grid-rows 0fr→1fr, opacity, `inert` da chiuso, `prefers-reduced-motion`).
   - galleria espansa: fino a 6 foto, **escludendo la foto usata come miniatura** (dedup per URL fra
     thumbnail e galleria), click → `PhotoViewer`; Maps come link (già c'è: adegua stile: testo
     neutro, icona muted, hover accent).
   - testata: `Vienna` `text-display` + `SegmentedControl` Timeline | Mappa (raggi nuovi), chip-giorno
     con `rounded-control`, attivo in `--accent-soft`/`--accent-ink` (niente pieno).
   - resta tutto il resto: mappa, documenti, collisioni orarie, stati vuoto/caricamento/errore.
2. **`PlacesCarousel`**:
   - via i chip-giorno per card e la barra azione in fondo (via chiavi i18n morte relative a
     `places.daysAria`, `places.addBarText`, `places.askAgent`, `places.footerHint`).
   - ogni card: foto, nome (`text-title`), descrizione, indirizzo, orari; a piè di card due azioni:
     `Maps ↗` (link esterno `https://www.google.com/maps/search/?api=1&query=<nome + indirizzo>`) e
     `Menziona in chat` → scrive nell'input della chat «Aggiungi <nome>, <indirizzo> al giorno __ alle
     __» e mette a fuoco l'input (nessun invio: usa il meccanismo di draft esistente del core; se non
     esiste un modo di scrivere nell'input dalla chat, fermati e chiedi).
   - contenitore edge-to-edge nel flusso della chat come già oggi (niente card esterna), titolo unico.
3. Test: timeline (ordine, orari, trasferimento, dedup galleria, apertura/chiusura, inert),
   carosello (niente chip, due azioni, Maps URL, Menziona scrive nel draft).

## Criterio di accettazione

- `bun run typecheck`, `bun test`, `bun run build:web`, `bun run ui:check` verdi.
- `rg "days"` in `PlacesCarousel.tsx` → solo residui della prop o rimossi del tutto; `places.addStagePrompt`
  rimosso (T15 aggiorna il prompt).
- Nessuna foto ripetuta tra miniatura e galleria espansa.
