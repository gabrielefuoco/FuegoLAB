Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

OBIETTIVO
Costruire **una** delle tre direzioni visive per questa app: la direzione **C — «Strumento»**.
Il tuo codice è un **prototipo usa e getta**: risponde alla domanda «che cosa deve sembrare?», non «come
funziona». Chi lo guarda deve poter dire «sì, questa» oppure scartarla. Chiudi la parte A del ticket `103`
in `.scratch/wayfinder/tickets/103-prototipi-design.md`.

REGOLA DI ISOLAMENTO (lavorano in parallelo altre due direzioni)
Scrivi **solo** in `web/src/prototype/variantC/`. Non toccare `App.tsx`, il resto di `web/src/core/`, le
app vere in `web/src/apps/`, né `variantB/`/`variantC/`. Lo switcher e la rotta li scrive il master: tu
esporti un componente e basta.

ESISTE GIÀ (non riscriverlo)
- `web/src/prototype/PrototypeRoute.tsx` — la rotta che ti monta, la barra flottante A/B/C e il
  toggle chiaro/scuro. Viene servita su `/prototype?variant=C`. Tu non la tocchi.
- `web/src/prototype/fixtures.ts` — i dati finti: 10 libri con titoli lunghi, voti misti, due senza
  copertina, il messaggio utente, il markdown dell'assistente (elenco + tabella + formula) e la card.
  **Usa questi**, non inventarne altri.
- `web/src/prototype/variantC/index.tsx` — uno stub con l'interfaccia corretta: **sostituiscilo**.

INTERFACCIA DA RISPETTARE (obbligatoria, altrimenti non si monta)
`web/src/prototype/variantC/index.tsx` deve esportare:

```tsx
export interface VariantProps { theme: "light" | "dark" }
export function VariantLauncher(props: VariantProps): JSX.Element   // la schermata con la griglia delle app
export function VariantBooks(props: VariantProps): JSX.Element      // chat + libreria della app Libri
```

COSA LEGGERE PRIMA
1. `~/.agents/skills/prototype/SKILL.md` e `~/.agents/skills/prototype/UI.md` — **leggili**: sono le regole
   di questo lavoro.
2. `.scratch/wayfinder/tickets/103-prototipi-design.md`.
3. `docs/research/readability-report.md` — i token dei due temi e il componente `<Markdown>`
   (`web/src/core/markdown/`) che devi usare per le risposte dell'agente.
4. `web/src/core/theme/tokens.css` — le variabili disponibili. **Usa quelle**, non colori inventati.
5. `web/src/core/i18n/strings.it.ts` — le stringhe sono tutte lì: usale, non scrivere testo italiano
   hardcoded.
6. `web/src/apps/books/` — l'implementazione **vera** di référence: guardala per sapere quali dati esistono
   (libri con copertina/titolo/autori/anno/voto/nota, card HITL con switch stato + stepper + data + nota).

LA DIREZIONE C — «Strumento»
- **Dark-first, denso e funzionale**: righe compatte (28–32 px), molta informazione per schermata, niente
  respiro sprecato.
- **Mono per tutti i numeri** (voti, pagine, date, macro): le cifre si incolonnano e si confrontano a
  colpo d'occhio.
- Una barra di stato compatta in alto con i conteggi (letti, da leggere, media voto); i filtri come chip
  piccoli sempre visibili.
- Tabelle e metriche in primo piano; le copertine quasi assenti (un quadratino con l'iniziale).
- L'aspetto di un pannello di controllo: chi lo usa lo usa ogni giorno, non lo ammira.
- Deve reggere **anche in chiaro** (superfici chiare, hairline nette, stessi ingombri).

DENTRO `VariantBooks` devono esserci, con **dati finti** ma densità reale:
- una conversazione: un messaggio utente, una risposta assistente con `<Markdown>` che contiene un elenco,
  una tabella e una formula;
- una card HITL (copertina, titolo, autori, switch Letto/Da leggere, stepper del voto, data, nota,
  Conferma/Scarta);
- la libreria con 8–10 libri finti: titoli lunghi, un paio senza copertina, voti misti, un libro senza
  voto. Serve a vedere come regge la densità.
Dati finti in un file `fixtures.ts` dentro la tua cartella (libri reali come titoli, es. *Solaris*, *Le
città invisibili*, *La coscienza di Zeno*).

REGOLE
- Niente immagini remote: copertine come blocchi colorati con l'iniziale del titolo.
- Niente animazioni. Niente nuove dipendenze: React + Tailwind + i token + `<Markdown>`.
- Il codice può essere sciatto: è un prototipo. Ma deve **compilare** e **rendere**.

VERIFICA
- `bun run typecheck` → exit 0 (il workspace web è incluso).
- `bun --cwd web run build` → ok.
- Se puoi, screenshot in chiaro e in scuro con Playwright e salvali in
  `docs/research/proto-c-{light,dark}.png`. Se non puoi, dillo nel report: il master li farà.

OUTPUT
`docs/research/proto-c-report.md` (max ~40 righe): cosa hai fatto, quali scelte tipografiche, dove hai
deviato dalla direzione e perché, e cosa vorresti che il master sapesse per montarla.
Ultima riga: `REPORT: proto-c — <una riga>`, poi stampa solo quella.
