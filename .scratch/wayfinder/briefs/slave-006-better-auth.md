Sei un ricercatore tecnico. Repo: `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Verificare la superficie reale di **Better Auth 1.x + Drizzle ORM su SQLite (bun:sqlite)** e scrivere un
documento che chiuda il ticket `006` in `.scratch/wayfinder/tickets/006-ricerca-better-auth.md`.
Il documento che produrrai è la base su cui verrà scritto l'auth del server: se sbagli una firma, il
login non funzionerà e nessuno saprà perché.

REGOLE DI ISOLAMENTO (importante, lavori in parallelo ad altri due agenti)
- **Non toccare la root del repo**: niente `package.json`, `bun.lock`, `node_modules/` nella repo. Un
  altro agente se ne occupa.
- Lavora in `/tmp/ba-probe/` (crea la cartella). `bun` è in `~/bin/bun.exe` (già nel PATH, v1.4.5).
- L'unico file che scrivi nella repo è `docs/research/better-auth.md`.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/006-ricerca-better-auth.md` — le domande esatte a cui rispondere.
2. `docs/spec/01-core-backend.md`, sezioni *Modello dati* e *Auth*.
3. `docs/spec/90-gaps.md`, voce G-07 (schema Auth, `updatedAt` senza default).
4. Materiale di partenza: `docs/source/transcript.txt` righe 5311-5400 (`auth.ts`, `middleware.ts`) e
   9306-9506 (schema proposto). Non fidarti: è il materiale da verificare.

COSA DEVI VERIFICARE, CON CODICE (non leggendo soltanto)
1. `drizzleAdapter(db, { provider: "sqlite", schema })` — percorso di import corretto e se `schema` è
   obbligatorio. Attenzione: il transcript ha **due import in contraddizione** (uno da
   `drizzle-orm/bun-sqlite`, uno da `better-auth/adapters/drizzle`): stabilisci quale esiste.
2. **Schema generato ufficialmente**: esegui il generatore
   (`bunx @better-auth/cli generate --config ...`) e salva l'output. Confrontalo con le 4 tabelle del
   transcript. In particolare verifica se `session.updatedAt` / `account.updatedAt` hanno un **default**
   o solo `$onUpdate` — se manca il default l'INSERT può fallire con un errore NOT NULL generico.
3. `await auth.api.getSession({ headers })` dentro un middleware Hono: firma e tipo di ritorno.
4. **Gate d'invito**: confronta due strade — (a) middleware Hono su `POST /api/auth/sign-up/*` che legge
   `x-invite-code`; (b) `databaseHooks.user.create.before` lato server. Elenca **tutte** le rotte di
   sign-up esposte da Better Auth (per sapere se il middleware è aggirabile) e raccomanda una strada con
   il motivo.
5. `additionalFields` per `accentColor`: funziona? Il client `authClient.updateUser({ accentColor })` lo
   accetta, o serve il plugin `inferAdditionalFields`?
6. **Cookie dietro proxy TLS** (produzione: Tailscale termina TLS, Hono riceve HTTP da 127.0.0.1):
   quali opzioni servono perché il cookie sia `Secure` senza rompere il login? Durata di sessione
   predefinita e come si estende.
7. Convivenza con `drizzle-kit generate`: le tabelle Auth si generano con la CLI di Better Auth e poi si
   versionano, o si scrivono a mano? Come si evita che i due generatori si pestino i piedi?

OUTPUT — `docs/research/better-auth.md`, in italiano, max ~180 righe
Struttura: una tabella «il transcript scrive X → la realtà è Y» per ogni punto; poi lo **schema
definitivo** in blocco di codice con il comando esatto che l'ha generato; poi la configurazione di
`auth.ts`; poi la strada scelta per il gate d'invito; poi le opzioni cookie per il deploy dietro
Tailscale; infine «cosa non è stato possibile verificare e perché». Ogni affermazione deve poter essere
ricondotta a un file, un `.d.ts` o un comando che hai eseguito.

L'ultima riga del file deve essere:
`REPORT: better-auth — <una riga con la scoperta più importante>`
Quando hai finito, stampa a schermo solo quella riga.
