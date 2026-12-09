---
id: 015
title: "Scaffold del monorepo: workspaces, tsconfig, env, primi file web"
label: wayfinder:task
status: open
assignee: "agy:015-scaffold"
blocked_by: [009, 010]
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Far esistere il repo: un `bun install` deve funzionare e `bun run typecheck` non deve esplodere.

## Material

- albero completo: `docs/source/transcript.txt:1745-2154`
- `package.json` di root/server/web, `tsconfig.base.json`: `docs/source/transcript.txt:7866-8099`
- `.env.example` e variabili: `docs/spec/06-deploy.md`
- mancanze: `docs/spec/90-gaps.md` G-08, G-09, G-21, G-26

## Lavoro

1. Root: `package.json` con `workspaces: ["shared","server","web","cli"]`, script `dev:server`,
   `dev:web`, `db:generate`, `db:migrate`, `typecheck`, `test`, `start`. Versioni **lette dal ticket 009**,
   non inventate.
2. `tsconfig.base.json` + un `tsconfig.json` per workspace che lo estende, con `paths` per
   `@<scope>/shared/*` → `../shared/src/*`. **Senza questo il typecheck non passa** (G-08).
3. `shared/package.json` con `exports` per `./apps`, `./hitl`, `./sse`, `./books` (e in seguito
   `./fitness`), che punta ai sorgenti `.ts` (li risolvono sia Bun sia Vite).
4. `server/drizzle.config.ts` con `schema: ["./src/core/db/schema.ts", "./src/apps/*/schema.ts"]`,
   `out: "./drizzle"`.
5. `server/src/core/env.ts` (G-21): parsing e validazione **fail-fast** di `PORT`, `DATA_DIR`,
   `DB_PATH`, `PI_CODING_AGENT_DIR`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `TRUSTED_ORIGINS`,
   `SIGNUP_MODE`, `INVITE_CODE`, `GOOGLE_BOOKS_API_KEY` (opzionale), `PI_DEFAULT_MODEL` (opzionale).
   Messaggio d'errore leggibile, `process.exit(1)` se manca un requisito. Esporta un oggetto tipizzato.
6. `server/src/core/db/client.ts` (bun:sqlite + pragma WAL/FK/busy_timeout) e
   `server/src/core/db/migrate.ts` (percorsi robusti su Windows e nel container, non
   `../../../../data/app.db` a mano).
7. `web/`: `index.html`, `src/main.tsx`, `src/vite-env.d.ts`, `public/icons/` con icone **reali**
   (192, 512, 512-maskable, apple-touch) — senza manifest valido la PWA non è installabile (G-09).
8. `.gitignore` già presente: verificare che copra `data/`, `*.db`, `node_modules`, `.env`.
9. `README.md`: 20 righe, cosa è, come si avvia.

## Done when

`bun install && bun run typecheck` escono puliti da repo appena clonato; `bun run db <niente>` non
esiste ancora (nessuno schema) ma `drizzle.config.ts` viene letto senza errori; `.env.example` elenca
tutte le variabili usate da `env.ts`; le 4 icone esistono e hanno le dimensioni dichiarate.

## Risks

- Copiare le versioni dal PDF senza guardare quelle risolte nel 009: il PDF dice `latest` per l'SDK,
  ed è proprio il pacchetto che si muove.
- `paths` dei tsconfig dimenticati: si scopre a 30 file di distanza.

## Note dalla review (2026-12-08)

Due buchi che facevano fallire M0:

- **`web/package.json` e `web/vite.config.ts` servono già in M0**, non in M2: il `Dockerfile` del ticket
  023 esegue `bun --cwd web run build`. In M0 la config è minima (React + alias `@`, proxy `/api` in
  dev); il plugin PWA si aggiunge nel ticket 028.
- **Icone**: non esistono «icone reali» da copiare. Generarle da un SVG sorgente committato (semantica:
  libro + chat) con uno script documentato, così sono riproducibili.
- **`env.ts`**: oltre a validare la presenza, deve validare la robustezza — `BETTER_AUTH_SECRET` ≥ 32
  byte e, se `SIGNUP_MODE=invite`, `INVITE_CODE` non vuoto e ≥ 12 caratteri. Fallire all'avvio, non al
  primo tentativo di registrazione.
- L'acceptance `bun run db <niente>` era illeggibile: si intende che `drizzle.config.ts` viene letto
  senza errori.

## Decisioni già prese (2026-12-08) — non chiedere

- Nome `personal-os`, scope `@personal-os/*`, binario CLI `pos`. Vedi *Nome e identità del progetto*.
- **`env.ts` non contiene `PI_CODING_AGENT_DIR` e non esiste `pi-config`.** Le variabili sono quelle di
  `docs/spec/06-deploy.md`: `PORT`, `DATA_DIR`, `DB_PATH`, `PUID`/`PGID`, `BETTER_AUTH_URL`,
  `TRUSTED_ORIGINS`, `BETTER_AUTH_SECRET`, `SIGNUP_MODE`, `INVITE_CODE`, `LLM_PROVIDER`, `LLM_MODEL`,
  `OPENCODE_API_KEY`, `GOOGLE_BOOKS_API_KEY` (opzionale).
- `env.ts` valida: `BETTER_AUTH_SECRET` ≥ 32 byte; se `SIGNUP_MODE=invite` allora `INVITE_CODE` non
  vuoto e ≥ 12 caratteri; `LLM_PROVIDER`/`LLM_MODEL` presenti. Fail-fast all'avvio.
- Data dir: `data/{sessions,covers,pi-home}` — **niente `pi-config`**.
- Le versioni delle dipendenze non si inventano: arrivano dal report del ticket *Toolchain Bun e smoke
  test* (`docs/research/smoke-pi-sdk.md`).

## Versioni già risolte (2026-12-09) — non inventare

Da `docs/research/smoke-pi-sdk.md` §1, con `bun 1.4.5`:

| Pacchetto | Versione |
| --------- | -------- |
| `@earendil-works/pi-coding-agent` | 1.8.0 |
| `hono` | **5.0.0** (la spec diceva 4.x) |
| `drizzle-orm` | 0.45.4 |
| `better-auth` | 1.7.30 |
| `typebox` | 1.4.8 (diretta; l'SDK usa internamente 1.3.27) |
| `typescript` | 7.0.2 |
| `@types/bun` | 1.4.5 |

Per Better Auth: la CLI è **`auth`**, non `@better-auth/cli` (deprecato):
`bun x --bun auth generate --config ./server/src/core/auth/auth.ts --output ./server/src/core/db/auth-schema.ts -y`.
Vedi `docs/research/better-auth.md`.
