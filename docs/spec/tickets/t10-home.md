# Ticket T10 · Home (Launcher) v2

**Fase**: 3 · **Stato**: fatto — `2df6978` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T04 (`useAppearance`), T07 (primitivi), T09 (pin, categorie, chat recenti, status) · **Decisioni**: D5, D9, D11, D20

## Obiettivo

Rifare `LauncherPage` secondo D11: banner «Ultimo completato», **Fissati 2×2** (app), **Chat recenti**
cross-app, **directory app** con `UnderlineTabs` di categoria e micro-stati; header con icone nude;
ingranaggio → Impostazioni (dove vive l'Aspetto, T05). Derivazione desktop compresa (D20).

## Perimetro file

`web/src/core/launcher/LauncherPage.tsx`, eventuali nuovi componenti sotto `web/src/core/launcher/`
(`HomeBanner.tsx`, `RecentChats.tsx`, `PinnedAppsGrid.tsx`, `AppsDirectory.tsx`), i test
`web/src/core/launcher/__tests__/launcherPage.test.tsx`, `web/src/core/i18n/strings.it.ts`.
NON toccare `NotificationsPopup.tsx` (T11), `theme/AppearancePanel` (T05), server.

## Struttura (telefono, poi desktop)

1. **Header** (52 px): marchio + «FuegoLAB» a sinistra; a destra ricerca/comandi, campana con pallino
   non letti, ingranaggio — tutti `IconButton variant="bare"` (D8), **nessun riquadro**.
   Su `sm+` la ricerca mostra etichetta + scorciatoia come oggi.
2. **Saluto**: kicker `text-data` con la data (`LUN 21 DIC 2026`) + `h1` `text-display`
   («Ciao, Gabriele» o «Home»); il sottotitolo attuale si toglie dalla Home.
3. **Banner «Ultimo completato»** (D11): l'ultima **notifica non letta di completamento**
   (artefatto salvato, run di routine finito: usa i tipi esistenti dell'inbox; se il tipo non basta,
   fermati e chiedi). Barra compatta: `rounded-control`, `bg` = `--accent-softer`, bordo sinistro
   accent 2 px, kicker `text-data` «ULTIMO COMPLETATO», testo `text-body`, `Apri →` (link
   della notifica) e `×` (segna letta → sparisce e resta letto in inbox). Se non ce n'è: niente.
4. **Fissati · N** (titolo sezione `text-data` maiuscolo + azione di testo «Modifica»/«Fine»): griglia
   2 colonne di `AppTile`; in modalità modifica ogni tile mostra la `×` (toggle pin). Vuoto → riquadro
   tratteggiato con la frase «Nessuna app fissata: usa il pin nella lista qui sotto». Desktop: 4
   colonne.
5. **Chat recenti** (titolo + «Tutte»/«Meno»): 4 righe piatte con hairline (`AppRow`-like: pallino
   accent se è la chat in corso, titolo `text-body font-medium` troncato, ora `text-data`,
   sottoriga `icona app · titolo preview`); «Tutte» espande **in linea** fino a 10. Click → naviga
   alla chat nella sua app/istanza (`/<app>/<istanza>/chat/<id>`).
6. **App · N** (directory): `UnderlineTabs` categorie (Tutti, Quotidiano, Conoscenza, Vita,
   Strumenti) con conteggi; righe piatte `AppRow` (icona nuda, nome, `status`, pin a destra
   `aria-pressed`). Pin e tile sono sincronizzati (stesso hook `usePinnedApps`).
7. Il dialog dell'ingranaggio: solo profilo + voce «Aspetto» (apre il pannello T05) + Esci. Nessun
   modo tema né swatch (rimossi in T05; qui non reintrodurli).

## Criterio di accettazione

- Test di `LauncherPage`: banner (presenza, `×` chiama mark-read, `Apri` naviga), pin/unpin da
  entrambi i punti, «Tutte» espande a 10, filtro categoria, stato vuoto.
- `bun run typecheck`, `bun test`, `bun run build:web`, `bun run ui:check` (vista `phone` e `desktop`)
  verdi; nessuna violazione `famiglia`.
- Nessuna icona dentro un riquadro nell'header; nessun `text-[Npx]`/`rounded-[Npx]`.
- Su 390 px e su 1360 px: niente overflow orizzontale, colonne 2×2 → 4 su desktop.
