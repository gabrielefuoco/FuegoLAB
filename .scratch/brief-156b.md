# Ticket 156, seconda metà — i processi di un turno come gruppo che si spegne

## Obiettivo

Una sessione per turno significa un processo Pi per turno. Due cose non hanno risposta:

1. **Cosa resta vivo quando il turno finisce?** Un comando `bash` lanciato dall'agente gira nel
   sandbox, ma i processi che *quel* comando ha generato (`pip install`, `ffmpeg`, un server avviato
   per sbaglio) non sono nel registro dei turni: nessuno li chiude. E quando il server riceve
   `SIGTERM`, i turni attivi vengono abortiti — ma i loro figli?

2. **La chiusura pulita del server**: smettere di accettare richieste, abortire i turni attivi con
   `PROCESS_RESTART`, chiudere i gruppi e i comandi del sandbox, chiudere il DB entro 5 s.

Leggi `.scratch/wayfinder/tickets/156-processi-dei-turni.md`, `## Acceptance`, e prendi **solo** i
punti sui processi (la misura è già fatta in `5d77d5b`: `[turn]` + `turns:report` — **non toccarla**).

## Cosa implementare

- **Ogni processo Pi nasce leader di un gruppo proprio** (`detached: true` su POSIX o `setsid`). Test
  che legge `/proc/<pid>/pgid == <pid>` e **salta su Windows** (lo sviluppo è su Windows: il test deve
  dichiararsi saltato, non fallire).
- **`dispose()` manda `SIGTERM` al gruppo, attende 2 s, manda `SIGKILL`**; un figlio lento non blocca
  la chiusura del turno. Test: un turno che avvia `sleep 300` non lascia il processo dopo `dispose`.
- **La distinzione server/comando**: un comando dichiarato *server* non viene ucciso a fine turno, uno
  normale sì. Se distinguerli costa troppo, **documenta la scelta «chiudiamo tutto»** nell'help del
  tool e nel report: la cosa inaccettabile è che sia casuale.
- **Shutdown**: `SIGTERM`/`SIGINT` → stop di accettazione, abort dei turni con `PROCESS_RESTART`,
  chiusura dei gruppi e dei comandi del sandbox, chiusura del DB **entro 5 s**. Misura il tempo e
  mettilo nel report.

## Vincoli

- **Non toccare** `observability/turnMetrics.ts`, `observability/turnReport.ts`, `chat/routes.ts` (la
  misura è appena entrata), `chat/headlessTurn.ts` (un altro slave ci lavora: ticket 154), né
  `db/schema.ts`/migrazioni (154 sta prendendo la `0013`).
- **Nessuna migrazione**: questa metà non ha bisogno di tabelle. Se ti serve, fermati e chiedi.
- Nessuna dipendenza nuova. Gate verde.
- Attenzione a Windows: `setsid` non esiste. Il codice deve funzionare (degradando) **anche** su
  Windows, perché è dove sviluppiamo; il *test* del gruppo può essere POSIX-only e saltato.

## Ambiente

```bash
DATA_DIR=<repo-principale>/data DB_PATH=<repo-principale>/data/app.db PORT=3017 \
  bun --env-file=<repo-principale>/.env server/src/index.ts &
```

## Cosa restituire nel report

1. File toccati, con una riga di motivo.
2. La prova del gruppo: `pgid` letto da `/proc` (o il motivo per cui il test è saltato).
3. La prova del `sleep 300`: comando, prima/dopo, e il tempo di chiusura del turno.
4. La decisione su *server vs comando normale*, con la sua motivazione.
5. Il tempo dello shutdown (5 s rispettati o no) e cosa succede a un turno attivo.
6. Esito di `typecheck`/`test`/`gate`.
7. Cosa NON hai fatto e perché.
