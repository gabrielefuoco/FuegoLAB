Sei un designer-ingegnere. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH.

CONTESTO — le decisioni già prese dal committente
- Lo stile scelto è **A2 · «carta morbida»**. Tutto il resto si scarta tranne una cosa: dalla A3 si tiene
  **solo la forma morbida e arrotondata delle pillole** (righe-capsula, chip e bottoni a pillola, voto in
  cerchio, stepper a capsula). I **colori** sono quelli di A2. L'accento deve restare **visibile**.
- Il layout scelto è **focus**: chat al centro come colonna di lettura, libreria **chiusa** che si apre a
  pannello laterale.
- **Due difetti da correggere**: (1) le top bar di A2 e di «A2+focus» sono diverse fra loro e va trovata
  **una via di mezzo unica**; (2) il pannello espanso è **troppo piccolo**, va ingrandito o reso regolabile,
  o portato a tutto schermo.

Nasce **A2.2**, e il tuo lavoro è **una delle tre proposte** per risolverne i due difetti.

OBIETTIVO
Implementare la proposta **A2.2c · «segmented in barra + foglio»**.
Il tuo è un **prototipo usa e getta**: conta che si veda e si giudichi, non la pulizia del codice.

PERIMETRO
Scrivi **solo** in `web/src/prototype/variantA22c/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`, le
altre proposte (`variantA22a/` e `variantA22b/`), `variantA2/`, `variantA3/`, `variantM/`, `shells/`.
Lavori in parallelo con altri due slave.

INTERFACCIA (fissa)
`web/src/prototype/variantA22c/index.tsx` deve esportare:

```tsx
export { VariantLauncher } from "../variantA2";            // il Launcher resta quello di A2
export function VariantBooks(props: { theme: "light" | "dark" }): ReactElement;
```

ESISTE GIÀ (copia, non reinventare)
- `web/src/prototype/variantA2/VariantBooks.tsx` — **il punto di partenza**: struttura, palette (le variabili
  `--a2-*` in `soft-paper.css`), la card HITL, la libreria, il markdown. Il tuo lavoro è **ritagliarlo**.
- `web/src/prototype/shells/focus/index.tsx` — il comportamento «focus» già scritto: chat centrata
  `max-w-[72ch]`, pannello che **restringe** la chat, `L`/`Esc`/click-fuori, stato ricordato, apertura dopo
  la conferma. **Riusalo come modello** (puoi copiarlo dentro la tua cartella e adattarlo).
- `web/src/prototype/variantA3/` — **solo le forme**: guarda le classi delle capsule e del cerchio del voto.
- `web/src/prototype/fixtures.ts` — i dati (10 libri, messaggi, markdown con tabella e formula, card).
- `web/src/core/markdown/` — il componente `<Markdown>`.
- `web/src/core/i18n/strings.it.ts` — le stringhe.

LA TOP BAR «VIA DI MEZZO» — requisito preciso
Oggi A2 usa **due fasce** (riga utility + titolo `text-3xl/4xl` con filetto sotto); focus usa **una riga**
con titolo `text-xl` e badge a pillola. Per questa proposta la via di mezzo mette **il controllo del
pannello dentro la barra**:

- a sinistra: pillola «← Personal OS», **titolo `text-2xl`**, badge dell'agente a pillola, tagline sotto su
  desktop;
- a destra: un **segmented a pillola** `Chat | Libreria (10)` che è **lo stesso controllo** su desktop e
  mobile — su desktop apre/chiude il pannello, su mobile cambia tab. È il contributo di questa proposta:
  **un solo controllo, due comportamenti, zero ambiguità**;
- accanto: cronologia, tema, `+` a pillola;
- **niente filetto sotto**: separa il colore.

RISCHIO DA DICHIARARE
Un segmented che cambia significato (pannello su desktop, tab su mobile) è elegante o è confusione mascherata?
Nel report dai il tuo giudizio onesto: è il cuneo di questa proposta.

IL PANNELLO — il difetto da correggere
- Si apre come **foglio laterale** che parte da **~65% della larghezza** (non 380 px): abbastanza da leggere
  la libreria senza strizzare la chat.
- In cima al foglio un pulsante **«Espandi»** che porta a **tutto schermo**; da lì «Riduci» torna al 65%. Lo
  stato si ricorda per la sessione.
- Il foglio **restringe** la chat quando è a fianco; sotto 1024 px diventa overlay a piena altezza.
- Su mobile il segmented controlla le tab come oggi.
- Il pannello **restringe** la chat quando è a fianco (non la copre); su 768–1023 px diventa overlay.
- Su mobile il pannello/tab resta com'è oggi.

FORME DA A3
Capsule per le righe della libreria (raggio pieno o 24 px) separate da 6–8 px, chip a pillola, **voto in un
cerchio tinto**, stepper a capsula. Colori e ombre: quelli di A2 (ombre corte colorate, canvas crema).
**Accento visibile**: verifica il contrasto di `accent` sui bottoni primari e sul canvas e scrivi i valori
nel report.

REGOLE
- Niente nuove dipendenze. React + Tailwind + token + `<Markdown>`.
- Responsività: **<768 px** una colonna (chat o libreria); **≥1024 px** chat centrata + pannello a fianco.
  Lo spazio in larghezza va usato: mai una colonna stretta centrata con tutto impilato.
- Il prototipo deve far vedere **tre stati**: foglio chiuso, foglio al 65%, foglio a tutto schermo.

VERIFICA (obbligatoria)
- `bun run typecheck` → exit 0; `bun --cwd web run build` → ok.
- Screenshot in `docs/research/a22c-<stato>-<theme>.png` per gli stati `chiuso|65|full` a 1280×900, più
  `a22c-mobile-<theme>.png` a 390×844. Via Playwright.
  **Come montarla**: `PrototypeRoute` include già `v=A22c`; avvia `bun --cwd web dev` e usa
  `http://127.0.0.1:PORTA/prototype?v=A22c&theme=light&surface=books`.
- Nel report: le misure (larghezze, raggi, valori di tinta, contrasto dell'accento) e la tabella dei
  breakpoint.

OUTPUT
`docs/research/a22c-report.md` (max ~40 righe): la barra come l'hai composta (con le misure), i tre scatti del
pannello, cosa hai preso da A3, gli screenshot, e cosa il master deve sapere per applicarla.
Ultima riga: `REPORT: a22c — <una riga>`, poi stampa solo quella.
