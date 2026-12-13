# Ticket 156 — metà economica: una riga di misura per turno

## Obiettivo (una frase)

Oggi non sappiamo **quanto costa un turno**: durata, tempo dei comandi, token, esito. Sul `mate`
questo significa non sapere se una chat è lenta per il modello, per il sandbox o per il disco.

**Solo la metà «misura».** L'altra metà del ticket (i processi di un turno come gruppo che si spegne
con il turno, `setsid`/`SIGTERM`/`SIGKILL`, la chiusura pulita su `SIGTERM` del server) **non si fa
qui**: si fa quando vedremo un processo lasciato in giro, e va in un ticket suo. Se ti accorgi che la
misura non si può fare senza toccare i processi, **fermati e chiedi**.

Leggi `.scratch/wayfinder/tickets/156-processi-dei-turni.md`, sezione `## Acceptance`, e prendi solo
i punti sulla riga `[turn]` e sul report.

## Cosa implementare

1. **Una riga `[turn]` per turno finito**, JSON su stdout (il log che già esiste), con:
   `turnId`, `appId`, `agentId`, `provider`, `status`, `errorCode`, `elapsedMs`, `turnMs`, `toolMs`,
   `commands`, `requests`, `tokens: { cached, uncached, created }`.
   **Nessun contenuto di messaggio, nessun percorso di file**: è un log, non un archivio.
2. **`server/scripts/turn-report.ts`** + `bun run turns:report <file>`: legge uno o più file di log,
   stampa una tabella **per agente** e **per esito**, con durata mediana e token medi.
3. **Un test** che verifica che `interrupted` **non** sia contato come `failed` nel report: è la
   differenza che rende il report utile (un timeout non è un bug del modello).
4. Se serve un campo nuovo nella riga, prendilo dove il dato esiste già (`chat_turns`,
   `ProviderEvent`, il registro dei turni) — **non** aggiungere tabelle se il dato è nel DB o
   ricavabile in memoria durante il turno. Se una metrica non esiste da nessuna parte, dillo nel
   report invece di inventarla.

## La nota di ripresa (facoltativa, se costa poco)

Alla ripresa dopo un `PROCESS_RESTART`, il turno nuovo può cominciare con una nota: *«il server è
stato riavviato, il workspace e i file sono intatti; i processi che avevi avviato non lo sono»*.
Falla **solo** se è una riga nel punto in cui il turno viene costruito. Se apre un cantiere, lasciala
fuori e scrivilo.

## Vincoli

- **Non toccare** `chat/turns.ts` nella parte di *stato* del turno: un altro slave (152) sta mettendo
  lì il drain della coda. Se devi agganciarti al momento in cui il turno finisce, fallo con **una
  chiamata sola** (`emitTurnMetric(...)`) e non riorganizzare la funzione. Se il conflitto ti sembra
  inevitabile, `slaves ask`.
- **Non toccare** `web/**`, `plugins/**`, `server/src/core/automation/**`, `server/src/core/chat/routes.ts`
  se non per una riga.
- Nessuna dipendenza nuova. Nessuna migrazione.
- Il gate `bun run gate:fourth-app` deve restare verde.

## Ambiente

Il worktree ha `data/` vuoto. Per una prova vera:

```bash
DATA_DIR=<repo-principale>/data DB_PATH=<repo-principale>/data/app.db PORT=3014 \
  bun --env-file=<repo-principale>/.env server/src/index.ts > /tmp/turn.log 2>&1 &
```

Poi un turno vero (browser o `curl` sulla porta `/api/v1`, che è già in piedi) e leggi `/tmp/turn.log`.
Login: `drill@fuegolab.local` / `drill-password-1234`.

## Comandi di verifica

```bash
bun run typecheck
bun test
bun run gate:fourth-app
```

## Cosa restituire nel report

1. File toccati, con una riga di motivo.
2. **La riga `[turn]` vera**, incollata da un turno reale (non un esempio inventato).
3. L'output di `bun run turns:report` su quel log.
4. Da dove viene ogni campo della riga (tabella: campo → fonte). I campi che non esistevano: dillo.
5. Esito dei tre comandi.
6. Cosa NON hai fatto e perché (in particolare: la metà processi, e se hai lasciato fuori la nota).
