Sei un ingegnere frontend. Repo: `C:/Users/gabri/APP/multipiagent`. Bun nel PATH (1.4.5).

OBIETTIVO
Il **Core** adotta il design definitivo **A2.2**: token, primitive, **una sola top bar condivisa**, manifest
con il layout dichiarabile. Chiudi la parte Core del ticket `105` in `.scratch/wayfinder/tickets/`.

Questa è la **prima** di tre ondate: dopo di te lavoreranno altri due slave (Libri e Fitness) che useranno
quello che tu produci. Quindi il tuo lavoro deve essere **stabile e documentato**: sono le fondamenta.

PERIMETRO
Tuo: `web/src/core/**`, `web/src/main.tsx`, `web/src/App.tsx`, `web/index.html`, e i token.
**Non** toccare `web/src/apps/books/**` né `web/src/apps/fitness/**` (li rifanno gli altri due).
Non toccare `web/src/prototype/**`: resta in piedi finché l'utente non conferma; lo cancello io alla fine.

COSA LEGGERE PRIMA (la spec è la fonte di verità)
1. `docs/spec/07-design-a22.md` — **tutto**. È la specifica del design definitivo.
2. `.scratch/wayfinder/map-2-design.md` — la sezione *Decisions so far* (come si è arrivati qui).
3. `docs/research/readability-report.md` — token attuali dei due temi, contrasti misurati, catalogo stringhe.
4. `web/src/prototype/variantA2/` — la **veste approvata**: `soft-paper.css`, ombre, palette, tipografia.
5. `web/src/prototype/variantA22c/VariantBooks.tsx` — **la top bar definitiva**: da lì si copia la struttura
   del segmented a pillola `Chat | Libreria (n)`.
6. `web/src/prototype/variantA3/` — **solo le forme** (capsule, pillole, cerchio del voto, stepper a capsula).
7. `web/src/core/i18n/strings.it.ts` — ogni testo nuovo passa dal catalogo.

LAVORO
1. **Token** (`web/src/core/theme/tokens.css`): porta i valori alla palette A2 (canvas crema, superfici
   quasi bianche, elevate più calde) **per entrambi i temi**, e aggiungi i token che servono alle forme:
   raggi (`--radius-pill`, `--radius-card`, `--radius-sheet`, `--radius-control`), ombre
   (`--shadow-soft`, `--shadow-lift`) espresse **con la tinta del canvas**, e i token del pannello
   (`--panel-min`, `--panel-max`, `--panel-default`). L'accento deve restare visibile: `#197449` in chiaro,
   `#5CC48B` in scuro (valori verificati nei prototipi), con contrasto AA su canvas e su `--accent-fg`.
2. **Primitive** (`web/src/core/ui/`): aggiorna `Button`, `Chip`, `SegmentedControl`, `IconButton`,
   `Stepper` alla forma a pillola con i nuovi token. `Stepper` = capsula. Nessun colore hardcoded.
3. **`AppHeader`** — il componente **unico** della barra (nuovo file in `core/ui/` o `core/layout/`):
   ```tsx
   interface AppHeaderProps {
     title: string; subtitle?: string; agentBadge?: string;
     backToLauncher?: boolean;
     panel?: { label: string; count: number; open: boolean; onToggle: () => void; enabled: boolean };
     onHistory?: () => void; onNewChat?: () => void;
   }
   ```
   Comportamento del segmented: `panel.enabled` è vero solo quando la vista ha un pannello da aprire
   (desktop ≥ 1024 px e app con pannello). Quando è falso, il segmented **non compare** e resta il solo
   titolo. Deve essere usabile anche su mobile (il segmented diventa tab) — o, se preferisci, su mobile il
   consumatore non passa `panel` e usa la bottom bar: **scegli e documenta**.
4. **`WorkspaceShell`** — il contenitore che implementa il layout dichiarato dal manifest:
   ```tsx
   interface WorkspaceShellProps {
     layout: "focus" | "split" | "tabs";
     primary: ReactNode;        // chat
     secondary?: ReactNode;     // pannello (libreria)
     secondaryLabel?: string; secondaryCount?: number;
   }
   ```
   Deve implementare: pannello **trascinabile** (360–820 px, larghezza ricordata in `localStorage` per
   chiave «appId»), **soglia automatica** (`min(760px, 55%)` → chat nascosta, libreria a tutto schermo,
   reversibile), `L`/`Esc`, overlay sotto 1024 px, colonna di lettura `72ch` per `primary`, e i tre layout
   `focus` / `split` / `tabs`. È **il** pezzo difficile: prenditi il tempo che serve e testalo.
5. **Manifest** (`web/src/core/registry/types.ts`): aggiungi `workspaceLayout` con default `"focus"`.
   L'utente può sovrascrivere via segmented, e la scelta è ricordata **per app**.
6. **Launcher e Login**: restyling A2.2 (pillole, ombre morbide, canvas crema; tile del Launcher come
   capsule con l'icona in `accent-soft`). Il toggle tema resta.
7. **`index.html`**: `theme-color` e splash coerenti con la palette; nessun flash bianco/nero.

VERIFICA (obbligatoria, è la base per gli altri due slave)
- `bun run typecheck` → exit 0; `bun test` → i **140 esistenti** restano verdi; `bun --cwd web run build` → ok.
- test unitari per la logica pura di `WorkspaceShell`: calcolo della soglia, clamp della larghezza,
  persistenza per app, scelta del comportamento per `layout`. Niente test di rendering.
- screenshot in `docs/research/core-a22-{launcher,login}-{light,dark}-{mobile,desktop}.png` a 390×844 e
  1280×900, via Playwright.
- **prova interattiva** di `WorkspaceShell`: con chat e pannello finti, verifica a mano (Playwright) che
  trascinare oltre la soglia nasconda la chat e che tornando indietro riappaia. Documenta i passaggi.

OUTPUT
`docs/research/core-a22-report.md` (max ~60 righe): i token aggiunti con i valori, la firma di `AppHeader` e
`WorkspaceShell`, **come i due slave successivi devono usarli** (esempio di 10 righe), la tabella dei
breakpoint e della soglia, gli screenshot, e cosa resta ai ticket di Libri e Fitness.
Ultima riga: `REPORT: core-a22 — <una riga>`, poi stampa solo quella.
