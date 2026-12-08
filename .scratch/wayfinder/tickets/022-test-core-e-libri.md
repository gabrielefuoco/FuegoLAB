---
id: 022
title: "Suite di test Core + Libri (uscita di M0)"
label: wayfinder:task
status: open
assignee: null
blocked_by: [012, 021]
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Dimostrare, con comandi, che le invarianti decise nel ticket 012 valgono. Senza questo M0 non è chiuso.

## Material

- `docs/source/transcript.txt:8100-9305` (stile della suite esistente per i motori Fitness)
- `docs/spec/90-gaps.md` G-19
- invarianti decisi in [012](012-strategia-di-test.md)

## Lavoro

1. Helper `test/helpers/db.ts`: DB SQLite temporaneo, migration applicate, cleanup per test.
2. `test/helpers/pi.ts`: `AgentSessionLike` finto che emette una sequenza di eventi programmata (delta,
   tool start/end, message_end) — così i test SSE sono deterministici e non consumano token.
3. `test/helpers/booksFixtures.ts`: risposte Google Books salvate (inclusi i casi brutti: senza
   copertina, senza ISBN, in inglese, doppione ebook/cartaceo).
4. Test, uno per invariante:
   - isolamento: A non legge, non modifica, non conferma nulla di B (per ogni endpoint)
   - `confirm` idempotente; doppio tap non duplica
   - `batch-confirm` atomico
   - i tool di scrittura non toccano `books`
   - `CHAT_BUSY` su secondo messaggio
   - sequenza esatta degli eventi SSE
   - delete chat → cascade su `pending_actions` e rimozione del JSONL
   - ordinamento libreria con date diverse (regressione di G-01)
   - deduplica libri senza `externalId` (regressione di G-02)
   - copertina rifiutata se content-type non in allowlist (regressione di G-05)
5. `docs/spec/` → aggiornare `90-gaps.md` marcando quali punti hanno ora un test che li copre.

## Done when

`bun test` verde da repo pulito, in meno di ~30 s, senza rete e senza chiavi API. Ogni test ha un nome
che dice l'invariante, non la funzione. `README` spiega come si lancia.

## Risks

- Test che richiedono rete o l'SDK vero diventano flaky e vengono disattivati: è il modo in cui una
  suite muore.
