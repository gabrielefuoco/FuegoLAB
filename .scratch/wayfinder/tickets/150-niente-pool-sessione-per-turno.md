---
id: 150
title: "Niente pool: una sessione Pi per turno, con registro dei turni attivi"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

La decisione *Capacità e saturazione* elimina il pool: la sessione Pi nasce all'inizio del turno
e viene distrutta alla fine. Oggi `PiSessionHost` tiene fino a 20 sessioni in una `Map` con TTL,
LRU e `busy`; tutto quel meccanismo va sostituito con un **registro dei turni attivi** che serve
solo a `steer`, `abort` e `getActiveTurnId` mentre il turno è in corso.

## Material

- Review senior: Q9 (la parte `PoolMemoryBudget` non si applica), Q4 (stati del turno)
- `server/src/core/pi/sessionHost.ts` (`pool`, `acquire`, `release`, `steer`, `abort`,
  `dispose`, `evictIdle`, `makeSpaceForNewSession`, `createDefaultSession`)
- `server/src/core/chat/routes.ts` (acquire → runTurn → release)
- Ticket *Capacità e saturazione* (decisione), ticket *Turni durevoli* (usa il registro)

## Acceptance / Done when

- `PiSessionHost` non ha più pool né TTL: espone `openSession(...)` che crea la sessione e
  restituisce `{ session, dispose }`, e un `activeTurns: Map<"userId:chatId", { session, turnId }>`;
- `POST /messages`: apre la sessione, la registra, esegue il turno, e in `finally` la rimuove e
  chiama `dispose()` (successo, abort, timeout, errore, disconnessione);
- `busy` = presenza nel registro; un secondo `POST` sulla stessa chat → `409 CHAT_BUSY`;
- `steer` e `abort` usano la sessione viva dal registro (stessa semantica di oggi);
- `disposeAll()` allo shutdown chiude tutte le sessioni attive e i JSONL;
- test: due turni sequenziali sulla stessa chat creano due sessioni distinte e la prima è
  disposta; un errore nel turno dispone comunque; `steer` e `abort` raggiungono la sessione
  giusta; dopo 50 turni non restano sessioni nel registro; nessun file JSONL aperto a fine test.

## Risks

- La creazione per turno rilegge il JSONL e ricostruisce prompt/skill: misurare la latenza su una
  chat lunga (con il ticket 131 la validazione è head/tail).
- `steer` deve arrivare **mentre** il turno è in corso: se il registro viene popolato dopo il
  primo `await`, c'è una finestra in cui il secondo messaggio non trova la sessione.
- Il timeout di 90 s deve disporre la sessione anche se `prompt()` non risolve.
- `disposeAll` non deve lanciare se una sessione è già stata disposta.

## Resolution

Commit `6f4a76e`, integrato in master il 2026-12-11. Pool/TTL/LRU rimossi: `openSession` per turno, registro `activeTurns` con prenotazione sincrona, `release()` che dispone; `steer`/`abort`/`getActiveTurnId` sul registro; bench in `server/scripts/bench-open-session.ts`. 14 test riscritti.
