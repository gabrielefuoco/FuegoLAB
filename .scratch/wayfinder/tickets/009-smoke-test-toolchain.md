---
id: 009
title: "Toolchain Bun e smoke test di Pi SDK con opencode-go"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: []
milestone: M0
created: 2026-12-08
closed: 2026-12-09
---

## Question

Prima di scrivere il Core: l'SDK installa, compila e **risponde** su questa macchina con il provider
che uso già (opencode-go)?

## Material

- `docs/spec/01-core-backend.md` (stack e versioni)
- `docs/source/transcript.txt:7866-8099` (`package.json` di root/server/web)
- configurazione Pi già presente: `~/.pi/agent/{settings.json,auth.json,models.json}`

## Lavoro

1. `bun init` di prova in una cartella temporanea; installare `@earendil-works/pi-coding-agent`,
   `hono`, `drizzle-orm`, `better-auth`, `typebox` e annotare **le versioni risolte** (servono per i
   `package.json` reali).
2. Scrivere uno script `smoke.ts` (~30 righe) che crea una sessione con un custom tool fittizio e
   stampa i delta di testo di una risposta. Eseguirlo con `PI_CODING_AGENT_DIR` puntato a una **copia**
   di `~/.pi/agent` (mai l'originale: l'SDK potrebbe riscriverla).
3. Annotare: il modello scelto da solo, la latenza del primo token, la forma degli eventi ricevuti, e
   cosa succede con un tool che restituisce una stringa.
4. Verificare che `bun test` e `bun --cwd` funzionino su Windows come li usano gli script del PDF.
5. Ripetere il punto 2 **dentro `oven/bun:1-slim`** con Docker: quello è l'ambiente di produzione.

## Done when

`docs/research/smoke-pi-sdk.md` esiste con: versioni risolte, output dello script (prima e ultima riga),
eventi osservati incollati, e la risposta secca a «l'SDK funziona su Windows e nel container?».
Il file `smoke.ts` resta in `docs/research/` come riferimento riutilizzabile.

## Risks

- Se l'SDK richiede `HOME` scrivibile o percorsi POSIX, su Windows servirà un workaround (o si sviluppa
  dentro il container, cambiando il ticket *Ambiente di sviluppo*).
- Usare la cartella `~/.pi/agent` reale può corrompere la configurazione della CLI: sempre una copia.

## Aggiornamento (2026-12-08) — parte del lavoro è già stata fatta

La ricerca sull'SDK (ticket chiuso *Superficie API reale di Pi SDK*) è stata eseguita **con codice**, non
solo leggendo: l'installazione globale v1.8.0 è stata usata per creare sessioni reali su Windows, con
`agentDir` copiato, senza nessun `prompt()` (zero token).

Già dimostrato in `docs/research/pi-sdk-api.md` §10:

- `noTools: "all"` da solo lascia **zero** tool attivi: serve anche `tools: [...]`. Verificato con quattro
  varianti e con `getActiveToolNames()`.
- il modello si risolve da `agentDir` copiato (`gemini-4-argon` dai settings), offline.
- `SessionManager.create(cwd, customDir)` crea il JSONL nella directory indicata.
- `getContextUsage()` funziona senza messaggi; `session.systemPrompt` riceve un blocco `<cwd>` aggiunto
  dall'SDK anche con `appendSystemPromptOverride: () => []`.

**Resta da fare in questo ticket** (non è più «verificare le firme», è «verificare un run»):

1. Installare le dipendenze **nel repo** (`bun install`) e fissare le versioni nei `package.json`.
2. Uno smoke test con un `prompt()` vero e un tool che viene effettivamente chiamato: verificare che
   `agent_settled` arrivi una volta, dopo i `tool_execution_end`, e che `prompt()` risolva dopo di lui.
3. Ripetere dentro `oven/bun:1-slim`: è l'ambiente di produzione, e `bun:sqlite` + SDK su Windows possono
   comportarsi diversamente (path, HOME, permessi).
4. Verificare che senza rete la sessione si crei comunque (già visto su Windows) e che un `prompt()` senza
   provider raggiungibile produca un errore leggibile, non un hang.

## Resolution

`docs/research/smoke-pi-sdk.md`, con gli script in `docs/research/smoke/`. Eseguito su Windows e in
`oven/bun:1-slim`, con un **run vero** (tool call + risposta, ~3,5 s, ~420 token).

**Le quattro domande hanno tutte risposta:**

1. `agent_settled` è il segnale giusto: **sì**, arriva **una volta** per turno, **dopo**
   `tool_execution_end`/`turn_end`/`agent_end`. `message_end` arriva 5 volte e `turn_end` 2: chiudere su
   `message_end` avrebbe troncato il turno al primo tool call.
2. `prompt()` risolve **subito dopo** `agent_settled`.
3. **`session.abort()` non fa rigettare `prompt()`**: risolve normalmente dopo
   `agent_settled { aborted: true }`, e `getLastAssistantText()` restituisce il parziale. Questo
   **corregge** un mio timore precedente (G-40): il testo generato non si perde, va solo salvato.
4. Il container si comporta come Windows per SDK e `bun:sqlite` (pragma identici: `wal`, `1`, `5000`),
   con una differenza importante: su `agentDir` montata `:ro`, `FileAuthStorageBackend` e `FileModelsStore`
   tentano un `mkdir *.lock` e falliscono (`EROFS`). In produzione `agentDir` è nostra e scrivibile,
   quindi non è un problema — ma `noExtensions: true` e `modelsPath: null` vanno comunque passati.

**Trappola trovata**: `DefaultResourceLoader` senza `noExtensions` esegue `npm install` dentro `agentDir`
se il `settings.json` elenca pacchetti (~41 s al primo avvio). Per un agente di dominio è da evitare
sempre: non vogliamo che l'app installi estensioni.

**Versioni risolte** (per i `package.json` del ticket 015): `@earendil-works/pi-coding-agent` 1.8.0 ·
`hono` **5.0.0** (non 4.x come diceva la spec) · `drizzle-orm` 0.45.4 · `better-auth` 1.7.30 ·
`typebox` 1.4.8 diretta (l'SDK usa internamente 1.3.27) · `typescript` 7.0.2.
