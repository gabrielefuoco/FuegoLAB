# Ticket T03 · Motore colore: 10 sfondi, accento a tinta, raggi 2/4/5/8

**Fase**: 1 · **Stato**: fatto — `444a061` · **Chi**: pi
**Dipende da**: T01 · **Decisioni**: D3, D4, D6, D8

## Obiettivo

Sostituire in `tokens.css` i due temi fissi e i 6 accenti con un **motore puro** che, dato
`{ bgStop ∈ 0..9, hue ∈ 0..359, mono: boolean }`, produce tutti i token semantici; e portare i raggi
a 2/4/5/8. Il motore è puro e testato; il DOM lo consuma in T04.

## Perimetro file

`web/src/core/theme/tokens.css`, nuovo `web/src/core/theme/appearance.ts` (il motore),
`web/src/core/theme/__tests__/contrast.test.ts`, `web/src/core/theme/__tests__/appearance.test.ts`,
`web/src/core/theme/index.ts`. Non toccare `ThemeProvider.tsx` (è T04) né componenti.

## Passi

1. `appearance.ts`:
   - `BG_STOPS`: i 10 stop di D3 con nome, hex, èScuro; `surfaceTokens(stop)` → `{ bgOuter, bg,
     surface, elevated, border, borderSubtle, borderStrong, text, textSecondary, textMuted, inkBg,
     inkFg, success, shadowSoft, shadowLift, shadowSheet, isDark, label }`. I valori del lato chiaro
     e scuro sono quelli del prototipo/D3, ma **ogni numero documentato**.
   - `accentTokens(hue, surf)`: miscela con lo sfondo (D4): `softer` = mix 5%, `soft` = mix 10%,
     `border` = mix 26%; base `hsl(hue + deltaTinta, s + deltaSat, l + deltaLum)` con i delta di D4
     secondo sfondo (caldo/freddo/scuro); `accent-ink` scelto per contrasto ≥ 4.5:1 su `bg`;
     `accent-on` bianco o ink scuro per contrasto ≥ 4.5:1 sull'accent; `mono` → inchiostro.
   - Funzioni pure: `mix`, `hslToHex`, `relativeLuminance`, `contrastRatio` (in `appearance.ts` o
     `color.ts`).
2. `tokens.css`: sostituisci i blocchi `:root`/`[data-theme="light"]`/`[data-accent=…]` con i token
   statici (spaziatura, movimento, raggi, tipografia che vengono da `@theme`) e **il set di variabili
   che il motore scrive inline Via JS** (T04). I raggi diventano: `rounded-badge` 2, `rounded-control`
   4, `rounded-card` 5, `rounded-panel` 8, `rounded-sheet` 8; **rimuovi** `rounded-pill` e
   `rounded-composer`. In questa fase puoi lasciare gli alias deprecati (`--radius-pill: 4px`
   ecc.) solo se serve a non rompere i componenti — ma T06+ migrano i nomi: metti un commento
   `@deprecated` e un TODO con il ticket.
3. Test `contrast.test.ts` (D10): 360 tinte × 2 polarità × 10 sfondi → `accent-ink` ≥ 4.5:1 su bg,
   `accent-on` ≥ 4.5:1 su accent, `text-primary` ≥ 7:1, `text-secondary` ≥ 4.5:1. Se un caso non sta
   nella soglia, correggi il clamp della funzione, non il test.
4. `appearance.test.ts`: stop nominali → hex; `mix`; `mono` = inchiostro su entrambe le polarità.
5. `index.ts`: esporta il motore.

## Criterio di accettazione

- `bun test web/src/core/theme` verde (inclusi i ~7300 casi di contrasto: < 2 s).
- `bun run typecheck`, `bun run build:web` verdi.
- `rg "data-accent" web/src/core/theme` → zero (il meccanismo è morto).
- Nessun valore esadecimale «inventato» fuori da `appearance.ts`: i componenti leggono variabili.
