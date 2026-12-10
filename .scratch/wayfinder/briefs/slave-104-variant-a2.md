Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
La direzione **A («Chiaro e arioso») è stata scelta come base**. Il committente ha chiesto **tre nuove
varianti derivate da A**, che giochino *leggermente* su tre parametri: **profondità, rotondezza,
separazione — usando colori tenui**. Il tuo è **una** delle tre: la **A2 · «Carta morbida»**.

Regola ferrea emersa dal giro precedente: **la responsività è un requisito, non un dettaglio**. Le varianti
precedenti si vedevano solo come colonna mobile anche a 1280 px, e questo non è accettabile.

PERIMETRO
Scrivi **solo** in `web/src/prototype/variantA2/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`, le app
vere, né `variantA/`, `variantA2/`, `variantA3/`, `variantB/`. Lavori in parallelo con altri due slave.

INTERFACCIA (fissa: altrimenti non si monta)
`web/src/prototype/variantA2/index.tsx` deve esportare:

```tsx
export interface VariantProps { theme: "light" | "dark" }
export function VariantLauncher(props: VariantProps): JSX.Element
export function VariantBooks(props: VariantProps): JSX.Element
```

ESISTE GIÀ (usalo, non riscriverlo)
- `web/src/prototype/PrototypeRoute.tsx` — la rotta `/prototype?variant=A2`, la barra flottante e il toggle
  chiaro/scuro. Non la tocchi.
- `web/src/prototype/fixtures.ts` — i dati finti: 10 libri (titoli lunghi, voti misti, due senza copertina),
  messaggio utente, markdown dell'assistente (elenco + tabella + formula), card HITL. **Usa questi.**
- `web/src/prototype/variantA2/index.tsx` — stub con l'interfaccia: **sostituiscilo**.
- `web/src/prototype/variantA/` — la direzione di partenza: **leggila** per capire il carattere da
  proseguire (aria, tipografia grande, gerarchia per dimensione del testo).

COSA LEGGERE PRIMA
1. `~/.agents/skills/prototype/SKILL.md` e `UI.md`.
2. `.scratch/wayfinder/tickets/103-prototipi-design.md` (e la sua sezione finale).
3. `docs/research/readability-report.md` — token dei due temi e componente `<Markdown>`.
4. `web/src/core/theme/tokens.css` — i token. Puoi aggiungere **variabili locali al tuo file** (es.
   `--a1-tinta`), ma i colori di base restano del tema.
5. `web/src/core/i18n/strings.it.ts` — le stringhe sono lì.

LA DIREZIONE A2 — «Carta morbida»
Prosegue A, e risponde ai tre parametri così:

- **Profondità**: **ombre corte e diffusissime**, colorate con la tinta del canvas e mai nere (es.
  `0 1px 2px rgb(120 100 70 / 0.06)`, `0 8px 24px -12px rgb(120 100 70 / 0.18)`). La carta si stacca dal
  tavolo per un'ombra, non per un bordo.
- **Rotondezza**: **media e coerente** (12–14 px su card e fogli, 10 px su input e bottoni, pillola sui
  chip). Angoli vivi solo su tabelle e divideri.
- **Separazione**: canvas **appena tintato** (es. crema chiarissimo) e card bianche sopra; l'ombra fa il
  lavoro, l'hairline si usa solo dove serve un confine netto (card HITL in attesa, tabelle).
- **Colori tenui**: tinte calde desaturate, superfici quasi bianche ma non bianche; l'accento del tema
  usato in versione soft per gli sfondi e pieno solo sugli elementi attivi.
- Vale **anche in scuro**: ombre più profonde e più trasparenti, tinte scure calde, mai neri piatti.

RESPONSIVITÀ — requisito, non rifinitura
Progetta **due layout** e rispettali:

| Larghezza | Libri | Launcher |
| --------- | ----- | -------- |
| **< 768 px** (telefono) | una colonna: chat **oppure** libreria, con tab in basso | una colonna, tile a piena larghezza |
| **≥ 1024 px** (desktop) | **split view**: chat a sinistra (~45%), libreria a destra (~55%) — oppure una griglia a 2 colonne se preferisci, ma **lo spazio in larghezza deve essere usato** | griglia a 2–3 colonne, contenuto max ~1100 px centrato |
| 768–1023 px (tablet) | a tua scelta, ma dichiarala | idem |

Il difetto da non ripetere: a 1280 px una colonna stretta centrata con tutto impilato. **Vietato.**

DENTRO `VariantBooks` (con le fixture):
- conversazione con messaggio utente + risposta assistente via `<Markdown>` (elenco, tabella, formula);
- card HITL completa (copertina-tinta, titolo, autori, switch Letto/Da leggere, stepper del voto, data,
  nota, Conferma/Scarta);
- libreria con i 10 libri delle fixture, filtri a chip e badge voto.
Dentro `VariantLauncher`: le due app delle fixture (`PROTO_APPS`) come tile.

VERIFICA (obbligatoria)
- `bun run typecheck` → exit 0; `bun --cwd web run build` → ok.
- **Screenshot in quattro combinazioni**, salvati in `docs/research/proto-a2-<w>-<theme>.png`:
  `mobile-light` (390×844), `desktop-light` (1280×900), `mobile-dark`, `desktop-dark`.
  Usa Playwright come hanno fatto gli altri (o `bunx playwright screenshot --viewport-size=...`), puntando a
  `http://127.0.0.1:PORT/prototype?variant=A2&surface=books&theme=light`. Avvia `bun --cwd web dev` su una
  porta libera. **Se gli screenshot desktop mostrano ancora l'impaginazione mobile, la variante è sbagliata.**
- Nel report scrivi le misure: raggi usati, livelli di tinta con i valori esadecimali, e come si comporta a
  768 e 1024 px.

OUTPUT
`docs/research/proto-a2-report.md` (max ~40 righe): le scelte su profondità/rotondezza/separazione con i
valori, la tabella dei breakpoint, gli screenshot prodotti, e cosa il master deve sapere per applicarla.
Ultima riga: `REPORT: proto-a2 — <una riga>`, poi stampa solo quella.
