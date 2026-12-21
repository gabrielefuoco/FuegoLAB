# Ticket T07 · Primitivi UI: `UnderlineTabs`, icona nuda, `ActionCard`, tile/riga app

**Fase**: 2 · **Stato**: fatto — `94644a4` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T02 (ruoli), T03 (token e raggi) · **Decisioni**: D5, D6, D7, D8

## Obiettivo

I mattoni che le schermate delle fasi 3–4 useranno. Niente schermate qui: solo `core/ui`, con test.

## Perimetro file

`web/src/core/ui/UnderlineTabs.tsx` (nuovo), `IconButton.tsx`, `Chip.tsx`, `ListRow.tsx`
(`ActionCard.tsx`, `AppTile.tsx`, `AppRow.tsx` nuovi), `SegmentedControl.tsx` (solo token/raggi),
`PhotoViewer.tsx`/`Stepper.tsx`/`SearchField.tsx`/`SectionHeader.tsx` se citano `rounded-pill`
o `rounded-composer` (migra i nomi), `web/src/core/ui/index.ts`, `web/src/core/ui/__tests__/*`,
`web/src/core/i18n/strings.it.ts` se servono chiavi.

## Passi

1. **`UnderlineTabs`** (D7): prop `items: { id, label, count?, icon? }[]`, `value`, `onChange`,
   `ariaLabel`, `semantics="tabs"` di default. Stile: testo `text-body`/`text-meta`, attivo in
   `text-primary` + sottolineatura `--accent` 2px, inattivo `text-muted`; conteggio in `text-data`
   (`mono`); scroll orizzontale senza scrollbar visibile (`scroll-slim` o `scrollbar-width: none`);
   tastiera (frecce, Home/Fine) e `aria-selected`. Bersaglio ≥ 44 px in altezza.
2. **`IconButton` nudo**: nuova variante `variant="bare"` (nessuna superficie né ombra, colore
   `--text-secondary`, hover `--bg-elevated`/`--text-primary`), area 44×44 con icona 1.5 px (usa le
   lucide esistenti con `strokeWidth={1.5}`: se serve un wrapper `Icon` che lo imposta di default,
   mettilo in `core/ui`). `surface` resta per i casi in cui un bottone-icona è un oggetto (toolbar
   mobile), ma l'header della Home (T10) usa `bare`.
3. **`ActionCard`** (D5, elenco chiuso): `title`, `meta?`, `ctaLabel`, `onClick`, `icon?`, `tone?`;
   `rounded-control bg-surface border border-accent-border` con barra sinistra accent 2 px, ombra
   `shadow-card`; è un `<button>`. Sarà usato da HITL fuori bolla e dalle Action Card in chat (T12).
4. **`AppTile`** (Home, Fissati): `name`, `status?`, `icon`, `badge?`, `live?`, `onClick`,
   `editMode?` (mostra la `×` per togliere il pin), `pinned?`. `rounded-card bg-surface border
   border-subtle shadow-card`, icona nuda `text-secondary` (accent se `live`), badge `text-data`.
5. **`AppRow`** (directory): riga piatta hairline con icona nuda, nome `text-body font-medium`,
   `status` `text-meta`, pulsante pin a destra (`aria-pressed`), area 44.
6. **`ListRow`**: verifica che sia già piatto (hairline, niente ombra); se ha superfici, togli.
   Migra `rounded-pill` → `rounded-control` e `rounded-composer` → `rounded-card` nei primitivi.
7. Test di ognuno: resa, ruoli ARIA, tastiera, reach 44, classi di raggio corrette (no pill).

## Criterio di accettazione

- `bun test web/src/core/ui`, `bun run typecheck`, `bun run build:web` verdi.
- `staticRules.test.ts` verde (nessun valore arbitrario nuovo).
- `rg "rounded-pill|rounded-composer" web/src/core/ui` → zero.
- Nessun componente nuovo duplica un ruolo esistente (D7: `UnderlineTabs` filtra/naviga,
  `SegmentedControl` cambia un valore).
- Un test di visual regression non è richiesto; uno screenshot in `.scratch/` sì, se aiuta la revisione.
