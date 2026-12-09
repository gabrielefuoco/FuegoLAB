Sei un ingegnere che scrive lo scheletro di un monorepo. Repo: `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Far esistere il progetto: dopo il tuo lavoro, da repo appena clonato devono passare senza errori
`bun install` e `bun run typecheck`. Chiude il ticket `015` in
`.scratch/wayfinder/tickets/015-scaffold-monorepo.md`.

PERIMETRO — questo è importante
Fai **solo** lo scaffold. **Non** scrivere schema Drizzle (ticket 016), **non** scrivere `auth.ts`
(ticket 017), **non** implementare `sessionHost` (018), **non** implementare le route (019/020), **non**
scrivere componenti React (028). Crea file vuoti o stub con un commento `// TODO(ticket NN)` dove
servono, e nient'altro. Un altro slave lavorerà su ciascuno di quei ticket e ci sovrapporremmo.

COSA LEGGERE PRIMA (in quest'ordine)
1. `.scratch/wayfinder/tickets/015-scaffold-monorepo.md` — comprese le due sezioni in fondo («Decisioni
   già prese», «Versioni già risolte»): contengono le risposte, non devi indovinare niente.
2. `docs/spec/06-deploy.md` — variabili d'ambiente, Dockerfile, struttura del volume.
3. `docs/spec/00-overview.md` e `docs/spec/05-web.md` (solo la sezione *Struttura*).
4. `docs/research/smoke-pi-sdk.md` e `docs/research/better-auth.md` — versioni e comandi esatti.
5. `docs/source/transcript.txt` righe 1745-2154 (albero del monorepo e Dockerfile) e 7866-8099
   (`package.json` root/server/web, `tsconfig.base.json`, `drizzle.config.ts`, `migrate.ts`).

LAVORO
1. Root: `package.json` con `workspaces: ["shared","server","web","cli"]`, script `dev:server`,
   `dev:web`, `db:generate`, `db:migrate`, `typecheck`, `test`, `start`. `tsconfig.base.json` (strict,
   ESNext, Bundler). `.gitignore` esiste già: verifica che copra `data/`, `*.db`, `.env`, i log.
2. Un `tsconfig.json` per **ogni** workspace che estende la base e dichiara `paths` per
   `@personal-os/shared/*` → `../shared/src/*`. Senza questo `typecheck` non passa.
3. `shared/package.json` con `exports` per `./apps`, `./hitl`, `./sse`, `./books` (e `./fitness` in
   futuro) che puntano ai sorgenti `.ts`. Le interfacce: scrivi solo le firme in `shared/src/*.ts`
   prendendole da `transcript.txt:4534-5307`, senza logica.
4. `server/package.json` + `server/drizzle.config.ts` (`schema: ["./src/core/db/schema.ts",
   "./src/apps/*/schema.ts"]`, `out: "./drizzle"`) + `server/tsconfig.json`.
5. `server/src/core/env.ts`: parsing e **validazione fail-fast** dell'ambiente secondo
   `docs/spec/06-deploy.md`. Regole: `BETTER_AUTH_SECRET` ≥ 32 byte; se `SIGNUP_MODE=invite` allora
   `INVITE_CODE` non vuoto e ≥ 12 caratteri; `LLM_PROVIDER`, `LLM_MODEL`, `OPENCODE_API_KEY`,
   `GOOGLE_BOOKS_API_KEY` presenti. Messaggio d'errore leggibile che dice **quale** variabile manca,
   `process.exit(1)`. Esporta un oggetto tipizzato. **Niente `PI_CODING_AGENT_DIR`, niente `pi-config`.**
6. `server/src/core/db/client.ts` con `bun:sqlite` + i tre pragma (`journal_mode=WAL`,
   `foreign_keys=ON`, `busy_timeout=5000`) e `drizzle(sqlite, { schema })` predisposto. E
   `server/src/core/db/migrate.ts` con percorsi robusti sia su Windows sia nel container
   (`DB_PATH` da env, `migrationsFolder` da `import.meta.dir`, mai `../../../../`).
7. `web/`: `package.json` (script `dev`/`build`/`preview`/`typecheck`), `vite.config.ts` **minimo**
   (React + alias `@` + proxy `/api` → `127.0.0.1:3000`; **senza** plugin PWA: quello è il ticket 031),
   `index.html`, `src/main.tsx` e `src/vite-env.d.ts`.
8. **Icone PWA reali** in `web/public/icons/`: `icon-192.png`, `icon-512.png`,
   `icon-512-maskable.png`, `apple-touch-icon.png`. Non ci sono file da copiare: genera un piccolo
   script `web/scripts/gen-icons.ts` che produce PNG validi **senza dipendenze** (usa `node:zlib` per
   il `deflate` e scrivi i chunk PNG a mano — sono ~40 righe), partendo da una descrizione semplice
   (sfondo `#09090b` con un simbolo libro/chat nell'accento). Committa anche lo script e una nota nel
   README su come rigenerarle. Verifica con `file` o leggendo i byte di intestazione che siano PNG
   veri, 192×192 e 512×512.
9. `cli/package.json` + `cli/src/index.ts` stub (`// TODO(ticket 027)`).
10. `README.md`: 20-30 righe, cosa è il progetto, come si avvia, dove sta la mappa di lavoro.

VERIFICA (deve essere questa, non «sembra ok»)
- `bun install` da root: nessun errore, `bun.lock` creato.
- `bun run typecheck`: exit 0. (Puoi inizializzare i file `schema.ts`, `auth.ts`, `index.ts` del server
  come stub minimi purché compilino.)
- `bun run db:generate`: non deve essere ancora eseguito (nessuno schema): se fallisce perché non ci
  sono tabelle, va bene — ma `drizzle.config.ts` deve essere letto senza errori di sintassi. Documenta
  l'esito nel report.
- le quattro icone hanno le dimensioni dichiarate.

OUTPUT
Scrivi `docs/research/scaffold-report.md` (max ~60 righe): albero creato, versioni installate reali,
esito dei quattro comandi di verifica, e l'elenco dei file lasciati come stub con il ticket di
riferimento. Nessun segreto.

L'ultima riga del file deve essere:
`REPORT: scaffold — <una riga con l'esito>` e poi stampa a schermo solo quella riga.
