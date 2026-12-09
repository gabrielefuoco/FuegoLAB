# Personal OS

Piattaforma multi-agente self-hosted (Bun + Hono + SQLite/Drizzle + Better Auth + Pi SDK + PWA React).
Un unico Core (chat multi-sessione, SSE, HITL Propose & Commit) condiviso tra le app (`books`, `fitness`) e la CLI `pos`.

## Workspace

- `shared/` — tipi e contratti condivisi (`@personal-os/shared/*`)
- `server/` — backend Bun + Hono + Drizzle + Pi SDK
- `web/` — PWA React + Vite + Tailwind v4
- `cli/` — CLI `pos` sui domain service

## Avvio rapido (sviluppo, richiede Bun >= 1.4)

```bash
bun install
cp .env.example .env            # compila segreti e chiavi API
bun run db:migrate              # applica le migration SQLite
bun run dev:server              # backend Hono su :3000
bun run dev:web                 # frontend Vite su :5173 (proxy /api -> :3000)
bun run typecheck && bun test   # verifica tipi e test offline (< 5 s)
```

## Test, Smoke ed E2E

- **Suite offline (`bun test`)**: gira senza rete e senza chiavi API usando DB SQLite temporanei, `FakeAgentSession` e fixture Google Books salvate (`server/src/core/testing/`).
- **Smoke test reale (`bun run smoke`)**: fuori da `bun test`, usa `@earendil-works/pi-coding-agent` con una copia isolata di `~/.pi/agent` (o `AGENT_DIR` / `OPENCODE_API_KEY`) e verifica che `agent_settled` arrivi 1 sola volta dopo `tool_execution_end`.
- **E2E (`scripts/e2e.sh`)**: flusso `curl` login → chat → `turn_end` → `pending_actions` → confirm → `/api/books` contro `BASE_URL` (default `http://127.0.0.1:3000`). In locale senza chiavi API si può avviare prima il finto con `bun run server/scripts/e2e-fake-server.ts`.

Per rigenerare le icone PWA in `web/public/icons/`: `bun web/scripts/gen-icons.ts`.

## Mappa di lavoro

- Mappa e stato: `.scratch/wayfinder/map.md`
- Ticket e dipendenze: `.scratch/wayfinder/tickets/` (`bash .scratch/wayfinder/frontier.sh`)
- Specifica tecnica e deploy: `docs/spec/` e `docs/spec/06-deploy.md`
