# DESIGN.md — FuegoLAB

Il sistema visivo della cornice (`web/src/core`). Le app dei plugin (`plugins/*/web`) **usano lo
stesso sistema**: è il motivo per cui esiste. Questo file è la fonte delle decisioni; il codice è
l'implementazione. Se divergono, vince questo file e il codice è da correggere.

Origine: identità **A2.2 «carta morbida»** (palette calda, superfici quasi bianche, pillole, card
morbide), raffinata — non sostituita. La specifica storica resta in `docs/spec/07-design-a22.md`;
qui ci sono le regole che la rendono applicabile.

## Modalità

**Operate.** La persona sta completando un compito, ripetutamente, spesso su telefono. Quindi:
prevedibilità, densità, scanability, stati veri. Non colpi di scena, non display, non decorazione.

## Colori (Colors)

Semantici, mai letterali. Ogni componente legge token, non valori.

| Ruolo | Token | Utility |
| --- | --- | --- |
| Canvas (fondo) | `--bg-canvas` | `bg-canvas` |
| Superficie (card, bolla) | `--bg-surface` | `bg-surface` |
| Elevata (barre, pillole) | `--bg-elevated` | `bg-elevated` |
| Bordo leggero / marcato | `--border-subtle` / `--border-strong` | `border-subtle` / `border-strong` |
| Testo primario / secondario / spento | `--text-primary` / `--text-secondary` / `--text-muted` | `text-primary` / `text-secondary` / `text-muted` |
| Accento | `--accent` | `bg-accent`, `text-accent`, `ring-accent` |
| Pericolo | `--danger` | `text-danger`, `bg-danger-soft` |

Due temi (`:root` scuro, `[data-theme="light"]`), sei accenti, contrasti AA misurati e documentati
riga per riga in `tokens.css`. Un accento nuovo si aggiunge **solo** lì, in entrambi i temi.

## Tipografia (Typography)

**Una sola famiglia: JetBrains Mono**, self-hosted via `@fontsource-variable/jetbrains-mono` (nessuna CDN: il font è un asset del prodotto). È una scelta di mondo — FuegoLAB è uno strumento tecnico e il monospazio dà allineamento verticale gratis e un tono da strumento. Costo: la prosa lunga si legge più lentamente di un sans, quindi la misura resta stretta (68ch), i pesi si fermano a 500 e il tracking è 0 (il monospazio non va stretto).

**La regola vale solo se il foglio base la rispetta.** Per due giri la dichiarazione c'era e il
risultato no: `body { font-family: ui-sans-serif, system-ui… }` stava **fuori da ogni layer**, e una
regola senza layer batte il preflight e `@theme`. Misurato: 84 nodi di testo in sans, 64 in mono —
due caratteri nella stessa risposta, e il widget in mono accanto a una prosa in Segoe UI. Ora la
regola è in `@layer base` e legge `var(--font-sans)`; `markdown.css` usa `var(--font-mono)` invece
di `ui-monospace`. Una famiglia si dichiara una volta e si **misura** con `ui:check` (controllo
`famiglia`: una sola `font-family` nei nodi visibili).

**Due misure, un asse.** La colonna della chat è **52rem (832 px)** e contiene messaggi e composer,
quindi il bordo sinistro è lo stesso per prosa, widget e campo di scrittura. Dentro la colonna la
**prosa** si ferma a **68ch** (~575 px in mono a 14 px) e la **bolla** si ferma con lei (una card
larga 832 con 575 di prosa lascia una fascia bianca a destra); il **widget** usa tutta la colonna.
`--reading-column` era 96ch e non la usava nessun file: la prosa arrivava a 126 caratteri per riga
a 1360 (176 nelle righe lunghe). Un token dichiarato e mai applicato è un bug come un raggio
inventato.

Cinque ruoli, non taglie. Pesi: 400, più `font-medium` dove serve enfasi. **Niente `font-extralight`
e niente display**: la gerarchia la porta la scala, non il contrasto di peso.

| Ruolo | Utility | Uso |
| --- | --- | --- |
| Display | `text-display` (20/1.25/−0.02em) | un solo titolo di workspace, nell'header |
| Titolo | `text-title` (16/1.35) | titolo di card o di blocco |
| Testo | `text-body` (14/1.6) | messaggi, prosa, etichette |
| Meta | `text-meta` (12/1.45) | sottotitoli, stati, conteggi |
| Micro | `text-micro` (11/1.3) | badge, pillole, divisori. **Mai** testo da leggere |
| Campo | `text-field` (16/1.5) | **solo** input: sotto i 16px iOS ingrandisce la pagina al focus |

Regola: se una taglia non è in questa tabella, non esiste. `text-[15px]` è un bug, non una scelta.

## Spaziatura

Base **4px**, e si usano solo i multipli sulla griglia: `1` (4) · `2` (8) · `3` (12) · `4` (16) ·
`6` (24) · `8` (32).

Eccezione ammessa: i **mezzi passi (`1.5` = 6px, `0.5` = 2px) solo per gruppi inline densi** —
gap tra icona e etichetta, padding di una pillola. Mai per padding di bolla, inset di sezione o
ritmo verticale: lì il passo è pieno.

Ruoli ricorrenti: inset di barra `px-4 py-2` (mobile) / `px-6 py-3` (desktop); padding di bolla
`px-4 py-3`; pila di messaggi `space-y-3`; gruppo di azioni `gap-2`.

## Forme e profondità

Raggi dalla scala: `rounded-pill` (pillole, tab), `rounded-card` (card e bolle), `rounded-sheet`
(28, fogli), `rounded-control` (14, controlli), `rounded-panel` (22, pannello), `rounded-composer`
(26). **Nessun raggio inventato** (`rounded-[22px]` era un bug).

Due ombre: `shadow-soft` (a riposo) e `shadow-lift` (sollevato), tinte col colore del canvas.
Ombre dedicate a pannello e barre (`--panel-shadow`, `--ui-bar-shadow`) restano variabili CSS
perché cambiano col tema.

## Movimento

Il movimento è segnale di cambio stato, mai decorazione.

- **Token** (in `web/src/core/theme/tokens.css`):
  - Durate: `--motion-fast: 140ms` (hover, press, focus, menu), `--motion-base: 200ms` (chip, tab, righe, disclosure, toast), `--motion-slow: 240ms` (pannelli, sheet, dialog). Mai sopra i 300 ms.
  - Easing: `--ease-out: cubic-bezier(0.2, 0, 0, 1)` in entrata/interazione, `--ease-in: cubic-bezier(0.4, 0, 1, 1)` in uscita. Niente bounce o elasticità; nessun loop infinito salvo spinner e skeleton.
- **Proprietà**: si animano solo `transform` (`translate`, `scale`, `scaleX` per barre di progresso) e `opacity`, più `color`/`background-color`/`box-shadow` sulle transizioni di stato e `grid-template-rows` (`0fr → 1fr`) per le disclosure. Mai animare `width`, `height`, `top` o `margin` in loop.
- **Cosa non si anima**: testo in streaming token-per-token, contenuto al primo paint (niente flash-in di pagine intere), liste lunghe con stagger (al massimo 3–5 elementi).
- **Accessibilità**: `@media (prefers-reduced-motion: reduce)` azzera durate e iterazioni (0.01ms) su animazioni e transizioni.

## Componenti (Components)

- **Un solo controllo segmentato**: `SegmentedControl` (icona opzionale, `semantics="tabs"`).
  L'header e il Launcher usano lo stesso. Due implementazioni dello stesso controllo = bug.
- **Pillole icona**: 36px visibili, **44px di area toccabile** (pseudo-elemento `after:-inset-1`).
  Il marchio resta compatto, il dito no.
- **Bolla utente**: `rounded-card` + `rounded-br-control`, `bg-accent-soft`, `text-body`.
- **Bolla assistente**: `rounded-card bg-surface px-4 py-3 shadow-soft`, pila `space-y-3`.
- **Azioni HITL**: fuori dalla bolla. La bolla è la risposta, la card è un oggetto su cui agire.
- **Azioni discrete** (copia): dentro il flusso, non sovrapposte al testo; compaiono con
  `.tap-actions` (hover/focus, sempre visibili su touch).

## Stati

Un solo vocabolario: in attesa → sto scrivendo → eseguo uno strumento → fatto / errore.
Ogni stato ha un'icona distinta e una frase che dice **cosa sta succedendo**, non come funziona
dentro. Un errore nomina il problema e offre il recupero («Riprova»), non solo la chiusura.

## Copy

Italiano, seconda persona, verbo all'azione: «Apri i file», non «File». Gli errori dicono cosa è
successo e cosa fare. **Niente unità interne all'utente**: i token del contesto stanno nel tooltip
(`chat.compactionTokens`), nel flusso si legge «Conversazione riassunta».

## Anti-pattern (regressioni note)

1. Valori arbitrari per token registrati: `text-[var(--text-primary)]`, `bg-[var(--bg-surface)]`,
   `rounded-[var(--radius-card)]`. Esistono le utility: usarle. (Restano legittimi solo i token
   non registrati in `@theme`: ombre di pannello/barra, raggi direzionali come `rounded-t-[…]`.)
2. Taglie fuori scala (`text-[15px]`, `text-[10px]`).
3. Raggi inventati.
4. Un secondo componente per un ruolo che ne ha già uno.
5. Copy tecnico nel flusso della chat.
6. Più di 4 azioni dello stesso peso in un punto di decisione (header): una primaria, il resto
   raggruppato o in overflow.

## Superfici e widget

Le due superfici — **chat** e **schermate dei plugin** — sono pari: il lavoro dell'utente sta metà
e metà. Conseguenza: i widget non sono decorazione della chat, sono viste che possono diventare
definitive.

### Due stati di cornice del messaggio

| Il messaggio contiene | Cornice |
| --- | --- |
| solo testo | **bolla**: `bg-surface`, `rounded-card`, `px-4 py-3`, `shadow-soft` |
| un widget | **superficie**: la bolla perde sfondo, ombra e padding orizzontale; il widget è la card |

Mai card dentro card. È l'errore che rende riconoscibile a colpo d'occhio l'UI generata: se il
widget è già una card, la bolla deve ritirarsi.

### Larghezza

**Nessun cap.** Testo, widget e composer usano la larghezza della colonna chat. Con il
pannello aperto la colonna è già stretta; su schermo largo un cap a 96ch spezzava le righe a
metà frase lasciando mezzo schermo vuoto — segnalato due volte, quindi il cap è stato tolto.

Conseguenza dichiarata: su monitor molto larghi le righe di prosa diventano lunghe (~170
caratteri) e i grafici si allargano. Se dà fastidio, la leva è **una**: reintrodurre un cap
solo sui widget (che non hanno bisogno di tutta la larghezza) lasciando la prosa piena.

### Navigazione

La **pillola** in alto a destra ha **tre voci**: `Chat` · `<Vista>` · `File`, con icona e nome
breve. La semantica è quella decisa il 13/12/2026: `Chat` è la sola chat, `<Vista>` è la chat
**più** il pannello affiancato, `File` è una **pagina** che sostituisce la chat. Gli artefatti
sono **contestuali all'app** e vivono nella seconda scheda di `File`, non in un elenco
trasversale. Su telefono le stesse tre voci sono la barra in basso.

### Grafici

Palette categorica di **sei tinte prese dai sei accenti** (`--accent` per famiglia: fuego, verde,
viola, rosso, giallo, blu), in **ordine fisso** che alterna le famiglie (nessun rosso accanto a un
verde), così le serie restano distinguibili anche con deuteranopia. Regola: il colore non è mai
l'unico portatore d'informazione — etichetta, legenda o valore accanto alla serie.

### Voce

**Ibrida.** In chat e dentro i widget parla **l'agente**, in prima persona («Ti mostro i tuoi
ordini», «Ho riassunto la conversazione»). Nelle schermate e negli stati parla il **prodotto**,
impersonale («Nessun ordine oggi», «Salvato»). È la stessa distinzione dell'HITL: la bolla è
l'agente, la card è un oggetto. Italiano, seconda persona singolare, verbo all'azione.

## Ciclo di vita degli artefatti

Tre livelli con proprietari diversi. Un widget nasce effimero e può salire di livello.

| Livello | Chi decide | Dove vive | Dati |
| --- | --- | --- | --- |
| **turno** | l'agente | nel messaggio (spec Lang persistita) | inline o query |
| **personale** | utente («fissa») o agente | riga `scope='user'` + `owner_user_id` | freschi all'apertura |
| **generale** | voi (dev, con review) | **file nel pacchetto del plugin**, versionato in git, seed al boot | freschi all'apertura |

Un widget generale **non** è una riga per utente: se finisce nel DB per utente, il livello che deve
essere stabile perde versionabilità.

**Promozione.** Default: si congela lo **spec** e lo si rende con lo stesso renderer — nessuna
riscrittura, resta allineato ai componenti. Si scrive un componente React a mano **solo** quando
servono interazioni che il vocabolario non esprime (editing inline, drag, scorciatoie).

**Libreria.** Ogni artefatto ricorda **quale libreria** l'ha generato (`chat` · `canvas` ·
`dashboard`): una spec è valida solo contro la sua grammatica. La promozione **tiene** la libreria;
convertirla a un'altra è una **rigenerazione**, mai una trasformazione silenziosa.

## Scritture e letture

Simmetria: il plugin dichiara, il modello compone.

- **Letture** — la sorgente sta nello spec: `inline` (calcolata nel turno, per l'effimero) o
  `query` (rotta dichiarata dal plugin, riletta all'apertura, con `params` legati a `$variables`).
  Al momento del fissare si sceglie *congela* o *collega a sorgente*.
- **Scritture** — default `continue_conversation`: i valori sono un turno utente. Il plugin può
  dichiarare **azioni di commit** con schema lato server: il modello sceglie *quale*, non *dove*.
  Un form generato non inventa mai la destinazione dei dati.

## Librerie per superficie

| Libreria | Root | Superficie | Quando è attiva |
| --- | --- | --- | --- |
| `openuiChatLibrary` | `Card` | chat | subito |
| `openuiLibrary` | `Stack` | canvas (viste piene) | quando il canvas **genera**, non solo renderizza |
| `dashboard-library` | `Dashboard` | preset di un plugin con dashboard live | per plugin, mai per tutti |

Ogni libreria attiva costa la sua spec nel system prompt: si accendono a stadi, non tutte insieme.

## Default tecnici

- Tema all'avvio: **sistema**. Densità: **una sola**, nessun toggle.
- Streaming: il widget si disegna **parzialmente** (è il punto di forza del renderer), i form sono
  disabilitati finché il turno non chiude.
- Telefono: tabelle in **scroll orizzontale** con fade; grafici ad aspect fisso. Nessun reflow
  inventato dentro il widget.
- Stati del widget: **caricamento** (skeleton), **vuoto** (copy di prodotto), **errore** (copy +
  Riprova). Mai schermo bianco.
- Accessibilità: ogni grafico ha un titolo, ogni tabella le intestazioni, nessun significato
  affidato al solo colore. Verifica con il detector.
- Tipografia nei widget: `--openui-text-*` mappata sulla scala qui sopra, così i widget usano
  `text-body`/`text-meta` come il resto dell'app.

## Verifica

`bun run --cwd web typecheck` · `bun test web/` · `bun run build:web` (le utility nuove devono
comparire nel CSS: `text-display`, `text-meta`, `rounded-card`, `shadow-soft`).

## Ponte OpenUI (misurato)

Il sistema visivo dei widget non è un secondo design system: è **lo stesso**, agganciato ai token
`--openui-*`. Due implementazioni, una grammatica.

- `web/src/core/theme/tokens.css` → blocco «Ponte OpenUI ↔ A2.2» (colori, superfici, bordi,
  interattivi, raggi, ombre, famiglie). Specificità `:root [data-openui-theme]` (0,2,0): vince sia
  sul CSS statico del pacchetto sia sullo `<style>` iniettato dal loro ThemeProvider.
- `web/src/core/theme/openui-bridge.css` → **generato** da `bun run scripts/gen-openui-theme.ts`:
  riscrive le 37 shorthand `--openui-text-*` con `var(--font-sans)` / `var(--font-mono)` e
  normalizza il peso 560 → 500.
- Ordine dei layer in testa a `tokens.css`: `theme, base, openui, components, utilities`. I loro
  componenti stanno in `openui`, sotto le utility: le classi dell'app possono sempre correggerli.
- Il foglio di stile di OpenUI è importato **dal modulo lazy** (`core/widgets/OpenUIRenderer`), non
  dal CSS globale: i suoi 37 kB gz non sono costo d'ingresso.

### Token semantici aggiunti

Mancavano tre colori di stato, chiesti dai componenti (Callout, Toast, form): `--success`,
`--warning`, `--info`, con le rispettive `-soft`, derivate dagli accenti esistenti e registrate in
`@theme inline` (`text-success`, `bg-warning-soft`…).

### Numeri (build di produzione, misurati)

| Voce | Prima | Dopo |
| --- | --- | --- |
| JS d'ingresso | 376,19 kB (120,71 gz) | **376,19 kB (120,71 gz)** — invariato |
| CSS d'ingresso | — | **48,52 kB (9,29 gz)** — il loro è nel chunk |
| Chunk widget (lazy) | — | **627 kB gz JS + 37 kB gz CSS = 664 kB gz** |
| Precache PWA | — | il chunk widget **non** è precachato |

Da fare: il chunk lazy porta anche ~1.650 file di icone (una per icona `lucide`), da consolidare;
e la verifica visiva del render, che è la prima cosa da guardare.

### Cosa non è ancora mappato (verificato sugli screen)

1. **Palette dei grafici.** I colori delle serie non passano dal `ThemeProvider`: il wrapper genui
   passa una `customPalette` per chiamata, che in `resolvePalette` vince sul tema. Le barre escono
   verdi, non blu. Per avere le sei tinte serve un `override` dei renderer dei grafici: è il primo
   caso concreto di «override quando serve».
2. **Densità delle card KPI.** `OverviewCardItem` in verticale è alto ~145px per un numero: tre
   card occupano 435px su mobile. Parte è colpa della spec (orizzontale è più denso), parte del
   componente.
3. **Callout con barra laterale.** È la loro forma; il craft floor la rifiuta (una barra su un lato
   di un box arrotondato). Da sostituire con tinta di fondo o icona in testa.
4. **Altezza dei grafici** fissa e molto alta (400px+ su desktop, metà schermo su telefono).

### Override: cosa si è scoperto

Tre override in `web/src/core/widgets/libraryOverrides.tsx`, **solo `component`, mai lo schema**:
lo schema resta lo stesso oggetto, quindi il contratto per il modello — e `library.spec.json` —
non cambia.

1. **Grafici**: altezza di default 220, tetto 280. Non riscritti: il renderer originale viene
   chiamato con `height` corretto.
2. **Callout**: tinta di fondo + icona in testa, niente barra laterale.
3. **`OverviewCardBlock`**: card su una riga, descrizione a sinistra e metrica a destra — da
   ~145px a ~62px per numero, tre card da 435px a 200px su telefono. Colonne pari al numero di
   card, così con tre non resta un orfano a tutta larghezza.

**Trappola da ricordare:** `OverviewCardItem` non disegna nulla. `OverviewCardBlock` legge le
sue props e le passa a un componente interno, quindi sovrascrivere l'item non ha effetto: il
layout lo possiede il blocco. Vale come regola generale — *il componente che vedi non è sempre
quello che disegna*; prima di un override, si guarda chi possiede il layout.

**Palette dei grafici:** `getDistributedColors` con **una sola serie** prende l'indice centrale
(`Math.floor(n/2)`), non il primo. Con sei tinte la serie singola riceveva la quarta. Ora
l'accento attivo è **in posizione centrale** (letto da `--accent` a runtime, non duplicato in
JS), quindi una barra sola è del colore del prodotto — libri giallo, palestra rosso, file blu.

### Altri card block (guardati a screen)

| Blocco | Verdetto |
| --- | --- |
| `SnippetCardBlock` | **Buono così**: compatto, metrica a destra, delta colorato |
| `ListBlock` (`variant: "number"`) | Buono: numerato, denso. Attenzione: `variant` accetta solo `"number"` o `"image"`, e l'immagine vuole un oggetto, non un componente |
| `SectionBlock` | Buono: titolo 16 + corpo 14, separazione netta |
| `ContextCardBlock` | Accettabile ma alto: titolo in alto e corpo in basso lasciano un vuoto in mezzo |
| `CompositeCardBlock` | **Da rivedere se lo usiamo**: il footer `{price, button}` si impila, con CTA a tutta larghezza. Su telefono è difendibile (pollice), su desktop no. L'override del blocco costa ~40 righe e perde la normalizzazione delle taglie interne: rimandato |

### Microcopy inglese nella libreria (rischio trasversale)

I componenti di OpenUI contengono **stringhe inglesi hardcoded**: trovate `Related Queries`
(risolto con un override: ora «Puoi chiedermi»), `Show more`, `Show less`, `Cancel`, `Submit`.
Per un prodotto italiano è una classe di problema, non un caso: **ogni blocco che adottiamo va
guardato a schermo**, perché le stringhe non sono localizzabili e alcune non sono sovrascrivibili
senza riscrivere il blocco.

### Verifiche chiuse

- **Tema chiaro: verificato a schermo.** Canvas crema, superfici calde, callout verde leggibile,
  barre con l'accento chiaro (`#c81524`). Il ponte tiene anche dove i token cambiano di più.
  Per rifarlo: `/__dev/widgets?theme=light`.
- **Assi dei grafici: non correggibili.** I chart sono SVG custom (solo `d3-shape`), la tipografia
  degli assi è inline, senza variabili CSS né props. Si può solo riscrivere il componente; a
  11px l'etichetta resta leggibile, quindi si lascia documentato.
- **1.650 file di icone: artefatto di build, non costo per l'utente.** `lucide-react/dynamicIconImports`
  genera un file per icona e il browser ne scarica solo le 3-4 usate. Fonderle in un chunk unico
  farebbe scaricare tutto il set (~1 MB) invece di ~10 kB: **non si fonde**.
- **Shell su mobile: non verificabile da qui.** Serve una sessione autenticata: `.env` assente →
  backend non avviabile, e lo strumento di screenshot non conserva cookie. I difetti mobili noti
  della cornice sono già stati corretti (safe area in alto, aree toccabili 44px, header a 3
  segmenti); la verifica visiva resta da fare con un browser loggato.

## Artefatti OpenUI (ticket 2, rivisto in skill)

Il prompt completo era **36.014 caratteri su ogni turno** (~9,5k token), anche quando l'agente
rispondeva in prosa. Ora OpenUI è una **skill**: il system prompt porta 272 caratteri, e il
modello legge solo i file che gli servono.

| Artefatto | Cosa | Peso |
| --- | --- | --- |
| `chat.json-schema.json` | input del parser (`createParser`): valida l'output senza React e senza Zod | 84 componenti, 88 kB |
| `chat.spec.json` | libreria serializzata, per varianti di prompt a runtime quando servirà | 128 kB |
| `preamble.ts` | le due righe che restano nel system prompt | **272 caratteri** |
| il file `SKILL.md` della skill `widget` (seminata nel workspace) | frontmatter (nome + descrizione), contratto testo/widget, sintassi minima, tabella di routing | 3.241 caratteri |
| `skill/references/*.md` | 18 file: firme per gruppo, regole, azioni, inline mode, verifica, esempi | 305–6.666 caratteri l'uno |

`bun run openui:gen` rigenera; il test rigenera in memoria e fallisce se i file divergono, se la
tabella di routing non cita una reference, se una reference supera gli 8k caratteri o se il
preambolo sfonda i 600.

**Perché funziona:** `loadSkills` del Pi SDK scopre la skill dentro il workspace (una cartella per skill) e
`formatSkillsForPrompt` mette nel prompt **solo nome e descrizione**; il corpo si legge col tool
`read`, quando serve. La disclosure progressiva è del SDK, non nostra.

**La skill è in inglese** (cornice compresa): il 90% del materiale è estratto dal prompt di OpenUI,
che è inglese e non si traduce in automatico; mescolare le lingue dentro lo stesso file è peggio di
sceglierne una. L'italiano resta dove lo vede l'utente: system prompt degli agenti e testi
dell'interfaccia.

**Conseguenze da tenere presenti:**

- **Un agente con `ui` deve avere `workspace: true`**: senza `read` non potrebbe leggere la
  skill. È una regola di validazione, non un consiglio.
- Ogni widget costa **una lettura in più** (SKILL.md 3,2k + 1–3 reference, ~2k l'una): si paga solo
  sui turni che disegnano, non su quelli che parlano.
- Senza il prompt nel contesto il modello **deve** leggere: lo dice il preambolo, e il fallback su
  parse fallito deve suggerire di leggere la skill e riprovare.
- Il taglio del vocabolario resta la leva principale: le 84 firme sono 23,5k caratteri distribuiti
  nei file. Un preset che ne usa 25 legge ~7k invece di 23,5k.

### Capability dichiarata

`PluginCapabilities` ha ora un campo opzionale `ui`:

```ts
capabilities: {
  tablePrefix: "studio_",
  routePrefix: "/studio",
  ui: {
    library: "chat",                         // "chat" | "canvas" | "dashboard"
    queries: [{ name: "recent", route: "/recent", description: "Ultimi 20 libri" }],
    actions: ["save-answer"],                // schema validato lato server dal plugin
  },
}
```

Assente = gli agenti del plugin non generano UI. Validato in `pluginValidation.ts` (libreria
ammessa, nomi `SLUG`, rotte che iniziano con `/`, descrizioni obbligatorie): il modello può
referenziare solo sorgenti e azioni che esistono.

## Il giro completo (ticket 3)

Come un widget arriva sullo schermo, pezzo per pezzo:

1. **Il plugin dichiara** `capabilities.ui.library`. Nient'altro.
2. **Al primo turno** il core scrive la skill in `<workspace>/skills/openui/`
   (`seedOpenUiSkill`, idempotente: solo i file cambiati) e il Pi SDK la scopre.
3. **Nel system prompt** entrano due cose: il prompt dell'agente (con le sue skill) e
   `WIDGET_PREAMBLE`, 272 caratteri, via `appendSystemPromptOverride`.
4. **Il modello legge** `SKILL.md` e 1–3 reference quando deve disegnare; risponde in prosa
   quando non serve.
5. **La risposta arriva come testo**, con il blocco ```openui-lang dentro.
6. **`AssistantBody`** spezza il testo (`splitFences`, 8 test) e monta il `<Renderer>` in un
   chunk lazy, con la cornice che si ritira sul widget (una sola card, non card dentro card).
7. **Un bottone o un form** diventa un **turno utente** (`sendWidgetTurn`): il widget non ha
   un canale di scrittura proprio. Le scritture vere passano dai tool dell'agente e dall'HITL.
8. **Se il widget non parsa** la persona vede il testo dell'agente, l'errore e «Riprova»;
   «Riprova» manda un turno di riparazione che nomina la skill: *«Il blocco openui-lang non è
   valido: … Leggi la skill `openui` e riscrivilo.»*

Il confine resta quello deciso: **la shell non importa `@openuidev/*`**, solo due file
(`WidgetRenderer`, `OpenUIRenderer`) e un tipo nostro (`WidgetAction`). Cambiare motore =
riscrivere due file.

**Da misurare appena c'è una chiave LLM:** il tasso di parse fallito su dieci prompt veri. È il
numero che dice se la skill viene letta; se è alto, le leve sono (in ordine) esempi più
espliciti, vocabolario più corto, `verification.md` citata nel preambolo.

### Quattro correzioni dal primo turno vero

1. **Il box rosso sul composer** aveva una causa precisa: la regola globale
   `:focus-visible { outline: 2px solid var(--accent) }` era **unlayered**, e una regola
   unlayered vince su *qualsiasi* layer — anche su `utilities`. Quindi nessun
   `focus-visible:outline-none` poteva funzionare (il `!` che c'era prima era portante,
   non un vezzo). Ora la regola sta in `@layer base`: le utility tornano a poterla
   sovrascrivere, e il ring d'accento resta dove nessuno lo disattiva.
2. **Il widget riceve una superficie sola.** La loro `Card` è trasparente per progetto
   (l'host fornisce lo sfondo) e con la cornice ritirata il widget restava senza: ora lo
   avvolge **una** card nostra (`bg-surface` + `shadow-soft`), e dentro le card KPI usano
   `bg-elevated/60` invece di `/40`, che su crema era invisibile.
3. **Caricamento invece di render parziale**: finché il blocco non si chiude, il widget
   mostra uno scheletro («Sto preparando il widget…»). Un programma a metà produce errori
   che poi «si aggiustano da soli», e la persona vede un widget rompersi e rinascere.
4. **Padding del testo anche senza cornice**: ritirare la cornice non significa toccare il
   bordo. Il messaggio mantiene `px-4`, il widget resta a piena larghezza.

### Il doppione del callout (trovato sul campo)

Il primo widget vero mostrava un callout con la **barra laterale blu**: non era cache né un
override rotto — il modello aveva usato **`TextCallout`**, il doppione di `Callout` (stessi
props meno `visible`, stile diverso). Avevo corretto un componente su due.

Lezione, ora regola: **quando due componenti coprono lo stesso ruolo, il vocabolario ne tiene
uno.** Ma la separazione è fra due cose che sembravano una:

| | Contenuto | Perché |
| --- | --- | --- |
| **Schema** (`chat.json-schema.json`) | **tutto**, 84 | è il contratto del parser e deve validare anche i messaggi già salvati |
| **Vocabolario** (spec + skill) | 83, senza `TextCallout` | è ciò che il modello *vede*: meno scelta, niente doppioni |
| **Renderer** (web) | 84, `TextCallout` reso come `Callout` | una chat vecchia continua a disegnarsi, con lo stile giusto |

`FUORI_VOCABOLARIO` in `gen-openui-artifacts.ts` è la lista: si aggiunge lì, e il test
verifica che il doppione resti nello schema e sparisca dalla skill.

### Lezione sui miei script di verifica

Due modifiche sono state date per fatte senza esserlo, perché lo script stampava «ok» senza
controllare nulla:

1. lo spostamento di `:focus-visible` in `@layer base` — il `replace` non trovava il testo
   (l'apostrofo in `l'accenzo` era diverso) e il messaggio di successo era hardcoded: il box
   rosso sul composer è rimasto per due giri;
2. la stessa cosa era già successa con il cap di lettura.

Regola: **dopo ogni modifica testuale, verificare rileggendo il file o il CSS compilato**, non
fidarsi del messaggio dello script. `grep -c` dopo l'edit è il minimo.

### Preset del vocabolario

`ui.preset` decide **quanto** vocabolario l'agente trova nel workspace:

| Preset | Reference | Da leggere | Contenuto |
| --- | --- | --- | --- |
| `full` (default) | 18 | **35.644** caratteri | tutto: form, liste, layout, gallerie, scatter, verifica finale |
| `minimal` | 10 | **16.957** caratteri (−52%) | testo, card, tabelle, grafici 2D, bottoni, regole, esempi, inline mode |

Il calcolo dei file è **automatico**: un gruppo di firme entra nel preset se contiene almeno un
componente del vocabolario minimo — non c'è una seconda lista da tenere allineata. Le firme
escluse **non vengono scritte** nel workspace, quindi il modello non può leggerle nemmeno per
errore; cambiare preset rimuove i file di troppo invece di lasciarli lì.

Scelta per `books`: `minimal`. Il bibliotecario mostra tabelle, card e grafici; form, gallerie e
modali non gli servono, e ogni componente in più è una scelta sbagliata in più.

### Terzo livello: le viste generali (infrastruttura pronta)

Un plugin può dichiarare `views: [{ id, title, library, spec }]` nella sua
`defineBackendApp`. Non sono righe del database: **sono codice nel pacchetto**
(`plugins/books/server`, `plugins/fitness/server`), uguali per tutti, versionate in git, revisionabili come qualsiasi
altra modifica.

- `GET /api/apps/:appId/artifacts` le restituisce **prima** delle proprie, con `scope: "global"`,
  `pinnedAt: null` e id `global:<appId>:<viewId>`
- non si cancellano né si rinominano: `DELETE`/`PATCH` su quell'id rispondono 404, perché
  quelle rotte lavorano su righe e una vista generale non lo è
- la sheet degli artefatti le mostra marcate «generale», senza il cestino

**Manca il pilota**: sostituire la vista scritta a mano (`LibraryView` di `books`) con uno
spec spedito dal plugin. È una scelta di prodotto che cambia una schermata visibile, quindi
va fatta **con gli occhi davanti** — l'infrastruttura è pronta, lo switch è una riga di
`defineBackendApp` più la spec.

## Regole dei componenti UI (revisione del 12/12/2026)

Dieci componenti in `web/src/core/ui/` (756 righe), tutti usati. L'audit ha trovato cinque
derive, tutte nate dallo stesso meccanismo: **il primitivo giusto esisteva e non veniva usato**.

1. **Raggi: solo token.** `pill`, `control`, `card`, `panel`, `sheet`, `composer`. I primitivi
   Tailwind (`rounded-md/lg/2xl`) sono vietati: la card HITL usava `rounded-2xl` mentre la sheet
   usava `--radius-panel`, e le due superfici sembravano famiglie diverse.
2. **Tipografia: solo token.** `text-micro/meta/body/title/display`. `text-xs` e `text-sm`
   hanno la stessa dimensione dei token ma **interlinea diversa** (1.25 contro 1.45): è il motivo
   per cui il testo ballava fra le superfici. 55 sostituzioni in 15 file.
3. **Un badge è `Chip size="sm"`**, non uno `<span>` con le classi copiate. Il tono si passa per
   prop (`tone`), mai come classi: due utility di colore si contendono la vittoria per ordine nel
   CSS, non per ordine nell'attributo.
4. **Un bottone è `Button`/`IconButton`.** «Riprova» e «Fissa» erano `<button>` con classi a mano:
   non ereditavano `disabled`, `loading`, `type`. Il padding di una riga cliccabile sta **dentro**
   il bottone, non sulla riga: l'area toccabile delle voci del pannello artefatti era di 17px.
5. **Bersagli da 44px col dito.** `.tap-target` e `.tap-target-square` (in `@layer components`)
   alzano `min-height`/`min-width` solo sotto `@media (pointer: coarse)`: il desktop resta denso.
   Il pattern `after:-inset-1` dell'header fa la stessa cosa allargando l'area senza muovere il
   layout — va bene per i controlli che non possono crescere.
6. **Una sheet si dichiara `aria-modal` e lo è**: focus dentro all'apertura, `Tab` che non esce,
   focus restituito a chi l'ha aperta (`ResponsiveSheet`).

Non c'è un harness di test di rendering: queste regole si verificano con `typecheck`, `build` e
un giro in browser (`py -3 .scratch/vedi.py`). Se un giorno devono essere l'ultima parola, manca
quel pezzo.

### Le schermate dei plugin (stessa revisione, altro lato)

I primitivi erano a posto; le schermate che li usano no. 5.669 righe in `plugins/*/web` con **160
sostituzioni**: 134 fra `text-xs/sm/base/lg/xl` e 22 fra `rounded-md/lg/xl/2xl`, tutti sui campi
di input e sulle dashboard di fitness. Stessa mappa dei primitivi.

Altri due difetti trovati guardando le schermate vere:

- **KPI a 3 colonne con `lg:`**: la soglia era sulla *finestra*, non sulla colonna. Con il
  pannello laterale aperto la chat si stringeva e le card si schiacciavano («Da / leggere»). Ora
  il blocco è `flex-wrap` con base 15rem: 3, 2 o 1 per riga secondo lo spazio reale.
- **Due card su tre andavano a capo e una no**: la fila sembrava sbagliata invece che adattiva.
  La KPI è ora **impilata per costruzione** (etichetta sopra, metrica sotto), uguale a ogni
  larghezza. Una forma, non un incidente.
- **Campi a 12px su mobile**: iOS ingrandisce la pagina al focus sotto i 16px, quindi ogni tocco
  su un form faceva saltare lo zoom. Regola unica in `@layer utilities` (specificità
  `input:not(...)` batte `.text-meta`), solo sotto 640px: il desktop resta denso. 75 campi
  coperti da una regola, non da 75 modifiche.

Nota: in sviluppo la libreria OpenUI monta il suo devtools (bolla in basso a destra, campi a
12px, font proprio). Non entra nel build di produzione — verificato su `web/dist`.

### Lotti della revisione

- **Lotto 1 — a11y dei modali**: fatto. `useFocusTrap` in `core/ui`, usato da `ResponsiveSheet` e
  `HistoryDrawer`. Ascoltatore in *capture*: in sviluppo il devtools della libreria ferma
  l'evento in bubbling e `Escape` non arrivava.
- **Lotto 2 — duplicati dei primitivi**: fatto in parte. 49 font arbitrari (`text-[11px]`,
  `text-[10px]`) → `text-micro`; bottoni e icone di `WorkspaceSkillsSheet` (5) e
  `WorkspaceFilesSheet` (3) → `Button`/`IconButton`.
- **Lotto 3 — cosa resta**: **39** `<button>` a mano in `web/src` fuori dai primitivi e **25** in
  `plugins/*/web`. Classificati: 15 sembrano `Button`, 8 sono righe cliccabili (→ `ListRow`),
  14 sono icone (→ `IconButton`), 26 sono superfici proprie (card, barre dei grafici, righe di
  tabella) che **devono** restare `<button>` ma vanno riviste una per una per stati e focus.
  Poi `ChatWorkspace` (1.376 righe) e `WorkspaceShell` (449): stati, empty state, errori.

- **Lotto 3 — fatto**: le 4 icone e le 8 righe cliccabili classificate nel lotto 2 sono
  convertite o rese comodе al dito. `AppHeader` non ha più il trucco locale `after:-inset-1`:
  usa `IconButton`, che porta `tap-target`. Il selettore agente e le edizioni alternative di un
  libro sono `ListRow`. Le righe che restano `<button>` (disclosure dei passi, righe di fitness)
  hanno `tap-target` e `aria-expanded` dove serve.
- **Lotto 3 — i campi avevano il focus invisibile**: 15 campi spegnevano l'outline globale e
  mostravano solo un cambio di bordo, che per la tastiera è quasi nulla. Ora `focus:border-*` **più**
  l'anello morbido del composer (`--composer-focus-ring`).
- **Lotto 3 — stringhe**: chiusi anche gli ultimi due casi (`Artefatti`, `Ridimensiona il pannello`).
  Nei JSX non resta **nessuna** stringa italiana scritta a mano (0 su 4.900 righe).
- **Cosa resta**: 35 `<button>` in `web/src` e 24 nei plugin sono **superfici proprie** (card, barre
  dei grafici, righe di tabella, toggle del tema) che devono restare `<button>`; vanno riviste una
  per una, non convertite. E `ChatWorkspace` (1.376 righe) resta il file meno letto del progetto.

### Lotto 4 — la microcopy inglese: correzione di una nota sbagliata

Avevo scritto che `ListBlock`, `EntityList`, `SectionBlock`, `TagBlock` e `Form` mostrano testo
inglese («Show more», «Submit», «Cancel»). **Era falso**, e l'ho scoperto provandolo invece di
fidarmi del grep sul bundle:

- reso dal vivo il preset «Form + azione», «Liste e sezioni», «Card ricche» → **nessuna** stringa
  inglese;
- reso un `BarChart` con **otto serie** → nemmeno lì;
- l'unico «Show more/less» del codice sta in `StackedLegend`, e serve più di 6 serie in una
  variante che noi non produciamo.

Quindi non servono quattro override: serviva una misura. Restano due punti veri, già chiusi:
`FollowUpBlock` (sovrascritto, «Puoi chiedermi») e le stringhe del prodotto (i18n).

**La lezione**: cercare una stringa nel bundle dice che esiste, non che si vede. Le due cose si
distinguono solo rendendo il componente.

### Lotto 4 — il contratto dei primitivi, finalmente un test

`web/src/core/ui/__tests__/render.test.tsx`: 14 test su `renderToStaticMarkup`, **zero dipendenze
nuove** (niente jsdom, niente testing-library). Il markup è la prova:

- `Button` porta `rounded-pill`, `tap-target`, i token tipografici e `type="button"`;
- `disabled` e `loading` producono uno stato disabilitato;
- `Chip` senza `onClick` è `<span>` e **non** ha `tap-target`; con `onClick` è `<button>`;
- `ListRow` senza `onClick` è un contenitore, con `onClick` è un bottone raggiungibile;
- `SegmentedControl` espone `role="tablist"`/`tab`/`aria-selected`;
- `ResponsiveSheet` chiusa non produce markup, aperta è un dialogo con il titolo come nome;
- **nessun** primitivo contiene `rounded-md/lg/xl/2xl`.

Verificato che non sia un test vacuo: rotto di proposito un `rounded-pill` in `rounded-lg` e tolto
`tap-target` da `Button`, due test falliscono; ripristinato, tornano verdi.

Non copre il comportamento (focus trap, click): per quello serve un DOM, ed è un altro lavoro.

### Lotto 4 — due regressioni mie, trovate guardando

1. **`min-width: 44px` sulle icone ha rotto l'header a 390px**: sette icone da 44 + titolo non ci
   stanno, e il nome dell'app spariva. La regola giusta distingue i due casi: un bottone **con
   testo** può crescere (`min-height`), un bottone **quadrato** no — lì la scatola resta e si
   allarga l'area che risponde, con `::after { inset: -0.25rem }` (36 + 8 = 44). Era esattamente
   il trucco scritto a mano nell'header: ora è un'utility.
2. **`hidden` sul `Chip` non ha funzionato**: il Chip ha `inline-flex` fra le sue classi e vince
   per ordine nel foglio, non per ordine nell'attributo — la stessa trappola dei toni. Il
   `hidden` va sul **contenitore**. Terza volta in questa revisione; vale come regola: mai
   aggiungere una classe che contraddice una classe base del primitivo, wrappare.

### Lotto 5 — il comportamento, non solo il markup

`happy-dom` (una dipendenza, niente da compilare) e un file `dom.ts` che registra i globali a mano:
`@happy-dom/global-registrator` è un progetto a parte e non serve. `IS_REACT_ACT_ENVIRONMENT`
acceso, altrimenti React 19 trasforma i warning di `act` in fallimenti.

Due file, 10 test:

- `focusTrap.test.tsx` — il focus entra all'apertura, `Tab` dall'ultimo torna al primo, `Shift+Tab`
  al contrario, `Escape` chiama `onClose`, alla chiusura il focus torna a chi aveva aperto, e con
  `attivo` falso l'hook non tocca né focus né tastiera.
- `interaction.test.tsx` — `Chip` con `onClick` chiama la funzione e senza `onClick` **non esiste
  un bottone** nel documento; `IconButton` disabilitato non chiama niente.

Verificato non vacuo: tolto il ripristino del focus in `useFocusTrap`, un test fallisce.

Limite noto: `happy-dom` non fa layout, quindi non si può verificare "il bottone è visibile" né
misurare bersagli. Per quello l'unica prova resta il browser, e ce l'ha detto: è così che sono
state trovate le due regressioni dei 44px.

### Lotto 5 — `ChatWorkspace` letto: le letture fallivano in silenzio

Leggendo il file (1.376 righe) invece di lavorarci dentro a pezzi, è emerso un pattern:

| percorso | prima | ora |
|---|---|---|
| carica conversazioni | `if (!res.ok) return;` | toast «Impossibile caricare le conversazioni» |
| carica messaggi | `if (!res.ok) return;` | toast «Impossibile caricare i messaggi» |
| pagina precedente | `if (!res.ok) return;` | toast + `loadingMore` azzerato nel `finally` |
| rete assente (tutte e tre) | promessa rifiutata, schermo vuoto e muto | toast «Rete non raggiungibile: riprova» |

**Le scritture avevano il toast, le letture no.** Un 500 lasciava la chat vuota, indistinguibile da
una conversazione nuova: il difetto più difficile da diagnosticare per chi lo subisce.

E `HistoryDrawer` non catturava il `throw` di `onRenameChat`: l'intenzione era «resta in modifica
per riprovare», il risultato era una promessa rifiutata non gestita nel log della console. Ora il
`catch` c'è, con il commento che dice perché non rilancia.

Le 59 `<button>` che restano sono superfici proprie e passano i controlli che si possono fare
senza guardare: **tutte** hanno `type` (nessuna invia un form per sbaglio), nessuna icona senza
`aria-label`, nessun `div` con `role="button"` senza gestione di Enter/Spazio.

## La cornice nuova: dove vive lo stato (deciso il 13/12/2026, **implementato**)

Tre colonne e nessuna barra sopra: a sinistra la cronologia (collassabile, con il rail degli agenti
quando ce n'è più di uno), al centro la superficie, a destra il pannello del plugin, e in alto a
destra **una pillola flottante** con le tre voci (`Chat` · `Libreria` · `File`). Il prototipo resta
su `/__dev/shell` (`web/src/core/proto/OpenBotProto.tsx`, con la sua `ProtoTopBar`), ma la cornice vera è
`AppWorkspace` + `AppSidebar` + `AgentRail` + `FilePage` + `SettingsDialog`, con le regole pure in
`web/src/core/layout/shell.ts`.

**Niente top bar** (14/12/2026, dal prodotto). La barra da 56 px faceva due danni: attraversava
tutta la larghezza e **tagliava in due il pannello** del plugin (che è una colonna a tutta altezza,
non un riquadro sotto un titolo), e si mangiava una riga di schermo per dire una cosa già scritta
altrove. Al suo posto:

- **l'identità** (marchio, nome dell'app, la sua riga) sta in cima alla colonna di sinistra, che è
  il posto in cui si guarda per sapere dove si è;
- **le superfici** sono una pillola **flottante** in alto a destra, sopra la chat, con ombra sua;
- quando il pannello è aperto la pillola **arretra della sua larghezza** (`--panel-width`, quindi
  segue anche il trascinamento) e perde le etichette: ferma al bordo della finestra copriva la
  testata del pannello — lo stesso difetto della top bar, in miniatura;
- su telefono i comandi flottanti sono due: la cronologia in alto a sinistra, la superficie nella
  barra in basso (dove il pollice arriva).

La chat ci guadagna lo spazio che la barra occupava: i messaggi hanno `pt` quanto basta perché la
pillola non copra la prima riga, e nient'altro.

**Dove si salva cosa** — tre posti, con criteri diversi:

| stato | dove | perché |
|---|---|---|
| superficie (chat/libreria/file), scheda, chat aperta | **URL** (`/books/libreria`, `/books/file/artefatti`) | è navigazione: indietro, refresh e link devono funzionare |
| agente attivo, quando non c'è una chat | **URL** (`/fitness/a/dietitian`) | con una chat aperta si deriva da lei (`chat.agentId`): l'agente è una **conseguenza** di una delle due fonti, non un terzo posto |
| ultimo agente usato | **`localStorage`**, chiave `fuegolab:agent:<userId>:<appId>` | è memoria del dispositivo, non navigazione: si usa **solo** quando l'URL non dice niente (`/fitness` nudo) |
| sidebar collassata, larghezza pannello | **`localStorage`**, chiave `fuegolab:shell:<userId>:<appId>` | è chrome del dispositivo, non contenuto |
| ricerca, drawer mobile, full screen | **da nessuna parte** | full screen persistito = ricarichi e la chat è sparita senza motivo |

Due trappole: la larghezza salvata va **clampata al mount e al resize** (salvi 720, riapri su 1024 e
il pannello mangia tutto), e la chiave deve contenere `userId` (due account nello stesso browser si
scambierebbero il layout) — quindi si legge **dopo** il login.

**Più agenti nella stessa app** (ticket 158, 13/12/2026). Un'app può dichiarare più agenti
(`fitness`: coach e dietista, domini separati e dati condivisi). Il rail da **56 px** a sinistra
(`AgentRail`) sceglie l'agente: in cima il **marchio** (che è il tasto indietro), subito sotto il
comando che apre e chiude la cronologia, poi un bottone per agente, in fondo l'ingranaggio. È la
colonna che prima restava alla sidebar collassata — con un agente solo **non compare**, e `books`
resta identica. La cronologia entra in una seconda colonna da 240 px, già filtrata sull'agente
attivo: un agente e le sue chat sono la stessa cosa. A cronologia chiusa resta il rail, quindi si
cambia agente anche senza la lista.

**Il marchio fa una cosa sola, e la fa in tutte e due le forme: torna al Launcher.** Con più agenti
era una «casa» in fondo alla colonna e il marchio chiudeva la cronologia; con uno solo era il
marchio a riaprirla. Due gesti per la stessa cosa, in due posti, e chi imparava il rail su
`fitness` sbagliava su `books`. Chiudere la colonna è un **comando suo**, con la sua icona, che
cambia nome con lo stato (`Richiudi la barra` / `Apri le conversazioni`): un comando, un effetto.

**Chi sta dove, senza doppioni.** Con il rail accanto, Launcher e impostazioni stanno **solo** là, e
la colonna da 240 px tiene ciò che le appartiene: l'identità dell'app (nome e riga) e la cronologia.
Senza rail (un agente solo) il marchio sta in testata e la colonna tiene tutto.

Chiusa, la colonna è **una barra di icone, ognuna col suo nome in un popup**: il marchio (indietro),
il comando che riapre, la nuova chat e, in fondo, le impostazioni. Due tentativi sbagliati prima di
questo: quattro simboli **muti** (chi voleva la cronologia premeva «nuova chat»), e un'unica
striscia-bottone (apriva, ma non lasciava fare nient'altro senza due click).

Il marchio **è l'icona dell'app** (`/icons/icon-192.png`, la stessa del manifest, della favicon e
della PWA), non una lettera disegnata nel codice: una «F» in un cerchio d'accento era un segno
*simile* a un marchio. A 36 px — nella testata, nella striscia chiusa e nel rail — perché sotto i
32 il disegno dell'icona si chiude e diventa una macchia.

**Il popup non è il `title` del browser** (`web/src/core/ui/Tooltip.tsx`): quello arriva dopo un secondo,
lo disegna il sistema operativo e non ha i token del tema. È un `span[role=tooltip]` che compare
su `hover` **e** su `focus-within`, quindi anche da tastiera, senza una riga di JavaScript: un
popup che costa un render per ogni passaggio del puntatore sarebbe la cosa più lenta del rail. È
`aria-hidden` perché ripete l'`aria-label` del bottone che avvolge, e `pointer-events-none`
perché non deve rubare il puntatore a ciò che descrive.

Due trappole trovate guardando: un contenitore con `overflow-y-auto` taglia **anche** in
orizzontale (i popup degli agenti uscivano mozzati), e un popup dentro un rail con `z-20` finisce
**sotto** la colonna accanto anche con `z-50` — il contesto di stacking lo decide il padre, quindi
il rail sta a `z-40` e la colonna a `z-20`.

**Lo stacco non è un colore in più.** Colonne e pannello non inventano una tinta: sono la
superficie, e a staccarle dalla tela sono il **filo** (`0 0 0 1px`) e l'**ombra** dal lato della
chat (`--shadow-sidebar`, `--shadow-panel`, specchiate). Tingerle è stato il tentativo sbagliato:
più scure del fondo sembravano un buco, più chiare un blocco sopra i propri controlli. La tela è
già più profonda della superficie, quindi il contrasto c'è — quello che mancava era il bordo.
L'ombra è specchiata perché la luce arriva da dove sta la chat, e vale per **tutte** le colonne:
cronologia, rail degli agenti, pannello della Libreria, cassetto su telefono.

**Una cucitura sola.** Con il rail accanto le colonne di sinistra sono due, e ognuna con la sua
ombra faceva una striscia doppia sul bordo (l'ombra del rail più quella della cronologia, a 20 px di
distanza): la prima cosa che si vedeva. L'ombra sta sul **gruppo** che le contiene, non sui pezzi;
il filo è allo 0,085 di opacità, l'ombra è larga e sfocata. Due regole, quindi: l'ombra appartiene
al bordo esterno del gruppo, e il filo non è mai nero (è sempre la tinta del tema).

Su **telefono** il rail non esiste, quindi il marchio e le impostazioni restano nella sidebar a
vista piena: lì sono l'unico posto. Gli agenti, sul telefono, sono una riga di avatar in cima a
quella vista.

L'URL impara un prefisso **esplicito**: `/fitness/a/dietitian` (mai `/fitness/dietitian`, che
colliderebbe con le parole riservate `chat`, `file` e con il segmento del pannello). Con una chat
aperta l'agente **non** si scrive: si deriva da `chat.agentId`, e l'URL resta `/fitness/chat/<id>`.
Il prefisso si consuma prima di leggere la superficie, quindi un agente chiamato `file` non diventa
mai la pagina File; un id che il manifest non conosce ricade sul primo senza rompere niente.

Il cambio agente **non rimonta la chat** (lo stream SSE vive lì): la cornice apre l'ultima chat di
quell'agente, o nessuna, passando dal canale che parla a `ChatWorkspace` (`selectChat`). Un solo
scrittore per verso, come per l'URL.

**Il clamp misura la colonna del contenuto**, non la shell: `panelMaxWidth` riceve la larghezza che
resta dopo rail e cronologia (1024 − 56 − 240 = 728), quindi al pannello restano 408 px e alla chat
esattamente i `CHAT_MIN` = 320. Misurando la shell intera il pannello arrivava a 704 e alla chat
restavano 24 px: il difetto si vede solo con due colonne, ed è per questo che la misura sta su un
`ResizeObserver` della colonna (che si allarga anche quando la cronologia si chiude).

### La pillola: una forma, due usi (13/12/2026, dal prodotto)

La pillola a segmenti non è un ornamento: è **il** modo con cui la cornice dice «qui puoi stare in
uno di questi posti». Due usi, una sola forma:

| dove | segmenti | cosa cambia |
|---|---|---|
| flottante in alto a destra | `Chat` · `Libreria (n)` · `File (n)` | la superficie |
| in cima alla cronologia | `Recenti` · `Archiviate (n)` · `Cerca` | cosa mostra la colonna |

Regola unica (`SegmentedControl`, prop `collapseInactive`): **il segmento attivo porta icona e
nome, gli altri solo l'icona**. Il nome resta nel `title` e nell'`aria-label`, quindi non si perde
niente per chi usa uno screen reader, e tre etichette affiancate smettono di mangiarsi 260 px per
dire dove sei già. Il conteggio compare solo se è un dato (zero non si scrive).

**Il segmento acceso è una superficie, non un colore** (14/12/2026). Prima era `bg-accent
text-accent-fg`: con il pannello aperto sullo stesso schermo convivevano **sei** elementi rossi
pieni (Recenti, Libreria, Letti, Tutti, i badge dei voti, Invia) — e un colore che segnala sei cose
non ne segnala nessuna. Ora l'attivo è `bg-surface` + `shadow-soft` sul binario beige, con testo
primario: si alza di un gradino, come una scheda. **L'accento pieno resta all'azione primaria**
(Nuova chat, Invia, il comando che conferma) e allo stato «sto lavorando» (spinner, puntino della
proposta in attesa).

Terza regola, quando lo spazio è poco: **col pannello aperto la pillola perde tutte le etichette**
(`iconsOnly`), attivo compreso — il nome del posto in cui sei è scritto nella testata del pannello.
A 1024 px con il pannello aperto alla chat restano 320 px: una pillola con tre etichette ne
occupava il 70%. A 1024 px con il pannello aperto alla chat restano
320 px: una pillola con tre etichette ne occupava il 70%.

Perché «Cerca» è un segmento e non un campo sempre aperto: prima il campo stava sopra la lista e
«Archiviate» in fondo, **in una posizione che dipendeva da quante chat avevi** — più chat, più in
basso il comando, fino a uscire dallo schermo. Cercare è una vista come le altre, non un secondo
meccanismo di lettura della stessa lista: il campo appare solo nella vista `Cerca`, e il testo di
ricerca non si porta dietro nelle altre (filtrare di nascosto è peggio che non filtrare).


## Fluido e aggiornato (due requisiti, tre regole)

1. **Il drag non passa da React.** Durante il trascinamento si scrive solo una CSS var sul nodo
   (`--pw`), `setState` una volta al `pointerup`. Un `setState` per `pointermove` re-renderizza la
   chat a 60–120 fps.
2. **Il collasso non anima `width`.** Si muove la sidebar con `translate` e il contenuto compensa:
   animare la larghezza rifà il layout dell'albero intero, widget compresi.
3. **La chat non si smonta mai.** Non è performance, è correttezza: lo stream SSE vive dentro
   `ChatWorkspace`, e smontarlo a metà turno **perde la risposta**. Le superfici si nascondono
   (`hidden` + `inert`).

Come sono fatte, in concreto (13/12/2026):

- **Un solo scrittore per verso.** Il drag scrive `--panel-width` sul nodo del pannello (non sulla
  cornice: un re-render durante lo stream rimetterebbe l'inline della cornice) e fa `setState` una
  volta al `pointerup`. Misurato: 120 `pointermove` in 2 s → **0–1 long task**, quello dell'ultimo
  commit, non uno per frame.
- **URL → chat** lo fa `ChatWorkspace` (quando l'id nell'URL cambia); **chat → URL** lo fa la cornice
  solo su un **evento** (`onChatActivated`, cioè una chat appena creata). Due effetti speculari su
  «activeChatId ≠ id nell'URL» si rincorrono, e React lo dice con «Maximum update depth exceeded».
- **Il collasso** non trasla più niente: sono **due forme** dello stesso componente. Espansa è la
  colonna da 240 px; chiusa *è* la striscia da 56 px con le sue icone e i loro popup. La versione a
  `translate` faceva scivolare il pannello da 240 dentro una finestra da 56: il contenuto usciva
  tagliato e le icone del rail finivano fuori schermo — sembrava un'animazione rotta perché lo era.
  Con l'app a **più agenti** la colonna chiusa non si disegna affatto (i 56 px sono del rail degli
  agenti, e due rail sarebbero una colonna in più).

**Aggiornamento**: una sola regola — *una superficie si rilegge quando diventa visibile* (refetch
della **sola** superficie attiva al cambio, più `visibilitychange`/focus), e **invalidazione di
tutte** dopo una mutazione (una conferma HITL tocca libri, artefatti e conteggi insieme).

Oggi l'app è configurata al contrario: `staleTime: 30s`, `refetchOnWindowFocus: false`, e **tre
meccanismi** per la stessa cosa (React Query per i libri, `revision` per gli artefatti, `skipNext`
per i messaggi). Si unificano su React Query: la freschezza diventa una conseguenza
dell'invalidazione, non di impianti a mano.

**Il caso che si dimentica**: i widget usano `Query()` e risolvono al mount. Con il pannello sempre
montato, il widget **non si rilegge** tornando sulla libreria: serve una `dataVersion` che cambia
con l'invalidazione e va come `key` al renderer. Il widget si ridisegna, il pannello no.

**Come si dimostra**: `PerformanceObserver` su `longtask` durante 2 secondi di drag + conteggio dei
frame oltre 20 ms (se non ci sono long task, è fluido); e un libro aggiunto via HITL che deve
comparire su Libreria **e** File senza refresh manuale.
