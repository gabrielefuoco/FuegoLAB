# Ticket T05 · Pannello Aspetto (UI)

**Fase**: 1 · **Stato**: fatto — `49e6585` · **Chi**: ui (gemini-helium medium)
**Dipende da**: T03 (motore), T04 (`useAppearance`) · **Decisioni**: D3, D4, D9

## Obiettivo

Il pannello **Aspetto** (D9): due cursori (sfondo a 10 posizioni, tinta 0–360), interruttore
Mono/Inchiostro, interruttore «Segui il sistema», striscia dei 5 toni, anteprima live, Reset.
Si apre **solo da Impostazioni**; niente icona nell'header della Home.

## Perimetro file

Nuovo `web/src/core/theme/AppearancePanel.tsx` (+ test), `web/src/core/layout/SettingsDialog.tsx`
(la riga «Aspetto» apre il pannello), `web/src/core/launcher/LauncherPage.tsx` **solo** per togliere
i 3 modi e i 6 swatch dal dialog dell'ingranaggio e tenere la voce «Aspetto», `web/src/core/ui/ResponsiveSheet.tsx`
(se serve un'opzione), `web/src/core/i18n/strings.it.ts`, `web/src/core/theme/tokens.css` (classi del
cursore `range` se servono — senza valori arbitrari fuori dai token).

Contratto già deciso: `useAppearance()` da `@/core/theme` (T04) con
`{ appearance, setBgStop, setHue, setMono, setSystemOn, reset }`. Se al momento dello spawn T04 non è
ancora integrato, scrivi contro quella firma e usa un import da `@/core/theme` (lo stub non va
committato: se il merge non è ancora arrivato, fermati e chiedi — `slaves ask`).

## Passi

1. `AppearancePanel` dentro `ResponsiveSheet` (bottom sheet su telefono, pannello destro su desktop):
   - **Sfondo**: cursore `min=0 max=9 step=1` con 10 tacche nominate (Alabastro … Nero profondo);
     readout `text-data` accanto al nome; il salto di polarità a metà corsa è visibile (tacca + cambi
     di tono del binario).
   - **Accento**: cursore `min=0 max=360 step=1`; binario a spettro (gradiente CSS con le stesse
     regole di saturazione/luminosità del motore o un gradiente fisso documentato); readout
     `text-data` con grado e hex; toggle **Mono / Inchiostro**.
   - **Segui il sistema**: switch (`@radix-ui/react-switch` già in deps) collegato a `setSystemOn`;
     quando acceso, mostra che ricorda due posizioni (chiara e scura) — cursore dello sfondo agisce
     sulla metà corrente.
   - **Striscia toni**: 5 campioni (`softer`, `soft`, `border`, `accent`, `ink`) con etichetta `text-micro`.
   - **Anteprima**: riga con badge (`accent-soft`/`accent-ink`), bottone secondario e bottone primario
     (accent pieno con `accent-on`).
   - **Reset** (azione di testo nella testata del foglio) → `reset()` con toast.
   - Durante il drag: il backdrop del foglio diventa quasi trasparente (come il prototipo) per far
     vedere l'app sotto; al rilascio torna.
2. **Ingressi**: la riga «Aspetto» in `SettingsDialog` apre il foglio; il dialog dell'ingranaggio in
   `LauncherPage` non ha più modo tema né swatch ma una voce «Aspetto» che apre lo stesso pannello
   (e il profilo/Esci come oggi).
3. Tutta la copy nuova in `strings.it.ts`, italiano, seconda persona, verbo all'azione. Nomi dei 10
   sfondi come in D3 (possono stare in i18n o in `appearance.ts`: una sola fonte).
4. Accessibilità: `aria-label` sui cursori con valore corrente (come fa il pattern esistente),
   tastiera (frecce), focus visibile, bersagli ≥ 44 px.
5. Test: `AppearancePanel.test.tsx` (cambio sfondo/tinta chiama i setter; reset; systemOn mostra il
   sotto-controllo; rotella tastiera).

## Criterio di accettazione

- `bun test` (nuovi test inclusi), `bun run typecheck`, `bun run build:web` verdi.
- Nessun `text-[Npx]`, nessun `rounded-[Npx]`, nessun `bg-[var(--…)]` arbitrario (D10).
- Sullo schermo non compaiono i 6 nomi Vecchi («Fuego», «Verde», …) né i 3 modi «Sistema/Chiaro/Scuro».
- Da Impostazioni si arriva al pannello; dall'header della Home nessuna icona nuova.
