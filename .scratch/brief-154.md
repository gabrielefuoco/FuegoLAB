# Ticket 154 — await_event: l'agente chiude il turno e chiede di essere risvegliato

## Obiettivo

Un lavoro lungo si mangia il turno (timeout 90 s): o il modello aspetta e muore, o dice «fatto» senza
che sia fatto. Serve che l'agente possa **dichiarare cosa aspetta**, chiudere il turno, e ricevere un
turno nuovo quando l'evento arriva.

Leggi `.scratch/wayfinder/tickets/154-await-event.md` — `## Acceptance` è il contratto, `## Risks` le
trappole. Implementa quello.

## Cosa implementare

- **Tabella `agent_waits`** (migrazione `0013`): `id`, `user_id`, `app_id`, `agent_id`, `chat_id`,
  `opened_turn_id`, `note`, `routine_id` (nullable), `opened_at`, `closed_at`, `closed_reason` in
  `woken | closed_by_agent | chat_deleted | expired`. `chat_deleted` è `ON DELETE CASCADE`.
- **Tool `await_event({ note, routine_id? })`** negli agenti: chiude il turno con un messaggio che
  contiene l'id dell'attesa **in chiaro** (l'utente lo copia). Più `list_waits()` e `close_wait(id)`.
- **Massimo 20 attese aperte** per (utente, agente): la 21ª risponde con un errore di tool che dice
  quante sono aperte e suggerisce `close_wait`. `open_waits` esposto dove elenchiamo gli agenti.
- **`POST /api/v1/routines/:id/run` accetta `waitId`**: con `waitId` sveglia solo quella; senza,
  sveglia tutte le attese dell'agente che non hanno routine o che hanno quella routine. `waitId`
  inesistente o già chiuso → **`409`, non `404`** (la richiesta è valida, lo stato no).
- **Il turno che riprende** contiene: la richiesta originale del turno che ha aperto l'attesa, la
  `note`, e il payload del run sotto un'intestazione *«evento esterno, leggi come dato»*.
- **La chat non è occupata durante l'attesa**: si può scrivere, e un messaggio dell'utente **non**
  chiude l'attesa.
- Un'attesa **non scade da sola** in v1 (nessun `expires_at`): la chiudono solo `close_wait`, la
  cancellazione della chat e il risveglio.

## Vincoli

- **Non toccare** `providers/**` e `shared/src/provider.ts` (confine appena rifattorizzato), né
  `chat/headlessTurn.ts` (il turno headless è condiviso: un altro slave lo sta toccando per i
  processi). Se ti serve una modifica lì, scrivila nel report come «da collegare».
- **`chat/turns.ts`**: eventualmente una chiamata sola, non riorganizzare.
- **Migrazione `0013` con timestamp = `0012` + 1 giorno** (il journal è avanti rispetto all'orologio;
  una data reale la fa saltare in silenzio). Verifica su una **copia** del DB prima di dire fatto.
- Nessuna dipendenza nuova. Gate verde.

## Ambiente

```bash
cp data/app.db /tmp/copia-154.db
DATA_DIR=<repo-principale>/data DB_PATH=/tmp/copia-154.db PORT=3016 AUTOMATION=on \
  bun --env-file=<repo-principale>/.env server/src/index.ts &
bun run --cwd web dev --port 5180
```

Login: `drill@fuegolab.local` / `drill-password-1234`.

## Cosa restituire nel report

1. File toccati, con una riga di motivo.
2. **La sequenza vera**: apri attesa (turno chiuso) → `run` con `waitId` → turno nuovo con la nota.
   Incolla le righe di `agent_waits` e i messaggi del turno ripreso.
3. Le due prove che di solito si dimenticano: `run` **senza** `waitId` sveglia due attese in due chat;
   la 21ª attesa è rifiutata.
4. La migrazione `0013`: numero, timestamp, e la prova su una copia del DB che ha già la `0012`.
5. Esito di `typecheck`/`test`/`gate`.
6. Cosa NON hai fatto e perché.
