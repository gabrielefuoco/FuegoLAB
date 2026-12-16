# Pillola delle superfici: non deve spostarsi fra le tre pagine

Repo: `C:/Users/gabri/APP/multipiagent` (branch `master`, ultimo commit `2ea4a77`).
App in sviluppo: http://localhost:5173 (API su :3000, già accese). Login: `drill@fuegolab.local` / `drill-password-1234`.
Componente in questione: la **pillola delle superfici** = `[role="tablist"][aria-label="Superficie"]` (Chat / Libreria / File), resa da `SegmentedControl` dentro `web/src/core/layout/AppWorkspace.tsx` (`pillolaSuperfici`).

## Il difetto (parole dell'utente, tradotte)

«Per le pagine **chat** e **file** il pill switch sta **a destra** ed è perfetto. Per la pagina **libreria** (ma in generale per quella centrale) il comportamento cambia: si sposta al **bordo sinistro** della pagina stessa. Questo rovina l'animazione di switch e l'effetto generale: non va bene.»

Screenshot dell'utente (guardali tutti e tre, in quest'ordine):

1. **chat, giusto** — pillola in alto a destra della finestra:
   `C:\Users\gabri\AppData\Local\Temp\pi-clipboard-e868840a-ad1c-4094-8e28-3affff9748d4.png`
2. **file, giusto** — pillola in alto a destra:
   `C:\Users\gabri\AppData\Local\Temp\pi-clipboard-65741ee5-e7c3-465e-be17-a5358fce1a08.png`
3. **libreria, sbagliato** — la pillola finisce al bordo sinistro del pannello:
   `C:\Users\gabri\AppData\Local\Temp\pi-clipboard-794780d4-49cc-4101-ae40-6863fc61d0cc.png`

Causa: col pannello aperto (split) la pillola era stata messa in testata al **pannello**, ma allineata a **sinistra** (`<div className="min-w-0 flex-1">{pillolaSuperfici}</div>` più i pulsanti a destra). Così, passando da Chat a Libreria, la pillola salta dall'estrema destra della finestra al bordo sinistro del pannello.

## Cosa deve succedere

**La pillola sta sempre nello stesso punto dello schermo**: in alto a destra della **finestra**, con lo stesso inset destro della fascia (px-4 → 16 px dal bordo). Su tutte e tre le superfici:

- **chat** e **file** (pannello chiuso): nella fascia, `ml-auto` come adesso — non si tocca;
- **libreria** (pannello aperto, split, desktop): **dentro la testata del pannello ma allineata a destra**, così che il suo bordo destro coincida con quello della finestra (16 px) esattamente come nella fascia. I comandi del pannello (espandi / chiudi) stanno **alla sua sinistra**, non a destra: la pillola resta l'ultima cosa a destra.
- **overlay / mobile / tutto schermo**: casi invariati (lì la pillola non c'è o resta com'è oggi).

La testata del pannello quando ospita la pillola continua a **non ripetere** icona e titolo della superficie (né doppioni di icona, né titolo): la voce attiva della pillola porta già nome («Libreria») e icona. Il conteggio nella testata (se presente) va sistemato in modo che la riga stia anche a `PANEL_MIN = 320`: 192 (pillola) + 2 comandi 32 px + gap + padding 32 ≤ 320. Verifica la misura, non assumerla: se a 320 non sta, togli il conteggio dalla testata (quando la pillola è lì) o riduci i gap; non ridurre la pillola (deve restare 192 px e non muoversi).

## Verifica obbligatoria (è il cuore del task)

Misura con Playwright (`py -3`, non `python`) a **1360×880** e a **1500×900**, e per il pannello aperto anche a **1024×880** (se in split) e **320/420 di larghezza pannello**:

per ciascuna superficie (chat, libreria, file) prendi `document.querySelector('[role="tablist"][aria-label="Superficie"]').getBoundingClientRect()` e riporta `x` e `right`.

Deve valere:
- `right` della pillola **uguale in tutte e tre le superfici**, entro **1 px** (è l'invariante: la pillola non si muove di un pixel al cambio di superficie);
- nessuno sbordo: `scrollWidth === clientWidth` del pannello e della fascia, pillola interamente dentro il suo contenitore;
- nessun `button` annidato, nessuna unità interna nuova (usa i token).

## File

- `web/src/core/layout/AppWorkspace.tsx` — `pillolaSuperfici`, la fascia (`h-12 … px-3 md:px-4`), la testata del pannello (`h-14 … px-4`) e i suoi comandi.
- `web/src/core/ui/SegmentedControl.tsx` — solo se serve (non cambiare il conteggio dei segmenti né la larghezza 192).
- `web/src/core/layout/__tests__/*` e `web/src/core/ui/__tests__/render.test.tsx` — aggiungi un test d'invariante (se esiste già un test di “pillola”) come quelli esistenti.

## Vincoli di casa

- Italiano nei commenti e nei blocchi di commit; commenti brevi che dicono **perché**.
- Niente tooltip nativi `title=`, niente stati React per cose che il CSS può fare, niente `rounded-full` (token `rounded-control`/`pill`/`card`), spaziature su griglia da 4, pesi ≤ 600, niente `leading-*`.
- I simboli `@openuidev/*` vivono solo in `WidgetRenderer.tsx`/`OpenUIRenderer.tsx`.
- **Non fare commit, non fare deploy, non toccare `mate`**: lascia i cambi nel working tree. Non toccare `.scratch/` (è in `.gitignore`) salvo gli script che ti servono.
- Non cancellare né indebolire test esistenti.

## Comandi che devono essere verdi

```
bun run --cwd web typecheck
bun test
bun run ui:check --only=geometria
bun run gate:fourth-app
```

(`bun test` a volte sbaglia un fail isolato: rilanciato una volta torna verde. Se fallisce in modo stabile, indaga.)

## Report

Scrivi in `~/.herdr/slaves/reports/<runId>.md` (e nel campo `--files`) con:
1. file toccati e patch essenziale;
2. la **tabella delle misure** `x`/`right` della pillola per le tre superfici a 1360 e 1500 (e 1024 col pannello aperto), con lo scarto;
3. misure a pannello 320 (nessuno sbordo);
4. esito di typecheck / test / ui:check / gate;
5. come si presenta la testata del pannello ora (ordine dei controlli) e un ritaglio screenshot in `.scratch/slave-pillola-*.png`.
