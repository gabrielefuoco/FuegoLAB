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
Implementare la proposta **A2.2b · «due fasce leggere + pannello trascinabile»**.
Il tuo è un **prototipo usa e getta**: conta che si veda e si giudichi, non la pulizia del codice.

PERIMETRO
Scrivi **solo** in `web/src/prototype/variantA22b/`. Non toccare `PrototypeRoute.tsx`, `fixtures.ts`, le
altre proposte (`variantA22a/` e `variantA22c/`), `variantA2/`, `variantA3/`, `variantM/`, `shells/`.
Lavori in parallelo con altri due slave.

INTERFACCIA (fissa)
`web/src/prototype/variantA22b/index.tsx` deve esportare:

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
con titolo `text-xl` e badge a pillola. Per questa proposta la via di mezzo **tiene due fasce ma le
alleggerisce molto**:

- **fascia 1, sottile** (~32 px): pillola «← Personal OS», cronologia, tema e `+` a destra, tutto a pillola,
  testo `text-xs`.
- **fascia 2**: titolo **`text-3xl`** (più grande della A2.2a, più piccolo dei `3xl/4xl` di A2), badge
  dell'agente a pillola accanto, tagline sotto su desktop, e a destra la pillola `Libreria 10`.
- **Niente filetto sotto la barra**: separa il colore.
- Le due fasce devono stare entro ~72 px totali: più compatte di A2, più strutturate di focus.

IL PANNELLO — il difetto da correggere
- Larghezza di default **maggiore** di ora (ora 380–420 px): parti da **~600 px su desktop**.
- **Trascinabile**: una **maniglia** sul bordo sinistro (`cursor-col-resize`) da ~360 a ~820 px, con
  larghezza **ricordata** per la sessione. Doppio click sulla maniglia → **tutto schermo**; di nuovo →
  torna alla larghezza precedente.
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
- Il prototipo deve far vedere **cinque stati**: pannello chiuso, trascinato a **minimo**, a **default**,
  a **massimo**, e **tutto schermo**.

VERIFICA (obbligatoria)
- `bun run typecheck` → exit 0; `bun --cwd web run build` → ok.
- Screenshot in `docs/research/a22b-<stato>-<theme>.png` per gli stati `chiuso|min|default|max|full` a
  1280×900, più `a22b-mobile-<theme>.png` a 390×844. Via Playwright.
  **Come montarla**: `PrototypeRoute` include già `v=A22b`; avvia `bun --cwd web dev` e usa
  `http://127.0.0.1:PORTA/prototype?v=A22b&theme=light&surface=books`.
- Nel report: le misure (larghezze, raggi, valori di tinta, contrasto dell'accento) e la tabella dei
  breakpoint.

OUTPUT
`docs/research/a22b-report.md` (max ~40 righe): la barra come l'hai composta (con le misure), i tre scatti del
pannello, cosa hai preso da A3, gli screenshot, e cosa il master deve sapere per applicarla.
Ultima riga: `REPORT: a22b — <una riga>`, poi stampa solo quella.
