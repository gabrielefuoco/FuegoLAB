# Report Scaffold Monorepo (`ticket 015`)

## Albero creato
- Root: `package.json`, `bun.lock`, `tsconfig.base.json`, `.env.example`, `README.md` (`.gitignore` già completo)
- `shared/`: `package.json`, `tsconfig.json`, `src/{apps,hitl,sse,books}.ts`
- `server/`: `package.json`, `tsconfig.json`, `drizzle.config.ts`, `src/core/{env.ts,db/client.ts,db/migrate.ts}` + stub
- `web/`: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `scripts/gen-icons.ts`, `public/icons/*.png`, `src/{vite-env.d.ts,main.tsx,App.tsx}`
- `cli/`: `package.json`, `tsconfig.json`, `src/index.ts` (stub)

## Versioni installate (`bun 1.4.5`)
- Backend (`server/`): `@earendil-works/pi-coding-agent@1.8.0`, `hono@5.0.0`, `drizzle-orm@0.45.4`, `drizzle-kit@0.31.11`, `better-auth@1.7.30`, `typebox@1.4.8`, `typescript@7.0.2`, `@types/bun@1.4.5`
- Frontend (`web/`): `react@19.3.1`, `react-dom@19.3.1`, `react-router-dom@7.18.7`, `@tanstack/react-query@5.108.7`, `lucide-react@0.480.0`, `vite@6.4.6`, `@vitejs/plugin-react@4.7.0`, `tailwindcss@4.3.5`, `@tailwindcss/vite@4.3.5`

## Verifiche
1. `bun install`: exit 0 (`247` pacchetti installati, `bun.lock` creato).
2. `bun run typecheck`: exit 0 su tutti i 4 workspace (`shared`, `server`, `web`, `cli` con `tsc --noEmit`). Nota: root `package.json` usa `bun run --cwd <ws> <script>` (non `bun --cwd <ws> run`).
3. `bun run db:generate`: exit 0 — `server/drizzle.config.ts` letto senza errori (`0 tables`, `No schema changes, nothing to migrate`).
4. Icone PNG (`web/public/icons/`): header PNG `89504e470d0a1a0a` + `IHDR` verificati: `icon-192.png` (`192x192`, 736 B), `icon-512.png` (`512x512`, 3286 B), `icon-512-maskable.png` (`512x512`, 2919 B), `apple-touch-icon.png` (`180x180`, 681 B).
5. Extra: `bun run build:web` exit 0; `env.ts` esce 1 senza variabili (elencando quelle mancanti) ed exit 0 con env valido.

## File stub (`// TODO(ticket NN)`)
- Ticket `016`: `server/src/core/db/schema.ts`, `server/src/core/registry/{types.ts,index.ts}`
- Ticket `017`: `server/src/index.ts`, `server/src/core/auth/{auth.ts,middleware.ts}`
- Ticket `018`: `server/src/core/pi/{sessionHost.ts,paths.ts}`
- Ticket `019`: `server/src/core/chat/routes.ts`
- Ticket `020`: `server/src/core/hitl/routes.ts`
- Ticket `021`: `server/src/apps/books/{schema.ts,index.ts}`
- Ticket `027`: `cli/src/index.ts`
- Ticket `028`: `web/src/{main.tsx,App.tsx}`

REPORT: scaffold — bun install, typecheck (4 workspace), drizzle.config.ts e 4 icone PNG verificati con successo.
