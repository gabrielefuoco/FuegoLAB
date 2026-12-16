---
id: 161
title: "Ricette shadcn di base: Select, Dialog/AlertDialog, Input/Label/Switch, fix Toast"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M5
created: 2026-12-16
closed: 2026-12-16
---

## Question

L'analisi del frontend (`.scratch/analisi3/report.md`, Lista 2 #1, #2, #7, #8) ha trovato controlli
fuori tema perché nativi: **7 `<select>` di sistema**, due modali artigianali (`SettingsDialog`,
`LauncherPage`), un `window.confirm()` in `RoutinesPage.tsx:215`, `rounded-md` residui in
`RoutinesPage`, e un `Toast` con difetti puntuali.

Portare in `web/src/core/ui/shadcn/` le prime ricette vere, sui nostri token
(`shadcn-bridge.css`), come già fatto per `dropdown-menu.tsx` (Radix) e `trace.tsx`:

- `select.tsx` (`@radix-ui/react-select`): `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`,
  `SelectItem`; sostituisce tutte le `<select>` native (`RoutinesPage.tsx`, `DietDashboardView.tsx`,
  `LiveWorkoutView.tsx`, `fitnessHitlRenderers.tsx`, `WidgetDevPage.tsx`).
- `dialog.tsx` (`@radix-ui/react-dialog`): `Dialog` con Portal + scroll-lock + focus trap (riusa
  l'angolo/bordo nostri); sostituisce l'overlay artigianale di `SettingsDialog.tsx` e
  `LauncherPage.tsx`. `AlertDialog` (o riuso di `Dialog`) per il `window.confirm()` di
  `RoutinesPage.tsx`.
- `input.tsx` / `label.tsx` / `switch.tsx` (`@radix-ui/react-switch`): campi sui token, e la
  pausa/ripresa routine diventa uno `Switch` (non un `Button` testo).
- `Toast.tsx`: `X` con `.tap-target`, `role="alert"` sugli errori (non `status`), pausa del timer su
  hover/focus.

## Acceptance

- nessun `<select` resta in `web/src/**` o `plugins/*/web/**`; nessun `window.confirm(` nel prodotto;
  nessun `rounded-md` in `RoutinesPage.tsx`;
- le ricette usano **solo** token (`--radius-*`, `bg-surface`, `text-primary`, …), niente colori
  letterali né ombre nuove; nessun `title=` nativo;
- scuro e chiaro corretti (screenshot prima/dopo di `/routines`, impostazioni, launcher, una select
  in fitness);
- da tastiera: `Esc` chiude, il focus torna al trigger, la select si muove con le frecce;
- test: almeno uno per `Select` (cambio valore), uno per `Dialog` (Esc + focus), uno per `Switch`;
- `bun run --cwd web typecheck`, `bun test`, `bun run ui:check --only=geometria`,
  `bun run gate:fourth-app` verdi.

## Risks

- Nuove dipendenze Radix: si aggiungono solo `react-select`, `react-dialog`, `react-switch` (niente
  libreria di form).
- `SettingsDialog` deve restare un `<dialog>` con la stessa testata (`h2` display + sottotitolo):
  cambia l'impalcatura, non il contenuto.

## Resolution

Chiuso il 2026-12-16 in `23c7d70`; deploy su `mate` (`index-Cle8U86Q.js`).
