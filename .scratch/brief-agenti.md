# Ticket 158 — più agenti nella stessa app (rail + chat per agente)

## Obiettivo (una frase)

Con due agenti in una app (`fitness`: coach + dietista) la cornice si comporta come se ce ne fosse
uno: la chip mostra sempre il primo e ogni chat nuova nasce con il primo. Serve un **rail degli
agenti** da 56px e l'agente attivo che vive nell'**URL**.

Leggi `/.scratch/wayfinder/tickets/158-piu-agenti-nella-cornice.md`: è il ticket, con la diagnosi
già verificata. Seguilo, ma con **due decisioni prese** che correggono/chiudono i punti aperti:

1. **URL: prefisso esplicito `/a/<agentId>`** (NON `/fitness/<agentId>`, che collide con le parole
   riservate `chat`/`file`/panelSlug). Quindi: chat aperta → `/fitness/chat/<id>` (l'agente si
   deriva dalla chat); senza chat → `/fitness/a/dietitian`.
2. **La pagina File segue l'AGENTE ATTIVO.** I workspace sono per agente
   (`buildPiSessionPath(user, app, agentId, chatId)`, `data/workspaces/<user>/<agent>/`): il
   dietista vede i suoi file e le sue skill. Non è una scelta di prodotto, è dove stanno i dati.

## Cosa implementare

- **`shell.ts`**: la grammatica dell'URL impara `/a/<agentId>`. Funzioni pure + test: parse e
  serializzazione, agente che non esiste nel manifest → ricade sul primo **senza crash**, e
  `/a/<id>` non deve mai essere confuso con una superficie.
- **`web/src/core/layout/AgentRail.tsx`** (nuovo): 56px, `{ agents, activeAgentId, onSelect,
  onLauncher, onSettings }`. Costruito con `IconButton` (36px visibili, 44 di area: non inventare
  un avatar più stretto — è vicino al bordo). In alto `←` Launcher, un bottone per agente
  (iniziale + `title` `"Coach · Palestra"`), in fondo l'ingranaggio. **Nessuna animazione.**
  Se l'app ha **un solo agente, il rail non compare**: è la verifica che `books` non regredisce.
- **`AppWorkspace`**: passa alla top bar il `badgeLabel` (fallback `name`) dell'**agente della chat
  aperta**; senza chat, dell'agente scelto. Compone rail + sidebar (56 + 240) e — quando la
  cronologia è collassata — resta **solo il rail**. Filtra le chat sull'agente attivo **prima** di
  passarle ad `AppSidebar` (nessun filtro duplicato lì). Passa l'agente attivo alla pagina File.
- **`ChatWorkspace`**: i tre `createChat(agents[0].id)` diventano l'agente attivo. Il canale
  `pendingDraft.agentId` esiste ed è morto: valorizzalo o toglilo, ma non lasciarlo ambiguo.
- **`localStorage`** (`fuegolab:agent:<userId>:<appId>`): l'ultimo agente usato, usato **solo**
  quando l'URL non dice nulla (`/fitness` nudo). La chiave contiene `userId`, si legge dopo il login.
- **Telefono**: nessun rail. Gli agenti sono una **riga di avatar in cima alla sidebar a vista
  piena** (`AppSidebar`, `variant="mobile"`); la chip in top bar dice chi è attivo. Verifica che a
  390px «Nutrizionista» non tronchi il titolo dell'app.
- **Test**: derivazione agente-da-URL (puro), e il confronto **id agenti manifest ↔ server** per
  ogni plugin: un id presente solo in `web/manifest.ts` produce un `POST /chats` rifiutato con
  `VALIDATION`. Se il gate del quarto plugin non lo fa, aggiungilo.

## Vincoli

- **Non toccare `server/**`**: `POST /chats` legge già `agentId` e valida contro `appDef.agents`.
  Non serve backend.
- **La chat non si smonta mai** (SSE): cambiare agente cambia `chats` e la chat attiva, non rimonta
  `ChatWorkspace`.
- **Il collasso non anima `width`**: `translate`, come fa già `AppSidebar`.
- `DESIGN.md` → «Dove vive lo stato»: superficie/scheda/chat nell'URL, chrome in `localStorage`.
  L'agente attivo è **conseguenza** dell'uno o dell'altro, non un terzo posto.
- Non toccare `web/src/core/proto/**` (lo aggiorna un altro slave).

## Vincoli d'ambiente

Il worktree ha `data/` vuoto: avvia server e web puntando al DB del repo principale, su porte
libere (il mio server usa :3000 e :5173).

```bash
DATA_DIR=<repo-principale>/data DB_PATH=<repo-principale>/data/app.db PORT=3001 \
  bun --env-file=<repo-principale>/.env server/src/index.ts &
bun run --cwd web dev --port 5174
```

Login: `drill@fuegolab.local` / `drill-password-1234`. Playwright via `py -3`, non l'occhio.

## Comandi di verifica (devono passare tutti)

```bash
bun run typecheck
bun test
bun run gate:fourth-app
bun run build:web
```

## Cosa restituire nel report

1. File toccati, una riga di motivo.
2. Come si scrive l'URL nei tre casi: chat aperta, agente scelto senza chat, `/fitness` nudo.
3. Prova manuale su `fitness`: due chat, una per agente; refresh su `/fitness/a/dietitian`; ritorno
   a `/fitness/a/gym-coach` con le chat giuste. Screenshot in `.shot-agenti/`.
4. La misura dello **spazio** a 1024 con rail + sidebar + pannello aperto: quanti px restano alla chat.
5. Prova che `books` (un solo agente) è **identico a prima**: nessun rail, nessuna colonna in più.
6. Esito dei quattro comandi.
7. Cosa NON hai fatto e perché. Se un vincolo è impraticabile, `slaves ask`, non aggirarlo.
