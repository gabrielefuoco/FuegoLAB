# Indice del transcript

`transcript.txt` è il PDF «App Libri Pi SDK» estratto con `pdftotext -layout` e ripulito da
intestazioni/piè di pagina di stampa. È la **fonte primaria**: contiene il codice scritto nella
conversazione con Gemini. Non riscriverlo a mano — citalo per riga.

Ogni riga sotto è un intervallo utilizzabile come riferimento: `transcript.txt:1086-1744`.

| Righe       | Contenuto                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| 1–70        | Prompt iniziale (app Libri conversazionale) + prima architettura con Pi SDK                                       |
| 71–174      | Requisiti: italiano, tool calling, HITL, deploy su server personale · modello **Propose & Commit** · schema v1   |
| 175–274     | Docker · UX: layout mobile/desktop, carosello HITL, anatomia card, schermata Libreria, dettagli PWA              |
| 275–366     | Multi-chat e costo cache/token · stepper 1–10 · tabella `chat_sessions` · volume Docker                           |
| 367–537      | Le tre app (Libri/Dieta/Palestra) · architettura **Core + Spaces** · accesso cross-space · roadmap per fasi       |
| 538–600     | Scelta hosting **Opzione A** (tutto locale) · Drizzle per non precludersi Turso · rete e login                   |
| 601–716      | **Launcher** + app distinte · app vs agente · multi-user su SQLite · isolamento `user_id` · struttura cartelle     |
| 717–1085    | Frontend Core: token Dark Flat, `FrontendAppManifest`, contratti `ChatWorkspace` / `HitlCarousel`, `BooksApp`, `LibraryView` |
| 1086–1744   | Backend Core: schema Drizzle + Better Auth, registry tipi, factory Pi con isolamento `user_id`, i 4 tool Libri, system prompt anti-stale, protocollo SSE, tabella REST |
| 1745–2154   | Albero monorepo, Dockerfile multi-stage, docker-compose, `.env.example`, Tailscale Serve/Funnel, backup SQLite    |
| 2155–3414   | `vite.config.ts` (PWA + anti-cache `/api`), `tokens.css`, `LauncherPage`, `useChatStream`, `HitlCarousel`, `ChatWorkspace` |
| 3415–4533   | `Stepper` (Core), `bookHitlRenderers` + `EditionPicker`, `BookDetailSheet`, `LibraryView`                          |
| 4534–5307   | `shared/src/*` (apps, hitl, sse, books), `AuthContext`, `ThemeProvider`, `LoginPage`, `App.tsx`, registry router  |
| 5308–7045   | Backend completo: `auth.ts`, `middleware.ts`, `sessionHost.ts`, `chat/routes.ts`, `hitl/routes.ts`, `apps/books/*`, `index.ts` |
| 7046–7865   | App Fitness: schema condiviso, motori, matrice dei 16 tool cross-agente, UX a 5 slot, CLI                              |
| 7866–8099   | `package.json` (root/server/web), `tsconfig.base.json`, `drizzle.config.ts`, `db/migrate.ts`, `core/registry/index.ts` |
| 8100–9305   | `gymEngine.ts` e `dietEngine.ts` completi + suite `bun:test` (e1RM, RPE, fatica, stallo, ACWR, TDEE, sgarri)          |
| 9306–9653   | `core/db/schema.ts` definitivo: 4 tabelle Better Auth + relations + `chat_sessions` / `chat_messages` / `pending_actions` |

## Come usarlo

1. La spec in `docs/spec/` dice **cosa** va costruito e **cosa nel transcript è sbagliato o manca**.
2. Il codice del transcript è materiale di partenza, non verità: le API di Pi SDK e di Better Auth
   sono dichiarate «da verificare» dal transcript stesso. Vedi `docs/spec/90-gaps.md`.
3. I ticket in `.scratch/wayfinder/tickets/` citano gli intervalli di riga pertinenti.
