---
id: 158
title: "Più agenti nella stessa app: rail degli agenti e chat nuova per l'agente giusto"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M4
created: 2026-12-13
closed: 2026-12-13
---

## Question

Un plugin può già dichiarare **più agenti** (`PluginMeta.agents: PluginAgentMeta[]`, `defineBackendApp({
agents: {…} })`) e il server crea già la chat per un agente arbitrario. Ma la cornice si comporta come se
l'app ne avesse uno solo: la chip in top bar mostra sempre il primo, e ogni chat nuova nasce col primo.
Con `fitness` (coach + dietista, domini separati, dati condivisi) questo è già un bug visibile.

Serve: dentro l'app si passa da un agente all'altro in un click, ogni chat appartiene al suo agente,
e "chat nuova" sa per chi è. **Decisione presa il 2026-12-13: doppia sidebar** — rail degli agenti a
sinistra (56 px, dove oggi resta la sidebar collassata) e cronologia della `AppSidebar` dopo.

## Material

### Il prototipo è la fonte di verità visiva

`web/src/core/proto/OpenBotProto.tsx` → **`/__dev/proto?variant=D`** (solo sviluppo, dietro `AuthGuard`).
La variante `D` **importa i componenti veri** (`AppTopBar`, `AppSidebar`) con dati finti nel formato
`ChatSummary`: quello che si vede è la cornice di oggi più una colonna, non un disegno.
`A`, `B`, `C` sono le strade scartate e restano come reperto.

### Cosa c'è già (non va toccato)

| Pezzo | Dove | Stato |
| --- | --- | --- |
| Contratto multi-agente | `shared/src/plugin.ts` (`PluginAgentMeta`, `PluginMeta.agents`) | ✅ array, non singolo |
| Definizione dei due agenti | `plugins/fitness/server/index.ts:68,92` (`gym-coach`, `dietitian`) | ✅ prompt, tool, `toolbox` per agente |
| Manifest web | `plugins/fitness/web/manifest.ts:18` | ✅ lista con `badgeLabel` |
| Dati condivisi | tool cross-dominio: `diet_get_nutrition_state` nel coach, `gym_get_metrics` nel dietista | ✅ già così |
| Sessione per agente | `chat_sessions.agent_id` + `buildPiSessionPath(user, app, agentId, chatId)` | ✅ |
| Creazione chat con agente scelto | `server/src/core/chat/routes.ts:471-494` (`POST /chats` legge `agentId`, valida contro `appDef.agents`, default il primo) | ✅ **nessun cambio di backend** |
| Top bar | `web/src/core/layout/AppTopBar.tsx` (`agentName` → `Chip`) | ✅ pronta a ricevere il nome |

### Cosa manca (i tre punti)

1. `web/src/core/layout/AppWorkspace.tsx:455` — `agentName={manifest.agents[0]?.badgeLabel ?? manifest.agents[0]?.name}`:
   la chip mostra **sempre il primo** agente. Deve venire dalla chat aperta (`chat.agentId`) e, senza
   chat, dall'agente scelto.
2. `web/src/core/chat/ChatWorkspace.tsx:521`, `:760`, `:833` — `createChat(agents[0].id)`.
   Esiste già `pendingDraft.agentId` (`web/src/core/chat/types.ts:35`) e la riga `:532` lo usa, ma
   **nessuno lo valorizza**: il canale c'è ed è morto. Il rail è chi lo valorizza.
3. **Agente attivo nell'URL**: con una chat aperta si deriva da lei; senza chat (`Nuova chat`, refresh
   su `/fitness`) non c'è nessun posto dove leggerlo, quindi l'app non sa per chi sta creando.

### La decisione: due colonne

- **Rail 56 px, sempre visibile**: `←` Launcher in alto, un bottone per agente (iniziale + `title`
  `"Coach · Palestra"`), in fondo l'ingranaggio. Sono **i 56 px che la sidebar collassata occupa già**
  (`AppSidebar` collassata è una colonna da 56 px con `translate-x-[11.5rem]`): invece di svuotarsi,
  quel rail tiene gli agenti. Nessuna colonna nuova.
- **Regola di ripartizione**: nel rail sta ciò che **non** cambia con l'agente (Launcher, impostazioni);
  nella colonna da 240 px ciò che **cambia** (nome e ruolo, `Nuova chat`, ricerca, cronologia). Oggi la
  sidebar mescola le due cose (prima riga: `←` Launcher + "FuegoLAB"), quindi il rail fa **guadagnare**
  una riga.
- **A cronologia chiusa si cambia ancora agente**: è il vantaggio che la sidebar unica non ha.
- **Niente popup dentro l'app**: `Nuova chat` è già dell'agente attivo e il rail è a un click. Il
  foglio con le card degli agenti (ruolo, cosa sanno fare) resta solo al **Launcher**, dove si sceglie
  app *e* agente da zero — fuori da questo ticket.
- **Telefono**: nessun rail. Gli agenti sono una **riga di avatar in cima alla sidebar a vista piena**
  (che c'è già, `variant="mobile"`), e la chip in top bar dice chi è attivo.

### Regole della cornice che valgono qui (DESIGN.md)

- **Il collasso non anima `width`**: si muove il pannello con `translate` (`AppSidebar` lo fa già).
- **La chat non si smonta mai** (SSE): il cambio agente cambia `chats` e la chat attiva, non rimonta
  `ChatWorkspace` — se il cambio agente deve creare una chat nuova, lo fa il flusso esistente.
- **Dove vive lo stato**: superficie, scheda e chat nell'**URL**; chrome del dispositivo in
  `localStorage`. L'agente attivo è conseguenza dell'uno o dell'altro, non un terzo posto.

## Acceptance / Done when

- `AppWorkspace` passa alla `AppTopBar` il `badgeLabel` (fallback `name`) dell'**agente della chat
  aperta**; senza chat aperta, dell'agente scelto. Con `fitness` una chat del dietista mostra
  "Nutrizionista", non "Coach Palestra".
- Un componente `AgentRail` (nuovo, `web/src/core/layout/AgentRail.tsx`) con props
  `{ agents, activeAgentId, onSelect, onLauncher, onSettings }`, 56 px, costruito con `IconButton`
  (il componente che usa già la sidebar collassata), nessuna animazione.
- `AppSidebar` riceve `chats` **già filtrate** sull'agente attivo: nessuna modifica ai suoi props,
  nessuna logica di filtro duplicata (il filtro sta in `AppWorkspace`, dove nasce la lista).
- `Nuova chat` crea con l'agente attivo: `createChat(activeAgentId)` nei tre punti, oppure — meglio —
  il valore arriva da `pendingDraft.agentId`, che finalmente viene valorizzato.
- **URL**: chat aperta → `/fitness/chat/<id>` (come oggi) e l'agente si deriva; senza chat →
  `/fitness/<agentId>` (es. `/fitness/dietitian`). Refresh, indietro e avanti funzionano; un `agentId`
  che non esiste nel manifest ricade sul primo senza crash.
- **`localStorage`** (`fuegolab:agent:<userId>:<appId>`): l'ultimo agente usato, usato **solo** quando
  l'URL non dice nulla (`/fitness` nudo). La chiave contiene `userId` (due account nello stesso browser
  non si scambiano l'agente), si legge dopo il login.
- Se l'app ha un solo agente, **il rail non compare** (niente colonna da 56 px sprecata) e tutto si
  comporta come oggi: è la verifica che il caso `books` non regredisce.
- Telefono: la riga di avatar in cima alla sidebar a vista piena apre l'agente e chiude la vista; la
  top bar resta l'unico indicatore persistente.
- Test: `bun run --cwd web typecheck`, `bun test web/` (nuovo test su derivazione agente-da-URL e su
  `AppWorkspace` che passa il nome giusto), e una prova manuale su `fitness` — due chat, una per agente,
  refresh su `/fitness/dietitian`, ritorno a `/fitness/coach` con le chat giuste.
- Il prototipo (`/__dev/proto`) resta come pagina dev finché il ticket è aperto; alla chiusura si
  cancella `OpenBotProto.tsx` e la route, come prescrive la skill `prototype`.

## Risks

- **Due colonne con il pannello aperto**: 56 + 240 + pannello (min 300) su 1024 lascia ~430 px di chat.
  Va misurato; se non regge, la mitigazione è che il rail si chiuda insieme alla cronologia (un solo
  controllo) — non che il pannello si stringa.
- **Il rail è un terzo bersaglio di click vicino al bordo**: 56 px con `IconButton` da 36 px visibili
  sono al limite. Riusare `IconButton` (44 px di area) e non inventare un avatar più stretto.
- **`manifest.agents[0]`** è citato in `AppWorkspace` anche per la pagina File (`filesAgent`): il
  secondo agente **non ha una pagina File propria**. Non è un bug da chiudere qui, ma va deciso cosa
  mostra "File" quando l'agente attivo è il dietista (i file del dietista sono suoi: il workspace è per
  agente). Se non è chiaro, il ticket resta aperto su quel punto e si chiede.
- **La chip dell'agente nella top bar su telefono** era nascosta prima del rifacimento della cornice:
  ora è visibile, ma con due agenti e un nome lungo ("Nutrizionista") a 390 px può troncare il titolo
  dell'app. Verificare, non assumere.
- **Agenti dichiarati in due posti** (`web/manifest.ts` e `server/index.ts`): un id presente solo nel
  manifest produce una chat che il server rifiuta con `VALIDATION`. Serve un test che confronti gli id
  dei due file per ogni plugin (se il gate del quarto plugin non lo fa già).

## Resolution

Fatto in `b3b530b` (dopo `38f394c`, che porta in git i ticket).

**Come è stato risolto.** Rail da 56px (`AgentRail`) con Launcher e ingranaggio in cima e in fondo,
un `IconButton` per agente; **con un solo agente il rail non compare** (`books` è identico a prima).
L'agente attivo è una **conseguenza**: chat aperta → il suo `agentId`; senza chat → `/fitness/a/<id>`;
`/fitness` nudo → `localStorage` per utente; poi il primo del manifest. Il prefisso `/a/` si consuma
**prima** di leggere la superficie, quindi un agente chiamato `file` non diventa mai la pagina File, e
un id sconosciuto ricade sul primo senza crash. La cronologia (comprese le archiviate) è filtrata
sull'agente attivo e la chip in top bar nomina l'agente della **chat aperta**. `createChat` usa
l'agente attivo nei tre punti e `pendingDraft.agentId` — il canale che esisteva e nessuno scriveva —
ora è vivo.

**Doppioni tolti** (segnalazione dell'utente sullo schermo del prototipo): indietro e impostazioni
stanno **solo** nel rail; la colonna da 240px tiene «Conversazioni» + chevron. Su telefono il rail non
c'è, quindi lì restano entrambi: è l'unico posto.

**Un bug vero trovato dal prototipo E, non dal codice.** `panelMaxWidth` misurava la **shell**
(1024 → 704) invece dello spazio che resta dopo rail e cronologia (728 → 408): a 1024 col pannello al
default la chat scendeva a **308px**, sotto il `CHAT_MIN = 320` che il codice dichiara. Corretto con
il clamp e il `ResizeObserver` sulla colonna del contenuto, più un test dedicato.

**Test**: `scripts/__tests__/agentIds.test.ts` confronta gli id agenti dei manifest web con quelli
delle definizioni server per ogni plugin — un id presente solo nel manifest produceva un `POST /chats`
rifiutato con `VALIDATION`, e si scopriva solo provando. Più 11 test puri sulla grammatica dell'URL.

**Lasciato aperto, dichiarato.** La pagina File del **dietista** è vuota: in `plugins/fitness` il
dietista non dichiara `toolbox`, quindi non ha un workspace. Mostrare i file del coach sotto la chip
«Dieta» avrebbe mentito. Per fargli avere i suoi file serve una riga **nel plugin**
(`toolbox: { workspace: true, … }` + `workspace: true` nel manifest): capability di un agente, non
cornice. Non è stato aperto un ticket: si fa quando il dietista dovrà scrivere sul disco.

Il prototipo `/__dev/proto?variant=E` resta come pagina dev: la sua variante `D` è il reperto della
cornice precedente, e `ShellProto.tsx` è già stato cancellato quando la cornice vera è arrivata.
