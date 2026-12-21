# Ticket T08 · `CollectionView`: elenchi con tab, ricerca, Filtri e lista/griglia

**Fase**: 2 · **Stato**: fatto — `94644a4` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T07 (`UnderlineTabs`) · **Decisioni**: D7, D15

## Obiettivo

Il blocco che l'utente ha chiesto di rendere **generalizzabile** (D15): «tab con conteggi + ricerca +
bottone Filtri + toggle lista/griglia». Va in `core/ui` e lo usano Libreria (T13) e, nella parte
tab+ricerca+Filtri, gli Artefatti (T16) e chiunque altro abbia una collezione.

## Perimetro file

`web/src/core/ui/CollectionView.tsx` (nuovo) + `FilterSheet.tsx` (nuovo) + test, `web/src/core/ui/index.ts`,
`web/src/core/i18n/strings.it.ts`. Niente plugin.

## API da offrire (bozza, aggiusta se il codice chiede di meglio)

```ts
interface CollectionViewProps<T> {
  tabs: { id: string; label: string; count?: number }[];
  activeTab: string;
  onTabChange(id: string): void;
  search: { value: string; onChange(v: string): void; placeholder: string };
  filters?: { activeCount: number; groups: FilterGroup[]; onApply(next: Filters): void;
              onReset(): void };           // FilterGroup: { id, label, kind: "chips" | "rating", options: {...}[] }
  viewMode?: { value: "grid" | "list"; onChange(m: "grid" | "list"): void; options?: ("grid"|"list")[] };
  empty?: ReactNode;                            // stato vuoto (con o senza ricerca attiva)
  children: ReactNode;                          // il contenuto (griglia o lista) lo rende il chiamante
  headerActions?: ReactNode;                    // es. icona toggle vista nel header della schermata
}
```

- **Barra**: `UnderlineTabs` (con conteggi) sopra; sotto una riga con `SearchField` a sinistra e
  bottone `Filtri` (icona `sliders` + etichetta, stato `has-active` con pallino/numero) a destra.
  Su desktop resta la stessa (niente colonna filtri separata in questa tornata).
- **`FilterSheet`**: `ResponsiveSheet` con gruppi di chip selezionabili (multi-oppure singola scelta
  secondo `kind`), Reset e Applica; i valori si applicano al rilascio di «Applica» (il chiamante
  filtra i dati). Il conteggio `activeCount` appare sul bottone `Filtri`.
- **Vista**: il chiamante decide come rendere `grid` e `list`; `CollectionView` espone
  `viewMode` e mette l'icona di scambio dove indicato (`headerActions` o un'icona in barra, dietro
  opzione `viewMode.inline`). Default: griglia.
- A11y: `role="tablist"`/`tab`/`tabpanel` coerenti, focus, tastiera; `Filtri` annuncia il numero di
  filtri attivi.

## Criterio di accettazione

- Test in `web/src/core/ui/__tests__/collectionView.test.tsx`: cambio tab, ricerca, apertura Filtri,
  applica/reset, cambio vista, stato vuoto; tastiera.
- `bun run typecheck`, `bun test`, `bun run build:web`, `staticRules` verdi.
- Nessuna conoscenza di libri/artefatti dentro `CollectionView` (zero import da plugin).
