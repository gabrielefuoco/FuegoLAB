---
id: 157
title: "Contratti versionati: una feature nuova è una route nuova, non un campo in più"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M3
created: 2026-12-13
closed: 2026-12-13
---

## Question

Oggi `shared/src/sse.ts` è un vocabolario unico e `shared/src/*.ts` sono i DTO del server e del client
insieme. Funziona perché abbiamo **un** client e lo aggiorniamo insieme al server. Smette di funzionare
al primo client che non si può aggiornare nello stesso momento dell'altro: la PWA installata sul
telefono che resta una settimana indietro, la CLI `fuego` già distribuita, un future client mobile.

La lezione di OpenBot (`docs/architecture/team-api.md`, 86k caratteri di cui la maggior parte è
**protocollo versionato**) è che lì non si aggiunge un campo a un payload: si aggiunge una **capability
opzionale** con la sua route, e il campo nuovo vive dentro quella. Il client che non la conosce non la
chiede, e nessuno decodifica un payload che non sa leggere.

Domanda: quale versione minima di questa disciplina possiamo adottare **ora**, quando i client sono
due e mezzo, senza inventare un protocollo per un futuro che non c'è?

## Material

### Cosa abbiamo

- `shared/src/sse.ts`: unione chiusa di eventi SSE (turn_start, thinking_delta, tool_start/end,
  text_delta, compaction_start/end, hitl_proposed, attachment_delivered, turn_end, error). Aggiungere
  un tipo oggi è già un atto esplicito, ma **non c'è un meccanismo** per un client vecchio: il parsing
  è rustico (`switch`), e un tipo ignoto finisce in un ramo di default non testato.
- Alla riga `shared/src/sse.ts:237` c'è già una funzione `event: SseEvent` che forza l'esaustività:
  è il seme della disciplina, non il contrario.
- La CLI ha il proprio `config.ts` e parla con `/api` per mezzo dei token: è il secondo client reale.
- `152` e `151` stanno per aggiungere eventi e route: se non c'è una regola, le aggiungono *ad hoc* e
  il problema arriva dopo, quando è caro.

### La loro soluzione (riferimento, non requisito)

`docs/architecture/team-api.md` (le parti su compatibilità e sul supporto delle versioni), le righe
`## Protocol compatibility` di `docs/architecture/providers.md`, e la regola 9 di
`docs/architecture/change-rules.md` ("niente percorsi di compatibilità senza condizione di rimozione e
un test di quella condizione").

Il modello che vale la pena prendere:

1. **Una capability è una route opzionale con suffisso di versione** (`queue-edit-v1`,
   `agent-threads-v1`, `acp-registry-v1`). Il client la scopre (o la dichiara nel handshake) e se non
   c'è non mostra il controllo.
2. **Il decoder di un client vecchio non vede i campi nuovi**: un adapter di protocollo traduce
   payload nuovo → forma vecchia, e resta finché una release nella finestra di supporto parla la
   versione vecchia. Poi si rimuove, con un test che dimostra la rimozione.
3. **Le versioni non si cancellano a caso**: la finestra di supporto è una decisione scritta, non
   "finché nessuno si lamenta".
4. **Il campo nuovo dentro un payload vecchio è il caso peggiore**: o è additivo e il client lo ignora
   (allora va testato *il client vecchio che lo ignora*, non solo il nuovo che lo legge), o non si fa.

### La nostra variante (decisione)

Non copiamo il Team API (noi non federiamo host). Adottiamo tre regole minime e un meccanismo:

1. **SSE**: ogni evento nuovo è additivo e ogni client **deve** ignorare i tipi che non conosce. Il test
   esiste già per forma, va reso esplicito: un `EventSource` parser con un tipo ignoto non deve
   lanciare.
2. **Route**: una feature nuova che ha bisogno di scrivere stato prende un path versionato
   (`/api/v1/queue/...`). Il vecchio path si tiene finché la PWA in produzione è una versione che
   ancora lo usa; la condizione di rimozione è "nessuna versione installata < N" (misurabile: la
   versione client è in ogni richiesta di SSE, la aggiungiamo qui).
3. **DTO**: `shared/` può crescere additivamente; togliere o rinominare un campo richiede la stessa
   condizione di rimozione. Il ticket introduce un `shared/src/version.ts` con la versione del
   protocollo e la lista dei client noti, e la verifica che il client dichiari la propria.

## Riferimenti OpenBot

- `docs/architecture/team-api.md#team-api-compatibility-boundary` — il confine di compatibilità del Team
  API, e la parte che conta per noi è la **finestra di supporto**: "le release degli ultimi 60 giorni".
  Un protocollo che nessuna release nella finestra parla si può cancellare; la PR che lo cancella alza
  il minimo di protocollo e, quando le app vecchie devono aggiornarsi, la minima versione dell'app, e un
  controllo di CI rifiuta una minima versione dell'app più giovane di 60 giorni. La stessa PR porta un
  changelog e i test nelle **due direzioni**: vecchio-client/nuovo-host e nuovo-client/vecchio-host.
  È la versione operativa della nostra "condizione di rimozione": una data, un controllo, non una
  promessa.
  - sorgente: `src/main/team-api-server.ts` (`#protocolIssue`) — la negoziazione vera: senza header
    `OpenBot-Protocol-Version` o `OpenBot-App-Version` → 426 `client_update_required`; header presenti
    ma invalidi → 400 `protocol_error`; fuori dall'intervallo supportato → 426 con
    `client_update_required` (client più vecchio) o `host_update_required` (client più nuovo).
- `docs/architecture/providers.md#protocol-compatibility` — il caso concreto: v7 aggiunge i valori di
  provider `pi` e `muse`, gli adapter v1–v6 già rilasciati **non cambiano**, un client vecchio non
  riceve provider che non sa decodificare (restano validi solo per la creazione di agenti nuovi). Le
  route opzionali hanno il suffisso di versione nel nome (`providers-v5`, `agent-session-settings-v1`,
  `acp-registry-v1`), e i client nascondono i controlli che il loro host non annuncia.
  - sorgente: `packages/contracts/src/team-protocol/v1.ts` (`TEAM_PROTOCOL_V1`,
    `TEAM_PROTOCOL_VERSION_HEADER = "OpenBot-Protocol-Version"`, `TEAM_APP_VERSION_HEADER`,
    `TEAM_CAPABILITIES_HEADER`, `TEAM_PROTOCOL_V1_WEBSOCKET = "openbot-team-v1"`) — è il nostro
    `X-Client-Version` + `PROTOCOL_VERSION`, con un nome definitivo invece di uno da inventare.
  - sorgente: `packages/contracts/src/team-protocol/optional-routes.ts` (`OptionalRouteCodec`, un file
    `*-v1.ts` per capability) e `packages/contracts/src/team-protocol/current.ts`
    (`TEAM_CAPABILITY_REGISTRY`, con `since: 1 | 7 | 8 | 9 | 10` e il flag `bootstrap` accanto a ogni
    nome) — una feature nuova è un file più una riga di registro **che porta la versione che l'ha
    introdotta**: è esattamente la tabella "versione → cosa aggiunge" del nostro
    `shared/src/version.ts`.
- `docs/architecture/providers.md#local-context-indication` — il campo additivo dentro un payload
  vecchio, nel caso in cui hanno deciso di farlo: `contextStates` è opzionale, gli adapter Team già
  rilasciati **lo omettono**, e `fitRuntimeSnapshot` lo scarta per primo; una lettura vecchia o non
  supportata resta assente, e assente non è zero. Il lettore nuovo non deve assumere la presenza del
  campo, e il client vecchio che lo ignora va testato tanto quanto quello nuovo che lo legge.
- `docs/architecture/team-api.md#encrypted-websocket-fallback` — una capability può essere un
  **trasporto**, non una feature: se Signal annuncia `team-relay-v1` e le quattro data channel non si
  aprono in due secondi, si prova il relay; un Signal o un host più vecchio, o un host in rete privata,
  tiene il comportamento WebRTC originale, e nessun peer sposta una sessione già autenticata su un altro
  trasporto. La forma della scoperta (`*-v1` annunciata, fallback conservato) è quella che serve a noi.
  - sorgente: `packages/contracts/src/team-protocol/v10.ts` (`TEAM_ABSENT_CAPABILITIES_HEADER =
    "OpenBot-Absent-Capabilities"`, `TEAM_CAPABILITY_BASELINE_CAPABILITY`, liste `capabilities` /
    `absent`) — il punto in cui le liste di capability diventano troppo lunghe per essere rimandate
    intere.
- `docs/architecture/structure.md#state-ownership` — la stessa disciplina applicata a un **file**, non a
  una route: `browser-tabs.json` è versionato nel file (`v1` prima di `BrowserEnvironment`, `v2` che lo
  porta) ed è sempre riscritto alla versione corrente; un downgrade che trova una versione più nuova
  lascia il file intatto e salva le sue tab in `<file>.v2` (`src/backend/versioned-json-store.ts`). È il
  modello per un DTO/contratto versionato: la versione è scritta nel dato, e chi è più vecchio non
  sovrascrive.
- `docs/architecture/change-rules.md#change-rules` — regola 9: "Do not add temporary compatibility paths
  without a removal condition and a test for that condition. Team API protocol adapters stay while a
  release in the support window speaks their protocol." È la frase che rende la nostra disciplina
  eseguibile e la ragione per cui il ramo di compatibilità entra solo con il test che ne dimostra la
  rimozione. Regola 1: un tipo va in `packages/contracts` solo se attraversa un confine di processo.
- `docs/architecture/change-rules.md#required-verification` — il livello di test atteso su un confine:
  il più stretto pertinente più il lint dei file toccati, con gli e2e che richiedono credenziali lasciati
  manuali. Da noi: i test in `shared/src/__tests__/` (tipo SSE sconosciuto, DTO con campo extra) sono
  unitari e devono girare senza server.

### Trappole dalle loro note

- `FROZEN_PROVIDERS` (`src/main/team-api/provider-visibility.ts`) è una tabella scritta a mano per ogni
  protocollo da 1 a 7, consultata con `Math.min(protocol, 8)`, che decide cosa un peer vecchio non deve
  vedere: aggiungere un provider significa aggiornare N liste, e sbagliarne una manda a un client v4 un
  provider che non sa decodificare. È il debito che nasce quando la compatibilità è una lista copiata
  invece di un dato con la sua versione accanto.
- Una capability non è gratis: a v7 e v8 la lista si ferma a 128 nomi e non ci sta più niente
  (`packages/contracts/src/team-protocol/capability-limits.ts`: 128 per v7 e v8, 256 da v9), quindi
  v9 deve alzare il limite e v10 deve mandare `capabilities` + `absent` contro una baseline congelata,
  con il marker `long-capability-lists-v1` per WebRTC dove non esiste un header in cui negoziare. Due
  protocolli consumati solo per fare spazio: il budget delle capability è un costo reale.
- L'errore di compatibilità ha codici stabili (`client_update_required`, `host_update_required`,
  `protocol_error`) e **ferma il data plane**: una compatibilità o un errore di protocollo confermati
  bloccano richieste e riconnessione automatica finché l'utente non preme Retry, non riavvia o non
  aggiorna. Per noi il contrario: un client sotto `MIN_SUPPORTED_CLIENT` viene **loggato e contato**, non
  rifiutato, perché rifiutarlo senza il conteggio rende impossibile sapere quando alzare la soglia.
- Da v8 provider id e auth kind sono **valori aperti**: un nuovo provider è un valore, non un protocollo
  nuovo, e un client che non lo conosce **tiene** l'agente e lo mostra disabilitato con un invito ad
  aggiornare. È la differenza fra "ignora ciò che non conosci" e "cancella ciò che non conosci": la
  seconda perde dati dell'utente e non si può annullare.
- Il rilevamento delle capability lato host è, in `src/main/team-api-server.ts`, una catena di centinaia
  di `if (capability === …) return this.#options.x !== undefined`: la capability come dato funziona
  finché il dato è uno solo; quando il dato è "trenta feature in un `if`", aggiungerne una è una
  modifica a un file da 4000 righe. La nostra lista di capability deve restare una mappa dichiarativa.

## Acceptance / Done when

- `shared/src/version.ts`: `PROTOCOL_VERSION: number`, `MIN_SUPPORTED_CLIENT: number`, e un commento
  con la tabella "versione → cosa aggiunge" (la prima riga è questa).
- Ogni richiesta SSE e ogni richiesta della CLI mandano `X-Client-Version`; il server **logga** (non
  rifiuta) un client sotto `MIN_SUPPORTED_CLIENT`, con il conteggio per versione esposto in
  `/api/v1/metrics` (o nel log di avvio, se le metriche non ci sono ancora).
- Test in `shared/src/__tests__/`: un parser SSE che riceve un tipo sconosciuto non lancia e non perde
  gli eventi successivi; un DTO con un campo extra viene decodificato dal client vecchio senza errori.
- Regola scritta in `docs/spec/` (o in `README.md`, sezione Contratti): "una feature nuova che cambia
  il protocollo aggiorna `PROTOCOL_VERSION` e la tabella; una feature che non lo cambia non tocca
  niente".
- `shared/src/sse.ts` documenta, riga per riga, la versione che ha introdotto ogni evento (retroattivo:
  gli eventi esistenti sono `v1`).
- Nessuna riga di codice di compatibilità entra **senza** un test che ne dimostra la condizione di
  rimozione (per ora: un test che verifica che il ramo di compatibilità sia raggiungibile solo da una
  versione client dichiarata vecchia).

## Risks

- **Burocrazia su un prodotto con un utente solo.** Se non c'è nessun client vecchio in giro, questa
  disciplina è solo attrito. La mitigazione è che costa tre righe per feature: se comincia a costare
  dieci, il budget è il segnale che stiamo versionando troppo.
- **La versione del protocollo diventa un numero che nessuno guarda**: senza il conteggio per versione
  nel log/metriche, `MIN_SUPPORTED_CLIENT` non si può alzare con cognizione. Il conteggio è la parte
  che rende la regola viva, non la costante.
- **Sovrapposizione con `152`**: la coda aggiunge eventi SSE. Va aperto questo prima o insieme, altrimenti
  la coda diventa l'esempio negativo da cui partire.
- **La PWA non ha un sistema di rilascio versionato** (è servita dal server): "client vecchio" per lei
  significa una finestra di cache del service worker. Va scritto: il suo caso reale è la cache, non
  l'installazione.

## Resolution

Fatto in `fe8da7c`.

`PROTOCOL_VERSION = 1`, `MIN_SUPPORTED_CLIENT = 1`, `X-Client-Version` da SSE e CLI, tabella
«versione → cosa aggiunge», `@since v1` su **ogni** evento, e il server che **logga senza rifiutare** chi
sta sotto il minimo (`/api/metrics` → `clients: {byVersion, belowMinimum, minSupported}`).

**La regola è eseguibile, non un proposito**: `protocolSnapshot.test.ts` confronta un golden di 19 righe.
Togliere `chatTitle` da `turn_end` fa fallire **due** difese in ordine — il `typecheck` (il `Record`
esaustivo non compila) e, se si «aggiusta», lo snapshot con un messaggio che dice cosa fare. Provato
rompendo e ripristinando.

**La PWA che si accorge di essere vecchia**: `registerSW` non esisteva e `autoUpdate` ricaricava la
pagina **da sola**, potenzialmente a metà risposta. Ora c'è una striscia `role="status"` con
«Ricarica»/«Dopo», che **aspetta** se c'è uno stream attivo (`streamGate` conta gli stream, non un
booleano; la regola è una funzione pura, testata senza DOM).

**Non fatto, dichiarato**: `426 client_update_required` (senza conteggio per versione non si sceglie la
soglia, e rifiutare adesso romperebbe la PWA che vogliamo non rompere — la condizione per aggiungerlo è
il test `clientVersion.test.ts`, che oggi afferma il contrario); rotte `/api/v1/…` versionate (non c'è
oggi una rotta da cambiare); `X-Client-Version` su tutte le fetch del web (il ticket diceva SSE e CLI).
