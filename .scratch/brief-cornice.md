# La cornice nuova: sidebar, top bar leggera, pannelli, persistenza

## Obiettivo (una frase)

Sostituire la cornice attuale (`AppHeader` + `WorkspaceShell`) con quella decisa nel prototipo:
sidebar a sinistra collassabile con la cronologia, top bar con **solo** identità dell'app e
superficie, pannello affiancato ridimensionabile, pagina «File» a due schede, impostazioni in un
popup centrato.

## La fonte di verità visiva

`web/src/core/layout/ShellProto.tsx` — il prototipo, già visto e approvato. **Riproducilo**, non
reinventarlo: stesse proporzioni, stesse distanze, stessi stati. Attenzione a due cose che il
prototipo fa e che vanno mantenute:

- **stile morbido**: niente `border border-subtle` su tabelle, liste e pannelli. Superfici
  `bg-surface` + `shadow-soft`, separazioni con `shadow-[0_1px_0_0_var(--border-subtle)]` o un
  fondo `bg-canvas` dietro ai gruppi, come la card dei widget in chat;
- **pillola con icone e nomi brevi** (`Chat` · `Libreria` · `File`).

Leggi anche `DESIGN.md`, sezione «La cornice nuova: dove vive lo stato», per il perché delle regole.

## Cosa implementare

1. **Sidebar** (desktop, `w-60` ↔ `w-14`), in questo ordine: indietro al Launcher, `FuegoLAB`,
   chevron di collasso; `Nuova chat`; **campo di ricerca**; lista raggruppata `Oggi · Ieri · Ultimi
   7 giorni` con titolo, orario e `ctx`; **stato per chat** (puntino accent se `pendingCount > 0`,
   spinner se il turno sta girando); voce `Archiviate · n` in fondo; `Impostazioni` in fondo.
   **Collassata non mostra le chat**: solo indietro, nuova chat, «conversazioni» (che riapre la
   barra), impostazioni.
2. **Top bar**: titolo = **nome dell'app**, `Chip` con il nome dell'agente, sottotitolo; a destra la
   pillola a tre voci. **Spariscono** i sette controlli di oggi (skill, file, artefatti, cronologia,
   tema, nuova chat: non devono più essere lì).
3. **Pillola** — semantica: `Chat` = solo chat; `Libreria` = chat **più** pannello affiancato;
   `File` = pagina che sostituisce la chat.
4. **Pannello Libreria**: maniglia ridimensionabile (300–720px), full screen, chiudi.
   **Durante il drag scrivi solo una CSS var sul nodo** e fai `setState` **una volta** al
   `pointerup`: un `setState` per `pointermove` re-renderizza la chat a 60–120 fps. Maniglia con
   `role="separator"`, `aria-valuenow/min/max`, frecce da tastiera.
5. **Pagina File**: due schede (`File e skill` · `Artefatti`), ognuna a vista piena. Nella scheda
   File: workspace + **skill dell'agente** (oggi sono una sheet: spostale qui).
6. **Impostazioni**: **popup centrato** (non sheet laterale), due gruppi — `Profilo` (solo «Modello e
   agenti attivi — in arrivo» e una riga che dice che tema/accento/uscita si cambiano dal Launcher)
   e `Agente` (file/skill/artefatti, cronologia). `Escape` chiude, focus trap come gli altri modali.
7. **Mobile**: bottom bar a **tre** voci (Chat · Libreria · File); la sidebar è una vista piena che
   entra **da sinistra** con l'animazione sopra tutto; a pannello aperto la chat si nasconde (vista
   piena del pannello), e il pulsante «espandi» non c'è.
8. **Persistenza**:
   - **URL**: superficie, scheda e chat aperta (`/books/libreria`, `/books/file/artefatti`,
     `/books/chat/<id>`). Indietro/avanti e refresh devono funzionare.
   - **`localStorage`**, chiave `fuegolab:shell:<userId>:<appId>`: sidebar collassata e larghezza
     pannello. **Clampa la larghezza al mount e al resize** (`min(salvata, spazio - minimoChat)`):
     salvi 720 su un 1024 e il pannello mangia tutto.
   - **Niente**: ricerca, drawer mobile, full screen.

## Vincoli (importanti, li verifico)

- **La chat non si smonta mai.** Lo stream SSE vive dentro `ChatWorkspace`: smontarlo a metà turno
  **perde la risposta**. Le superfici si nascondono (`hidden` + `inert`), non si smontano.
  Provalo: manda un messaggio, passa a `File` mentre risponde, torna: la risposta deve essere
  arrivata.
- **Il collasso non anima `width`**: usa `translate` sulla sidebar e compensa il contenuto. Animare
  la larghezza rifà il layout di tutto a ogni frame.
- **Non toccare** `server/**`, `server/drizzle/**`, `plugins/*/server/**`, `data/**`.
- **Non toccare** il codice dei dati: `web/src/core/artifacts/**`, `web/src/core/chat/useChatStream.ts`,
  `chatState.ts`, `plugins/*/web/**`. Li sta facendo un altro slave; un hook `useSurfaceRefresh` e
  un `dataVersion` arriveranno da lì e li collego io.
- Riusa i primitivi esistenti (`Button`, `IconButton`, `Chip`, `ListRow`, `SegmentedControl`,
  `useFocusTrap`): non riscriverne una versione locale.
- Il gate `bun run gate:fourth-app` deve restare verde.

## Come lavorare (ambiente)

Il worktree ha `data/` vuoto: senza il DB del repo principale non vedi i libri. Avvia server e web
**puntando al DB principale** e su porte libere:

```bash
DATA_DIR=<repo-principale>/data DB_PATH=<repo-principale>/data/app.db PORT=3001 \
  bun --env-file=<repo-principale>/.env server/src/index.ts &
bun run --cwd web dev --port 5174
```

Login di prova: `drill@fuegolab.local` / `drill-password-1234` (26 libri). Playwright è disponibile
via `py -3` (Python): usalo per gli screenshot, non per fidarti dell'occhio.

## Comandi di verifica (devono passare tutti)

```bash
bun run typecheck
bun test
bun run gate:fourth-app
bun run build:web
```

## Cosa restituire nel report

1. File toccati, una riga di motivo ciascuno.
2. **Screenshot**: desktop 1360×880 (chat, libreria affiancata, full screen, pagina File, popup
   impostazioni) e mobile 390×844 con `has_touch=True` (chat, bottom bar, sidebar aperta, pagina
   File). Salvali in `.shot-cornice/` dentro il worktree e cita i percorsi.
3. Prova dello stream: com'è andata la verifica «passa a File durante la risposta».
4. Prova del drag: nessun `setState` per `pointermove` (incolla il pezzo di codice).
5. Esito dei quattro comandi.
6. Cosa NON hai fatto e perché. Se un vincolo è impraticabile, **fermati e chiedi** (`slaves ask`),
   non aggirarlo.
