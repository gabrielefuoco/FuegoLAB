# Test Report Core + Libri (Ticket 022)

Suite offline `bun test`: **66 pass, 0 fail** (501 `expect()`, 7 file) in **3.42 s** (senza rete né API key). `bun run typecheck`: exit 0 su 4 workspace.

## Invarianti verificati (`server/src/core/__tests__/invariants.test.ts`)

| # | Invariante | Nome del test | Esito |
| - | ---------- | ------------- | ----- |
| 1 | Isolamento A/B su ogni endpoint | `1. isolamento A/B su ogni endpoint` | pass |
| 2 | `confirm` idempotente | `2. confirm idempotente (doppio tap non duplica il libro)` | pass |
| 3 | `batch-confirm` atomico | `3. batch-confirm atomico (un item invalido non lascia stati intermedi)` | pass |
| 4 | Tool di scrittura non toccano dominio | `4. i tool di scrittura non toccano il dominio (dopo propose_* la tabella books è invariata)` | pass |
| 5 | Secondo messaggio = `steer` | `5. secondo messaggio = steer senza corrompere il turno` | pass |
| 6 | Sequenza SSE con `agent_settled` | `6. sequenza SSE turn_start → (tool_start → tool_end)* → text_delta* → turn_end (emesso su agent_settled)` | pass |
| 7 | Delete chat → cascade + JSONL | `7. delete chat → cascade su pending_actions e chat_messages + JSONL rimosso` | pass |
| 8 | Ordinamento libreria `timestamp_ms` | `8. ordinamento libreria con timestamp_ms (regressione G-01)` | pass |
| 9 | Libro senza `externalId` non duplicabile | `9. libro senza externalId non duplicabile (regressione G-02)` | pass |
| 10 | Copertina non ammessa rifiutata | `10. copertina non ammessa rifiutata (regressione G-05)` | pass |
| 11 | Tool attivi = dichiarati | `11. tool attivi = esattamente quelli dichiarati (regressione probe noTools)` | pass |

Copertura review aggiunta in `server/src/core/__tests__/securityAndEdges.test.ts` (7/7 pass): `signupGate` (403/200), 401 su tutti gli endpoint senza cookie, `/api/books/covers/:file` con cookie reale/altrui e path traversal, disconnessione a metà stream, `POST /abort`, paginazione ai confini, cap 8000/413 + rate limit 429, fixture Google Books brutte (`server/src/core/testing/`).

## Smoke test reale ed E2E

- **Smoke Pi SDK (`bun run smoke` → `server/scripts/smoke.ts`)**: copia `agentDir` in directory temporanea (senza `settings.json` per evitare `npm install`), usa `@earendil-works/pi-coding-agent` v1.8.0 reale con `ping_tool`. Osservato: `activeTools: ["ping_tool"]`, `tool_execution_end -> agent_end -> agent_settled(aborted=false) -> PROMPT_RESOLVED`, `settledCount: 1`, `tokens: 443`, `durationMs: 3216` (`SMOKE PASS`).
- **E2E (`scripts/e2e.sh`)**: `BASE_URL=http://127.0.0.1:3133 bash scripts/e2e.sh` contro `bun run server/scripts/e2e-fake-server.ts` ha completato tutti i 7 step (`health -> signup -> chat -> SSE turn_end -> pending_actions -> confirm -> /api/books -> cover HTTP 200`, `E2E PASS`). Contro il container sul mate: `BASE_URL=https://mate.hyena-alphard.ts.net:8444 INVITE_CODE=... bash scripts/e2e.sh`.

## Cosa resta scoperto e perché

- **Socket SSE aperto > 10 s (`G-10`, `idleTimeout: 120`)**: non eseguito in `bun test` per tenere la suite veloce (< 30 s); testato il battito `: ping` e configurato `idleTimeout: 120` in `server/src/index.ts`.
- **Container sul mate e `tailscale serve` (`G-42`)**: in locale `e2e.sh` ha girato sul finto; la verifica contro il container Docker reale e il reverse proxy Tailscale si esegue al deploy M0 (`023`).
- **Frontend PWA e Fitness (`G-11`, `G-18`, `G-20`)**: fuori scope M0 (ticket `024+` e `028+`).

REPORT: tests — 66/66 test verdi in 3.42 s (11/11 invarianti + 7 edge review/security + 48 esistenti), typecheck 4/4 workspace exit 0, bun run smoke PASS (3.2 s, 443 token) e scripts/e2e.sh PASS contro fake server locale.
