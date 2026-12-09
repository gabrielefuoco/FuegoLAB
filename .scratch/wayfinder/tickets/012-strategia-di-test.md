---
id: 012
title: "Strategia di test e verifica delle API"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: M0
created: 2026-12-08
closed: 2026-12-08
---

## Question

«API testate» è la definizione di fatto del primo ciclo, ma nel transcript non esiste **un solo test**
per Core e Libri (solo per i motori Fitness). Che cosa significa testato, concretamente?

Da decidere con la persona:

1. **Confine dell'unità**: cosa si testa con `bun:test` e cosa no? Proposta da valutare:
   - domain service e motori: unit test puri, zero mock, DB temporaneo su file
   - engine HITL: test di integrazione su DB vero (transazione, idempotenza, ownership)
   - route REST: `app.request(...)` di Hono in-process, senza rete
   - SSE: test che consuma lo stream e verifica la **sequenza** degli eventi
   - Pi SDK: **mockato** dietro un'interfaccia minima (`AgentRunner`), così i test non bruciano token
2. **Mock o niente mock**: il Core chiama l'SDK dentro `sessionHost`. Si introduce un'interfaccia
   `AgentSessionLike` per poter iniettare un finto, o si testa solo ciò che sta sotto e si lascia
   scoperto lo strato che parla con Pi?
3. **Google Books**: fixture JSON salvate in `fixtures/` + un test live opzionale (tag/env), o solo
   fixture?
4. **E2E**: uno script `curl` che fa login → crea chat → manda messaggio → conferma card → legge
   libreria, eseguito **contro il container sul mate** prima di dichiarare M0 chiuso?
5. **Soglia**: si pretende una percentuale di copertura? (proposta: no percentuale, ma elenco chiuso di
   invarianti che devono avere un test).

Invarianti candidati da mettere per iscritto:

- l'utente A non può leggere, modificare o confermare nulla dell'utente B (ogni endpoint)
- `confirm` su un'azione già confermata è idempotente e non duplica il libro
- `batch-confirm` o applica tutto o non applica niente
- il tool di scrittura non tocca mai `books`: dopo `propose_book_actions` la tabella è invariata
- un secondo messaggio mentre il primo è in corso restituisce `CHAT_BUSY` e non corrompe la sessione
- la sequenza SSE è `turn_start → (tool_start → tool_end)* → text_delta* → turn_end`
- cancellare una chat elimina anche le sue `pending_actions` e il file JSONL

## Material

- `docs/source/transcript.txt:8100-9305` (unico esempio di suite nel transcript, per lo stile)
- `docs/spec/90-gaps.md` (G-19)

## Done when

Una riga in *Decisions so far* con: i cinque punti decisi, l'elenco degli invarianti, il comando unico
che esegue tutto (`bun test` + script e2e), e dove vivono le fixture.

## Risks

- Testare l'SDK vero rende la suite non deterministica e costosa: per questo la proposta di mock.
- Senza l'e2e contro il container, «funziona sul mio PC Windows» non dice nulla sul mate.

## Resolution

**Interfaccia `AgentSessionLike` + finto, più un test di fumo reale fuori dalla suite.**

| Livello | Come si testa |
| ------- | ------------- |
| Motori e domain service | unit test puri, DB SQLite temporaneo, zero mock |
| Engine HITL | integrazione su DB vero: claim atomico, idempotenza, atomicità del batch, ownership |
| Route REST | `app.request(...)` di Hono in-process, senza rete |
| SSE | si consuma lo stream e si verifica la **sequenza** degli eventi |
| Strato Pi | `AgentSessionLike` (`prompt`/`subscribe`/`abort`/`dispose`) con un finto che emette una sequenza programmata di eventi |
| SDK reale | **un** test di fumo, comando separato (`bun run smoke`), richiede rete: verifica che `agent_settled` arrivi una volta dopo i `tool_execution_end` e che `prompt()` risolva dopo di lui |
| Google Books | fixture JSON committate; test live opzionale dietro env, mai nella suite |

Invarianti che **devono** avere un test (elenco chiuso, non una percentuale di copertura):

1. l'utente A non legge, modifica o conferma nulla dell'utente B, su ogni endpoint
2. `confirm` è idempotente: doppio tap non duplica il libro
3. `batch-confirm` è atomico: un item invalido non lascia stati intermedi
4. i tool di scrittura non toccano mai il DB di dominio: dopo `propose_*` la tabella è invariata
5. un secondo messaggio mentre il primo gira diventa uno `steer`, non corrompe il turno
6. la sequenza SSE è `turn_start → (tool_start → tool_end)* → text_delta* → turn_end`, con `turn_end` emesso su `agent_settled`
7. cancellare una chat elimina le sue `pending_actions`, i `chat_messages` e il JSONL
8. l'ordinamento della libreria è corretto con `timestamp_ms` (regressione G-01)
9. un libro senza `externalId` non può essere inserito due volte (regressione G-02)
10. una copertina con content-type non ammesso o oltre il limite viene rifiutata (regressione G-05)
11. i tool attivi di un agente sono **esattamente** quelli dichiarati (regressione del probe `noTools`)

Verifica end-to-end obbligatoria prima di chiudere M0: uno script `curl` (login → chat → messaggio →
card → conferma → libreria) eseguito **contro il container sul mate**, non in locale.
