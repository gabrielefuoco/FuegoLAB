---
id: 155
title: "ProviderDescriptor: il Core smette di sapere come funziona Pi"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M3
created: 2026-12-13
closed: 2026-12-13
---

## Question

`server/src/core/pi/sessionHost.ts` è 1189 righe e fa almeno sei mestieri: apre e chiude sessioni Pi,
decide la policy dei tool (`toolPolicy.ts`), costruisce il contesto (skill, workspace, sandbox),
traduce eventi in SSE, gestisce `steer` e `abort`, e conosce i "capability" del runtime. Il Core
(`chat/routes.ts`) quindi non ragiona "un provider deve fare X", ragiona "Pi fa X".

Domanda: qual è il **confine minimo** fra Core e provider, tale che (a) ciò che è generico diventi
esplicito e testabile, (b) ciò che è Pi resti in un posto solo, (c) aggiungere un secondo runtime sia
un adapter e non una riscrittura — **senza** aggiungerlo adesso?

Questo ticket è un rifattorizzazione a comportamento costante: nessuna feature nuova, nessun
cambiamento di protocollo, tutti i test verdi senza modifiche alle asserzioni.

## Material

### Cosa abbiamo

- `server/src/core/pi/sessionHost.ts` — apertura sessione, registro `activeTurns` (ticket `150`), eventi.
- `server/src/core/pi/toolPolicy.ts` — 297 righe già isolate: è il primo pezzo che ha un confine suo.
- `server/src/core/pi/fakeSession.ts` — 533 righe: **esiste già** un provider finto per i test. È la
  prova che il seam si può definire e testare senza un secondo vendor.
- `server/src/core/chat/turns.ts` — macchina a stati dei turni, indipendente dal provider (e deve
  restarlo).
- `server/src/core/sandbox/` — il confinamento dei comandi, oggi agganciato al processo Pi.

### La loro soluzione (riferimento, non requisito)

`docs/architecture/structure.md#dependency-direction` e `#state-ownership`, più la riga `## Pi` di
`docs/architecture/providers.md` e `## Compaction ownership` / `## Protocol compatibility`.

Il modello che vale la pena prendere:

1. **Il codice del provider non scrive stato dell'interfaccia.** Manda eventi a un servizio, che scrive
   la proiezione SQLite e *poi* notifica il client. Da noi: l'adapter non conosce SSE, emette eventi
   tipizzati; il writer SSE è del Core.
2. **Le differenze fra provider sono dati, non `if`**: un descriptor dichiara le capability. Loro hanno
   bisogno di: compaction nativa sì/no, `concurrentTurns`, steer nativo, sandbox supportata,
   come si scoprono le skill (`native | plugin | instructions`), come si scarica/aggiorna la CLI.
3. **La compaction ha un proprietario esplicito**: chi la fa (il provider nativamente, o il Core via
   evento di turno) è dichiarato. Da noi Pi la fa nativamente (`compaction.ts` traduce solo gli eventi),
   quindi il descriptor deve dire `compaction: "native"` e il Core non deve avere un ramo "se non è
   nativa".
4. **Gli eventi sono un vocabolario chiuso e versionato**: aggiungere un evento è un atto deliberato. Il
   loro `Protocol compatibility` è la versione multi-tenant della stessa idea.

### Il confine che scegliamo

```ts
// shared/src/provider.ts — nessun import di React, DB, Pi
export interface ProviderDescriptor {
  id: "pi";
  capabilities: {
    compaction: "native" | "turn-event";
    steer: "native" | "queued";
    concurrentTurns: boolean;
    sandboxedCommands: boolean;
  };
  events: readonly ProviderEventType[];
}

export interface ProviderAdapter {
  descriptor: ProviderDescriptor;
  openSession(input: OpenSessionInput): Promise<ProviderSession>;
  listModels(): Promise<ModelInfo[]>;
}

export interface ProviderSession {
  runTurn(input: RunTurnInput): AsyncIterable<ProviderEvent>;
  steer(text: string): Promise<void>;
  abort(reason: string): Promise<void>;
  dispose(): Promise<void>;
}
```

Il Core parla solo di `ProviderEvent` (unione chiusa che oggi corrisponde a ciò che `sse.ts` riceve da
Pi), e `chat/` non importa più nulla da `core/pi/`.

## Riferimenti OpenBot

- `docs/architecture/structure.md#dependency-direction` — La freccia delle dipendenze:
  `packages/contracts` non ha dipendenze di Electron, Node.js, SolidJS, provider o Cloudflare; renderer e
  preload non possono importare il codice applicativo; i divieti sono imposti da override
  `noRestrictedImports` in `biome.json`, non dalla buona volontà. È l'argomento per cui
  `shared/src/provider.ts` deve restare senza import: la loro guardia è il linter, la nostra è il grep
  dentro il test.
  - sorgente: `packages/contracts/src/ipc-agent-events.ts` (`AgentEvent`, `isAgentEvent`) — il
    vocabolario chiuso degli eventi vive nel pacchetto dei contratti ed è validato al confine, non
    dedotto da chi lo consuma.
- `docs/architecture/structure.md#state-ownership` — "Provider code cannot write UI state. It sends
  events to `AgentService`, which writes SQLite projections before the main process sends changes to
  the renderer". In più: `~/.pi`, `~/.codex`, `~/.claude` sono stato **del provider** (login e resume),
  non memoria delle conversazioni. Da noi: l'adapter possiede la sessione Pi e la sua cartella, il Core
  possiede `chat_turns` e lo SSE.
  - sorgente: `src/backend/agent/provider-runtime.ts` (`ProviderPort`: `isReady`, `clientFor`,
    `clientForAgent`, `listModels`; e `#emit: (event: AgentEvent) => void` **iniettato**) — l'adapter
    riceve una callback, non un handle sul database né sulla UI.
- `docs/architecture/providers.md#compaction-ownership` — Chi compatta è dichiarato per provider: Codex
  e Muse via eventi di turno, Pi via risposta alla request, Claude nativamente, ACP e ACP custom senza
  operazione esplicita (Antigravity prende il modo `handoff` e ruota la sessione salvando i passaggi).
  È il modello del nostro `capabilities.compaction: "native"`: un valore, non un `if` nel Core.
  - sorgente: `src/backend/agent-client.ts` (`AgentClient.contextCompaction?: "events" | "request" |
    "native" | "handoff" | "unsupported"`, `compactsOnDemand`, `fixedContextCompaction`)
  - sorgente: `src/backend/pi-client.ts:216` (`contextCompaction = "request"`) e
    `src/backend/agent/context-compaction.ts` (`compactsOnRequest`) — il valore è letto, non indovinato.
- `docs/architecture/providers.md#protocol-compatibility` — Come si aggiunge una capability senza
  rompere i client: v7 aggiunge i valori di provider `pi` e `muse` e gli adapter v1–v6 già rilasciati
  non cambiano; un client vecchio non riceve provider che non sa decodificare; una feature nuova è una
  route **opzionale con suffisso di versione** (`providers-v5`, `agent-session-settings-v1`,
  `acp-registry-v1`), e i client nascondono i controlli che non hanno. Da noi vale per `events`:
  aggiungere un `ProviderEventType` è un atto versionato, non una riga.
- `docs/architecture/providers.md#pi` — Cosa un descriptor deve davvero dichiarare su Pi: `--mode rpc`
  senza wrapper ACP, request con ID, `agent_settled` che chiude il turno (una `prompt` accettata non
  vuol dire completata), modelli letti dal CLI vivo, **una sessione Pi per processo e il processo che
  muore con la sessione o col thread**, MCP registrati via estensione. È la lista da cui ricavare i
  campi del nostro descriptor; il resto resta dentro l'adapter.
  - sorgente: `src/backend/provider-drivers.ts` (`BuiltInProviderDriver`: `id`, `resolveCli`,
    `createClient`, `catalog`, `accounts`, `cliProvider` per chi gira sul CLI di un altro) — il
    descriptor come dato, con una funzione di risoluzione del binario al suo interno.
  - sorgente: `src/backend/pi-rpc.ts` (spawn del CLI Pi con `detached: PROVIDER_PROCESS_GROUP`,
    `endProcessGroupOnExit`) — la sessione Pi è un processo, e si vede dal file che la apre.
- `docs/architecture/change-rules.md#change-rules` — Regola 1: un tipo va in `packages/contracts` solo
  se attraversa un confine di processo o di applicazione. Regola 2: la validazione sta accanto al
  contratto. Regola 3: i payload specifici del provider restano nell'adapter e si traducono
  all'ingestion. Sono tre delle nostre acceptance scritte da qualcun altro.
  - sorgente: `src/backend/agent/thread-items.ts` (`toThreadItem`, dalla riga 376) — la traduzione
    "all'ingestion" realizzata: una catena di `if (type === …)` che normalizza i payload dei vari
    provider in `ThreadItem`.
- `docs/architecture/change-rules.md#required-verification` — Il livello di test atteso su un confine:
  il test più stretto pertinente più il lint dei file toccati, con gli e2e live lasciati manuali perché
  richiedono credenziali e dati isolati. Conferma il taglio del nostro ticket: il test a due adapter è
  unitario, non un e2e.

### Trappole dalle loro note

- `AgentClient` (`src/backend/agent-client.ts:32`) ha una quarantina di metodi quasi tutti opzionali
  (`releaseThread?`, `holdsBackgroundWork?`, `newestTurnId?`, `sessionMcpServerName?`, `imageInput?`…):
  il seam "capability dichiarate come dati" è degenerato in interfaccia-dio, dove ogni provider nuovo
  aggiunge un `?` invece di un valore. Il nostro `ProviderDescriptor` deve restare piccolo e chiuso: un
  metodo nuovo è un ticket, non un `optional`.
- `fixedContextCompaction(provider)` (`src/backend/agent-client.ts:20`) è letteralmente un `if` sul
  provider id nel percorso del Core, accanto al dato che dovrebbe sostituirlo. È il caso da rendere
  impossibile: se per far passare il test a due adapter serve un `if (provider.id === …)` nel Core, il
  confine è nel posto sbagliato.
- `docs/architecture/providers.md#pi`: "Each Pi session of the server starts its own process, and the
  process stops with that session or with the thread". La sessione è l'unità di vita del provider: se il
  Core crede di possederla, la ricrea o la chiude due volte.
- `docs/architecture/providers.md#pi` (#6191): l'`Access` setting non limita i server MCP, come per
  Claude e Codex. Una regola che sembrava generale ("l'accesso vale ovunque") è in realtà per-provider:
  è il motivo per cui la nostra policy dei tool va scritta in `09-provider.md` come ipotesi del Core,
  non come verità.
- `toThreadItem` (`src/backend/agent/thread-items.ts`) vive in un file di 808 righe fatto di catene
  `if (type === …)` per normalizzare i payload: la traduzione fatta in un posto è un contratto, la
  traduzione sparsa è un file che nessuno rilegge. Il nostro `providers/pi/translate.ts` deve essere
  l'unico posto in cui si legge la forma di un evento Pi.

## Acceptance / Done when

- `shared/src/provider.ts` esiste e non importa nulla di Pi, DB o React (verificabile con un grep nel
  test, come fa `shared/src/__tests__/` per gli altri contratti).
- `server/src/core/providers/registry.ts` risolve l'adapter da `LLM_PROVIDER` (oggi solo `"pi"`); un
  valore sconosciuto fallisce all'avvio con un messaggio esplicito, non a metà turno.
- `server/src/core/pi/sessionHost.ts` è diviso in `providers/pi/adapter.ts` (apertura sessione, eventi)
  e `providers/pi/translate.ts` (evento Pi → `ProviderEvent`). Nessun file del Core importa
  `@earendil-works/pi-coding-agent` — **tranne** l'adapter e `toolPolicy`.
- `chat/routes.ts` non contiene più `if` su Pi: parla di `ProviderEvent` e di
  `session.steer/abort/dispose`.
- Un test che monta **due** adapter (Pi reale con `fakeSession` + un adapter finto che emette gli stessi
  eventi) e fa passare gli stessi test di turno su entrambi. Se il seam è sbagliato, questo test non si
  scrive: è il criterio di verità del ticket.
- La compaction resta "native" e il test di `147` non cambia.
- `typecheck` e `bun test` verdi; nessun file spostato cambia le stringhe di errore esposte.
- Documento breve in `docs/spec/` (`09-provider.md`, 60 righe) che dice qual è il contratto e cosa
  bisogna scrivere per aggiungere un provider: senza questo, il seam si riempie di scorciatoie in due
  settimane.

## Risks

- **Rifattorizzazione senza feature = zero feedback degli utenti.** Il rischio è spendere due giorni e
  non avere nulla da mostrare. Mitigazione: il ticket è *piccolo di proposito* (niente astrazione delle
  skill, niente model catalog, niente download dei CLI); se cresce, si chiude e si riapre più stretto.
- **Il seam sbagliato costa più di nessun seam.** Il test a due adapter è la difesa: se per far passare
  gli stessi test bisogna aggiungere `if (provider.id === …)` nel Core, il confine è nel posto sbagliato.
- **`toolPolicy` e `sandbox`**: sono *del provider* o del Core? Oggi sono mescolati. Decisione: la
  policy dei tool è del Core (è una regola di sicurezza nostra), il **come** applicarla è dell'adapter.
  Se ne accorge chi scrive il secondo adapter — quindi va scritta nel documento `09-provider.md` come
  ipotesi, non come verità.
- **Il nome del pacchetto Pi cambierà**: tutto il valore di questo ticket si perde se il Core continua a
  importare `@earendil-works/pi-coding-agent` "solo per un tipo". Il grep nel test è la guardia.

## Resolution

Fatto in `940752c`.

Il confine, con **comportamento costante**:

```
shared/src/provider.ts                      il contratto (descriptor, capabilities, 9 ProviderEvent)
server/src/core/providers/types.ts          cosa il Core ha il diritto di chiedere
server/src/core/providers/registry.ts       AGENT_PROVIDER → adapter; id sconosciuto = errore all'avvio
server/src/core/providers/pi/adapter.ts     il provider
server/src/core/providers/pi/translate.ts   evento Pi → ProviderEvent (l'unico che legge l'SDK)
server/src/core/pi/sessionHost.ts           14 righe, alias deprecato
```

`chat/routes.ts` perde **111 righe nette**: niente più `if` su Pi.

**Il criterio di verità è soddisfatto**: `twoAdapters.test.ts` monta il Pi vero e un adapter **finto** che
emette `ProviderEvent`, e fa passare **lo stesso** scenario su entrambi — stessi eventi, stesse SSE,
stesso esito, stesso testo. Se servisse un `if (provider.id === …)`, non compilerebbe.

`boundary.test.ts` trasforma il grep in guardia: la lista dei file che importano il SDK è dichiarata, e
aggiungerne uno fa fallire il test finché non scrivi perché.

**Il segno che il seam è nel posto giusto**: quando il 151 (scritto sull'API vecchia) è stato integrato,
l'adattamento è stato **due rinomine nel chiamante** — zero modifiche al contratto.
