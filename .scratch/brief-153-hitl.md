# Ticket 153 — l'ultimo punto scoperto: una domanda HITL in un run di routine scade col run

## Obiettivo

Nell'acceptance del 153 c'è una riga non coperta: *una domanda HITL aperta durante un run di routine
scade con il run, e il run finisce `failed` / `HITL_NO_ANSWER`.*

Oggi non succede, e la ragione è buona: il turno headless è **condiviso** con la porta locale
(ticket 151), dove una `pending_action` **deve** restare aperta perché a rispondere è uno script o una
persona. Quindi non si tratta di cambiare il comportamento: si tratta di **dargli una politica**.

Leggi `.scratch/wayfinder/tickets/153-routine-e-trigger.md` (`## Acceptance`, ultimo punto) e
`server/src/core/chat/headlessTurn.ts` (dove finiscono i turni senza SSE).

## Cosa implementare

1. **`hitlPolicy` nel turno headless**: `"keep"` (oggi) e `"require-answer"`.
   - `keep`: comportamento identico a adesso. **La porta locale (151) resta su `keep`**, e c'è un test
     che lo dimostra: un turno da `/api/v1` che propone una card lascia la card `pending` e il
     delivery `completed`.
   - `require-answer`: a fine turno, se esiste una `pending_action` con il `turnId` di quel turno
     ancora `pending`, **si chiude** (stato `expired`, con il motivo) e il run finisce
     `failed` con `error_code = "HITL_NO_ANSWER"`. Il turno dell'agente resta `completed`: la
     risposta c'è, è la **conferma** che manca.
2. **Il drain della coda e lo scheduler delle routine passano `require-answer`**; l'automation passa
   `keep`. Un solo posto decide, non tre.
3. **Il run nello storico** riporta `HITL_NO_ANSWER` in `error_code` e il motivo leggibile
   (es. «l'agente ha chiesto una conferma che nessuno ha dato»), e il turno che riprende (o il
   prossimo run) non si porta dietro la card.
4. **Test** (sono il contratto):
   - routine: run che propone una card → run `failed`/`HITL_NO_ANSWER`, card `expired`;
   - porta locale: turno che propone una card → card `pending`, delivery `completed` (nessuna
     regressione sul 151);
   - card **già confermata** durante il run → run `completed` (non si uccide un lavoro approvato);
   - card di **un altro turno** nella stessa chat → non toccata.

## Vincoli

- **Non toccare** `shared/src/provider.ts` né `providers/**` (confine chiuso dal 155).
- **`chat/turns.ts`**: al massimo una chiamata. Non riorganizzare.
- Nessuna migrazione: `pending_actions` ha già gli stati e il motivo (ticket 146).
- Nessuna dipendenza nuova. Gate verde.

## Ambiente

```bash
cp data/app.db /tmp/copia-hitl.db
DATA_DIR=<repo-principale>/data DB_PATH=/tmp/copia-hitl.db PORT=3018 AUTOMATION=on \
  bun --env-file=<repo-principale>/.env server/src/index.ts &
```

Login: `drill@fuegolab.local` / `drill-password-1234`. Il modo più rapido per far proporre una card:
un prompt che chieda di fissare una pagina (`propose_page`) o di aggiungere un libro
(`propose_book_actions`).

## Cosa restituire nel report

1. File toccati, con una riga di motivo.
2. **Le due prove che devono convivere**: routine → `HITL_NO_ANSWER` + card `expired`; porta locale →
   card `pending` + delivery `completed`. Incolla le righe di `routine_runs` e `pending_actions`.
3. Il caso «card confermata durante il run» → run `completed`.
4. Esito di `typecheck`/`test`/`gate`.
5. Cosa NON hai fatto e perché.
