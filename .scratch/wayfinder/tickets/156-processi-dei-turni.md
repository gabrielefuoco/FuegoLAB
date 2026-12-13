---
id: 156
title: "Processi dei turni: gruppo, spegnimento pulito e una riga di misura per turno"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M3
created: 2026-12-13
closed: 2026-12-13
---

## Question

Una sessione per turno (ticket `150`) significa che ogni turno apre un processo Pi. Due domande che
oggi non hanno risposta:

1. **Cosa resta vivo quando il turno finisce?** Un comando `bash` lanciato dall'agente gira nel
   sandbox, ma i processi che *quel* comando ha generato (un `pip install`, un `ffmpeg`, un server
   avviato per sbaglio) non sono nel registro dei turni: nessuno li chiude. E quando il server riceve
   `SIGTERM`, i turni attivi vengono abortiti — ma i loro figli?
2. **Quanto costa un turno?** Non abbiamo una misura: durata, tempo dei comandi, token, esito. Sul mate
   questo significa non sapere se una chat è lenta per il modello, per il sandbox o per il disco.

Il ticket chiude entrambe: i processi di un turno sono un **gruppo** che si spegne con il turno, e ogni
turno completato lascia **una riga** di misura aggregabile.

## Material

### Cosa abbiamo

- `server/src/core/pi/sessionHost.ts`: `openSession` / `dispose`, registro `activeTurns`.
- `server/src/core/sandbox/` + `supervisor/`: i comandi girano in container. Il processo `bash` è nel
  sandbox, quindi il "gruppo di processi" del server non lo contiene: **questo cambia la soluzione**
  rispetto a OpenBot (vedi sotto).
- `server/src/core/observability/`: log con redazione. Le metriche hanno già un ingresso
  (`metrics?.onSseError`).
- `chat_turns` ha `created_at`/`updated_at` ma non durata, token né tempo dei tool.

### La loro soluzione (riferimento, non requisito)

`docs/architecture/providers.md#idle-provider-sessions` (la sezione più densa: leggere tutta) e
`## Local turn measurements`.

Il modello che vale la pena prendere:

1. **Il CLI è leader del proprio gruppo** (`setsid`-equivalente), e alla sua uscita si manda `SIGTERM`
   al gruppo residuo, poi `SIGKILL` dopo 2 secondi. Senza questo, un server MCP figlio sopravvive al
   padre (gliel'è successo).
2. **Comandi e server non sono la stessa cosa**: un comando shell gira in un gruppo proprio, così un
   server che l'agente ha avviato **continua** a vivere. La regola non è "uccidi tutto", è "uccidi
   l'albero sbagliato".
3. **Una riga `[provider-turn]` per turno finito**, a livello `info`: provider, sistema, esito,
   `elapsedMs` (dalla consegna), `turnMs` (da `turn/started`), tempo dei tool, comandi eseguiti,
   richieste, token (cached/non cached/creati), costo. Poi uno **script di report** che raggruppa per
   provider e per esito.
4. **I token si contano per tipo di messaggio, non per somma**: "cached read" e "uncached input" hanno
   prezzi diversi; sommarli produce un numero che sembra un costo e non lo è.
5. **Un turno interrotto ha un esito suo** (`interrupted`), diverso da `failed`: il report non deve
   contare un restart come un errore del modello.
6. **Nota di ripresa**: quando una sessione riprende dopo un restart, dire all'agente che *nessun*
   server è ripartito. Loro lo fanno perché Antigravity annunciava ai subagenti una perdita che non
   c'era; da noi vale come igiene (un agente che crede di aver perso il sandbox si comporta in modo
   strano).

### La nostra variante (decisione)

I comandi girano **dentro un container**, quindi `process.kill(-pid)` sul server non li raggiunge: il
gruppo va chiuso **nel sandbox** (il supervisor conosce già il container del workspace). Il ticket
quindi: (a) marca ogni sessione Pi come leader di gruppo sul host, (b) passa al supervisor l'elenco
dei PID/comandi avviati nel turno, (c) al `dispose` chiude il gruppo host e i comandi del sandbox, con
la distinzione comando/server.

## Riferimenti OpenBot

- `docs/architecture/providers.md#idle-provider-sessions` — la sezione più densa (circa 60 righe): una
  sessione caricata tiene il CLI, i suoi server MCP e i terminali in background, si scarica quando non
  ha turno e si riapre al turno dopo. Contiene la meccanica esatta che ci serve: fuori da Windows il CLI
  nasce **leader del proprio gruppo di processi**, alla sua uscita si manda `SIGTERM` a ciò che resta
  del gruppo e `SIGKILL` dopo 2 secondi; i comandi shell girano in gruppi propri, così un server che
  l'agente ha avviato **continua**; gli agenti ACP non ricevono gruppo, perché lasciano i comandi nella
  shell dell'agente e lo stop del gruppo ucciderebbe un server voluto dall'utente; Windows chiude
  l'albero con `taskkill /T`. In fondo alla sezione: `SESSION_RELOAD_NOTE` e la chiusura dei reader.
  - sorgente: `src/backend/provider-process-group.ts` (`PROVIDER_PROCESS_GROUP = process.platform !==
    "win32"`, `GROUP_KILL_GRACE_MS = 2_000`, `endProcessGroupOnExit`, `readProcessGroupOutput`,
    `isProcessGroupLeader`) — 127 righe: `process.kill(-leader, signal)`, e i gruppi vengono chiusi
    anche sull'`exit` del processo host.
  - sorgente: `src/backend/windows-process-tree.ts` (`taskkillTree`) — la chiusura dell'albero su
    Windows, scritta come **non** equivalente al gruppo POSIX.
  - sorgente: `src/backend/idle-thread-pool.ts` (`IdleThreadPool`: `releaseAfterMs`, `idleLimit`,
    `canRelease`, `dispose`, `reopen`, `wake`) — lo scarico per inattività è una policy con parametri,
    non un timer sparso nei client.
  - sorgente: `src/backend/agent/memory-hold.ts` (`MemoryHold`, `releaseIdleThreads`,
    `releaseQuietBackgroundThreads`) — quando la memoria è critica si chiude in blocco ciò che è
    inattivo.
- `docs/architecture/providers.md#local-turn-measurements` — la specifica esatta della riga di misura:
  una `[provider-turn]` per traccia finita a livello `info`; `elapsedMs` dalla consegna quando è
  disponibile, `turnMs` da `turn/started`, il tempo dei tool include i comandi e gli intervalli
  sovrapposti contano una volta in ogni totale; ogni totale porta **quanti** turni hanno fornito il
  valore, e zero conteggi significa "sconosciuto", non zero; il report raggruppa per provider, sistema
  operativo ed esito.
  - sorgente: `src/backend/agent/turn-lifecycle.ts` — `createOpenBotLogger("provider-turn")` alla riga
    178 e `turnMetrics.info("Turn", { … })` alla riga 5010, con `platform`, `elapsedMs`, `status`
    (`completed` / `interrupted` / `failed`), `modelRequests`, `cachedInput`, `uncachedInput`,
    `cacheCreation`, `costUsd`, `costSource`.
  - **non verificabile**: il documento cita `scripts/provider-turn-report.ts` (riga 428), ma `scripts/`
    non è nel nostro clone sparse (`git sparse-checkout list`: docs, packages/contracts, src/backend,
    src/main, src/preload). Lo script di report è "citato, non verificato": non citarlo in codice.
- `docs/architecture/analytics.md#agent-usage-analytics` — perché i token non si sommano: cached read,
  input non cacheato e cache creation hanno prezzi diversi, e il contatore `:codex:cache-writes`
  sostituisce `:codex` proprio perché quest'ultimo contava le scritture di cache come input non
  cacheato; un campo mancante resta **sconosciuto** e non zero; i costi sono una stima di listino API,
  non un addebito di abbonamento.
  - sorgente: `src/backend/agent/usage-collection.ts` (`collectProviderUsage`, `codexTokens`) — la
    raccolta per tipo di messaggio, con i contatori legati alla sessione del provider.
- `docs/architecture/analytics.md#resource-sampling` — l'attribuzione dei processi: un PID registrato
  dal **sito di spawn** appartiene a quel provider, i figli ereditano il nome, e su Windows
  `provider_tree_supported: false`. Una CPU misurata tra due campioni non vede un comando corto. È
  l'avvertimento per il nostro registro di PID del turno: senza registrazione allo spawn, un figlio è
  invisibile al `dispose`.
  - sorgente: `src/backend/provider-processes.ts` (`registerProviderProcess`, `providerProcessIds`) —
    17 righe: una `Map<pid, provider>` popolata allo spawn e svuotata sull'`exit`.
- `docs/architecture/providers.md#pi` — "Each Pi session of the server starts its own process, and the
  process stops with that session or with the thread": il processo è del turno/sessione, non del server.
  È la ragione per cui il gruppo si chiude nel `dispose` del turno e non alla fine del processo host.
  - sorgente: `src/backend/pi-rpc.ts` (spawn con `detached: PROVIDER_PROCESS_GROUP` e
    `endProcessGroupOnExit(child)`) — il CLI Pi è già, nei fatti, un leader di gruppo.
- `docs/architecture/change-rules.md#change-rules` — regola 4: le modifiche di schema stanno nel modulo
  dello schema e portano test di migrazione (è il vincolo per le colonne nuove di `chat_turns`: durata,
  token, tempo dei tool). Regola 10: si logga solo con il logger, ogni riga è timestampata, prefissata e
  con i segreti redatti, e `registerSecretValue` copre i valori che nessun pattern riconosce — quindi la
  riga `[turn]` non deve mai contenere testo di messaggio né percorsi di file.
- `docs/architecture/change-rules.md#required-verification` — il test più stretto pertinente più il
  lint dei file toccati; gli e2e live dei provider sono manuali, con dati temporanei isolati. Da noi: il
  test POSIX sul gruppo salta esplicitamente su Windows, e la verifica `SIGTERM` → `SIGKILL` non si
  finge verde su una macchina che non sa cos'è un process group.

### Trappole dalle loro note

- Un figlio di un server MCP è sopravvissuto al CLI di Claude: è il bug che ha reso necessario
  `src/backend/provider-process-group.ts`. Uccidere solo il padre non basta — e non basta nemmeno
  chiudere il gruppo del padre, se il comando ha girato in un gruppo suo (ed è per questo che i comandi
  shell non stanno nel gruppo del CLI).
- Un turno Antigravity che finisce mentre un suo tool call gira ancora (un demone) **tiene** il processo
  della sessione (`AcpThread.workHold`, #9551) e nessun rilascio per inattività lo chiude finché la
  sessione non cambia per 30 minuti (massimo 4 ore); un comando non-demone tiene la sessione mentre
  gira, anche senza output, fino all'esito, a uno Stop o a 4 ore (#23225). "Il turno è finito" e "il
  processo può morire" non sono lo stesso evento.
- Dopo il probe di un comando o l'uscita del processo Pi si aspettano fino a 250 ms per l'ultimo output
  e **poi** chiudono i reader anche se un figlio tiene aperti i pipe — senza segnalare il figlio. Il
  nostro `dispose` deve chiudere i reader senza trasformare la chiusura in un kill.
- Un processo che finisce senza span `exit` e senza crash dump è stato fermato da fuori OpenBot
  (#2675): senza una riga di misura per turno, un processo morto e un turno mai iniziato sono
  indistinguibili.
- `interrupted` è un esito distinto da `failed` (`status === "completed" || status === "interrupted" ?
  status : "failed"`, `src/backend/agent/turn-lifecycle.ts:5014`): un restart del server non è un errore
  del modello, e il report non deve contarlo come tale.

## Acceptance / Done when

- Ogni processo Pi nasce come leader di un gruppo proprio (`detached: true` su POSIX o `setsid`):
  test che legge `/proc/<pid>/pgid` == `<pid>` e salta su Windows.
- `dispose()` manda `SIGTERM` al gruppo, attende 2 s, manda `SIGKILL`; un figlio lento non blocca la
  chiusura del turno. Test: un turno che avvia `sleep 300` non lascia il processo dopo `dispose`.
- Un comando `bash` innescato in un turno **non** viene ucciso a fine turno se è dichiarato server
  (l'agente lo dice: `start_server`), mentre un comando normale sì. Se non distinguiamo i due casi,
  documentiamo la scelta "chiudiamo tutto" e la mettiamo nell'help del tool: la cosa inaccettabile è
  che sia casuale.
- Alla ricezione di `SIGTERM`/`SIGINT` il server: smette di accettare richieste, aborta i turni attivi
  con `PROCESS_RESTART`, chiude i gruppi host e i comandi del sandbox, e chiude il DB entro 5 s.
- Una riga `[turn]` per turno finito, JSON, con: `turnId`, `appId`, `agentId`, `provider`, `status`,
  `errorCode`, `elapsedMs`, `turnMs`, `toolMs`, `commands`, `requests`, `tokens.{cached,uncached,created}`.
  Nessun contenuto di messaggio, nessun percorso di file.
- `server/scripts/turn-report.ts`: legge il log (o più file) e stampa una tabella per agente e per
  esito, con durata mediana e token medi; `bun run turns:report <file>`.
- Un test che verifica che `interrupted` non sia contato come `failed` nel report.
- Alla ripresa dopo `PROCESS_RESTART`, il turno nuovo comincia con una nota: "il server è stato
  riavviato, il workspace e i file sono intatti; i processi che avevi avviato non lo sono".

## Risks

- **Uccidere troppo**: chiudere il gruppo a fine turno può uccidere un processo che l'utente voleva
  (un `npm run dev` avviato dall'agente per farlo vedere). Va deciso prima di scrivere il codice: la
  proposta è "chiudi, e dillo nel turno", perché il contrario (processi che sopravvivono a caso) è
  peggio da diagnosticare.
- **Sandbox e PID**: i PID del container non sono quelli dell'host. Se il supervisor espone già i suoi
  handle, il ticket è facile; se non li espone, serve prima una piccola aggiunta al protocollo del
  supervisor (e allora il ticket va diviso).
- **Windows**: il mate è Linux ma la macchina di sviluppo no. Il test POSIX va saltato esplicitamente,
  non reso verde per caso; `taskkill /T` non è equivalente e va scritto come tale.
- **La riga di misura diventa un log che cresce**: un turno = una riga, con rotazione del file e
  nessun contenuto. Se ci finiscono i token *e* il testo, diventa un archivio di conversazioni in un
  posto che nessuno controlla.
- **Costo del misuratore**: leggere i token da Pi richiede di esporli negli eventi. Se Pi non li
  manda per ogni provider/modello, la metrica resta parziale: va scritto nel ticket che è **parziale**,
  non inventato.

## Resolution

Fatto in due metà, `5d77d5b` (misura) e `c231b50` (processi).

**Misura**: una riga `[turn]` JSON per turno finito (durata, `turnMs`, `toolMs`, comandi, richieste,
token per tipo) e `bun run turns:report <file…>` con tabella per agente e per esito, mediane.
**`interrupted` non è `failed`** — un timeout non è un bug del modello. Nessuna tabella: i dati si
ricavano in memoria da un secondo lettore degli eventi Pi, e il vocabolario chiuso `ProviderEvent`
**non** è stato allargato (una metrica non deve diventare un evento SSE che il client ignora).

*Buco trovato provando, non leggendo*: la prima riga non usciva per i turni della **porta locale**, e
quelli sono esattamente i turni che nessuno guarda. Ora il turno headless chiude il conto nel suo
`finally`.

**Processi**: la premessa del ticket («ogni processo Pi nasce leader del suo gruppo») **non si applica** —
in questo repo il SDK gira *dentro* il server e i comandi vanno via HTTP all'officina. Quindi il gruppo
si chiude dove i processi esistono: `shared/src/process.ts` (spawn in gruppo, `pgrp` da
`/proc/<pid>/stat`, TERM → grazia → KILL, `taskkill /T` su Windows), il registro per turno, il sandbox
e il supervisor. `sleep 300` non sopravvive; due figli ostinati costano **una** grazia.

**Shutdown**: stop richieste → turni a `failed`/`PROCESS_RESTART` → `disposeAll()` → DB chiuso subito →
grazia 2,5 s → `SIGKILL`. **2319 ms misurati**, con scadenza dura a 5 s che esce 1 invece di restare
appesa.

**Decisione**: chiudiamo tutto, anche un comando dichiarato «server». Il rischio vero non è uccidere
troppo, è che sopravvivere sia **casuale**. Scritto nella `description` del tool `bash`.

**Non fatto (debito dichiarato, ora nel ticket 159)**: chiudere i processi *dentro* il container con
`SANDBOX_MODE=agent`, e la nota di ripresa dopo `PROCESS_RESTART`. **6 test POSIX** sono
`skipIf(win32)`: qui si dichiarano saltati, sul `mate` devono essere verdi.
