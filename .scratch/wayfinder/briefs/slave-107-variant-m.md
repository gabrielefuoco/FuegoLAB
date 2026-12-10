Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
Costruire **un quarto stile** accanto ad A1 e A2: il **mix richiesto dal committente** — la **struttura
della A3** (capsule, pillole, cerchi) con i **colori della A2** (carta morbida, tinte calde tenui), con
l'**accento ben visibile**.

La A3 è stata scartata **per i colori**, non per la forma: «mi piace l'uso delle pillole morbide». La A2 ha i
colori approvati. Il tuo lavoro è fonderle senza che diventi un ibrido confuso.

PERIMETRO
Scrivi **solo** in `web/src/prototype/variantM/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`, né
`variantA1/`, `variantA2/`, `variantA3/`, `shells/`. Lavori in parallelo con altri tre slave.

INTERFACCIA (fissa)
`web/src/prototype/variantM/index.tsx` deve esportare:

```tsx
export interface VariantProps { theme: "light" | "dark" }
export function VariantLauncher(props: VariantProps): JSX.Element
export function VariantBooks(props: VariantProps): JSX.Element
```

ESISTE GIÀ
- `web/src/prototype/fixtures.ts` — dati (10 libri, messaggi, markdown con tabella e formula, card HITL).
- `web/src/prototype/variantA3/` — **la struttura da prendere**: righe-capsula, voto in cerchio, chip e
  bottoni a pillola, stepper a capsula. Guarda anche `tokens.css` lì dentro per i raggi.
- `web/src/prototype/variantA2/` — **i colori da prendere**: `soft-paper.css` con canvas crema, carta bianca,
  ombre cortissime colorate. I nomi delle variabili sono prefissati `--a2-*`: riusali o rimappali.
- `web/src/core/markdown/` — il componente `<Markdown>` per la risposta dell'agente.

COSA LEGGERE PRIMA
1. `~/.agents/skills/prototype/SKILL.md` e `UI.md`.
2. `.scratch/wayfinder/tickets/103-prototipi-design.md`, sezione finale (le direzioni e gli esiti).
3. `docs/research/proto-a3-report.md` e `proto-a2-report.md` — cosa hanno fatto e con quali valori.
4. `web/src/core/theme/tokens.css` — i token dei due temi.

IL MIX — regole precise
- **Forme da A3**: raggio pieno o 24 px su righe-libreria, chip e bottoni a pillola, voto in un **cerchio
  tinto**, stepper a capsula, avatar-copertina con angoli pieni. La libreria è una **lista di capsule**
  separate da 6–8 px di spazio, non una griglia di card.
- **Colori da A2**: canvas crema chiarissimo, superfici quasi bianche, ombre corte colorate (mai nere),
  hairline solo dove serve un confine netto. In scuro: tinte scure calde, stesse forme.
- **Accento visibile — requisito esplicito del committente**: l'accento del tema deve **leggersi** su bottoni
  primari, chip attivo, badge di stato e focus ring. Verifica il contrasto della coppia `accent` su
  `accent-fg` e dell'accento sul canvas; scrivi i valori nel report. Se l'accento si perde tra le tinte
  pastello, **alza la saturazione solo dove serve** (elementi attivi), non su tutto.
- Le tinte pastello si usano **solo come sfondi** (capsule, badge, cerchi del voto), **mai come testo**.

RESPONSIVITÀ (vincolo, non rifinitura)
- **<768 px**: una colonna (chat **oppure** libreria), tab in basso.
- **≥1024 px**: split view chat ~45% / libreria ~55% — **lo spazio in larghezza va usato**, non una colonna
  stretta centrata. (Il modello di layout alternativo è un altro ticket: qui serve il confronto con A1/A2,
  quindi split.)
- Launcher: una colonna su telefono, 2–3 colonne su desktop.

VERIFICA (obbligatoria)
- `bun run typecheck` → exit 0; `bun --cwd web run build` → ok.
- Screenshot in `docs/research/proto-m-{mobile,desktop}-{light,dark}.png` a 390×844 e 1280×900, via
  Playwright, su `/prototype?...` — nota: la rotta usa `style=A2` come default; per vedere la tua variante
  aggiungi il tuo stile al selettore **non lo puoi fare**: chiedi al master, oppure genera gli screenshot
  montando il tuo componente in un file di prova temporaneo (es. `variantM/__preview.tsx` con una rotta
  locale) e **dillo nel report**. Il master aggancia il selettore.
- Nel report: valori dei raggi, livelli di tinta con esadecimali, misure di contrasto dell'accento.

OUTPUT
`docs/research/proto-m-report.md` (max ~40 righe): cosa hai preso da A3 e cosa da A2, come hai tenuto
visibile l'accento (con i numeri), gli screenshot, e cosa serve per montarlo nel selettore.
Ultima riga: `REPORT: proto-m — <una riga>`, poi stampa solo quella.
