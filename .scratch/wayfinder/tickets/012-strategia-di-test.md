---
id: 012
title: "Strategia di test e verifica delle API"
label: wayfinder:grilling
status: open
assignee: null
blocked_by: []
milestone: M0
created: 2026-12-08
closed: null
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
