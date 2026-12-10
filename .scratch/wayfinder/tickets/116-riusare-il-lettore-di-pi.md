---
id: 116
title: "Riusare il lettore di Pi invece del nostro lettore di allegati"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [114]
milestone: D2
created: 2026-12-10
closed: 2026-12-10
---

## Question

Per leggere gli allegati abbiamo scritto `read_attachment` (~120 righe): legge solo
TXT/MD/CSV/JSON, tronca a 200k caratteri, per i binari restituisce i metadati. Il Pi SDK
però **ha già** uno strumento `read` che legge testo e immagini (blocchi immagine, con
ridimensionamento automatico), tronca a 2000 righe / 50 KB e supporta `offset`/`limit`
per i file lunghi.

Riscrivere quel meccanismo è lavoro sprecato: si può riusare, aggiungendo solo il
guardiano che al SDK manca.

## Material

- `@earendil-works/pi-coding-agent`: `createReadToolDefinition(cwd, options)` e
  `createReadTool` sono esportati dalla radice del pacchetto.
- `dist/core/tools/read.js`: tool `read` con parametri `path`, `offset`, `limit`;
  restituisce `{ type: "image", data, mimeType }` per le immagini.
- `dist/core/tools/path-utils.js`: `resolveToCwd` risolve i relativi sulla cwd **ma
  accetta path assoluti e `../`**: verificato, `../../../../etc/passwd` esce dalla root.
- `server/src/core/attachments/readTool.ts` — il nostro lettore da sostituire.
- `server/src/core/pi/sessionHost.ts` — dove si compone la lista dei tool.

## Lavoro

1. Costruire il tool con `createReadToolDefinition(sandboxDir)` e avvolgerlo: prima di
   delegare, risolvere il path e rifiutare tutto ciò che non sta in
   `<sandbox>/allegati/<userId>/` (niente path assoluti, niente `..`, niente file di
   altri utenti).
2. Registrarlo come `read` nei customTools di ogni sessione, al posto di
   `read_attachment`; etichetta italiana nello streaming.
3. Cancellare il nostro lettore e i suoi test superati; aggiornare le invarianti
   (tool attivi) e i fake della sessione.
4. Verificare dal vivo: CSV letto e citato nella risposta; immagine passata al modello
   (se il modello configurato non accetta immagini, va detto chiaramente, non nascosto).

## Acceptance / Done when

- Con un CSV allegato l'agente risponde sul contenuto, come prima.
- Con un'immagine allegata il modello la vede (o l'errore è esplicito e documentato).
- Un path fuori da `<sandbox>/allegati/<userId>` viene rifiutato, anche se il modello
  lo chiede esplicitamente.
- `bun run typecheck`, `bun test`, build e deploy verdi.

## Risks

- Le immagini richiedono un modello con vision: se non c'è, il blocco immagine può
  far fallire il turno. Serve una via d'uscita pulita.
- Il guardiano deve stare **prima** della risoluzione interna del SDK, altrimenti i
  suoi fallback (varianti NFD, virgolette curve) potrebbero aggirarlo.

## Resolution

Riusato il lettore del Pi SDK invece del nostro: `createReadToolDefinition(sandboxDir)`
dalla radice del pacchetto. Restituisce testo **e** blocchi immagine, tronca a 2000 righe /
50 KB, supporta `offset`/`limit`. Il nostro `read_attachment` (~120 righe) è stato cancellato.

L'unica cosa aggiunta è il guardiano che al SDK manca:

- `isInsideUserAttachments()` risolve il path **prima** di passarlo a Pi e accetta solo
  `<sandbox>/allegati/<userId>/`; niente `..`, niente path assoluti, niente file di altri
  utenti (`allegati/user-2/...` e `allegati/user-1-altro/...` sono rifiutati, non basta il
  prefisso testuale);
- il tool conserva nome `read` e i parametri di Pi, quindi i modelli lo conoscono già;
  l'etichetta italiana nello streaming resta («Leggo l'allegato...»).

**Verificato in produzione:**

- CSV allegato → l'agente risponde «il peso della Panca è 60 kg (accanto a Squat, 80 kg)»;
- PNG 64×64 allegato → l'agente chiama `read` e risponde «L'immagine è di colore **rosso**
  (un rosso acceso, uniforme)»: le immagini funzionano davvero con il modello configurato
  (`deepseek-v4.1-flash`), nessun lavoro extra;
- `/etc/passwd`: il modello si rifiuta da solo; il guardiano è coperto da test unitari
  (`tool.execute` con path esterni → errore «Percorso non consentito»).

Test: 186 verdi, 4 nuovi sul confinamento. Invariante aggiornata: `read` è ammesso perché
è il nostro, confinato; bash/write/edit/grep/find/ls restano vietati.
