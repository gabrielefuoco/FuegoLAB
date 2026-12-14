---
id: 159
title: "Il debito rimasto: sei cose dichiarate e mai chiuse"
label: wayfinder:task
status: open
assignee: null
blocked_by: []
milestone: M4
created: 2026-12-13
closed: null
---

## Question

Chiusa la mappa 3 (151–158), restano **cinque** cose che i ticket hanno **dichiarato** invece di fare, più
tre che stanno in *Not yet specified*. Sono qui, in un ticket solo, perché nessuna vale una giornata:
valgono un'ora ciascuna **quando la loro condizione si presenta**. Ognuna ha scritto sotto *quando*
morde: chi apre questo ticket parte da quella che è già scattata.

Nessuna è un bug: sono scelte con un motivo, fatte in un momento in cui il contesto diceva «non
adesso».

## Chiuso dopo l'apertura

- **HITL in un run di routine** (era la voce 1): chiuso in `743d448` con la politica `hitlPolicy`
  (`keep` per la porta locale, `require-answer` per i run di routine), dedotta **dal dato**
  (`routine_runs.queue_item_id`) invece che passata da quattro punti di chiamata.

## Aperto dal deploy del 2026-12-13

- **I 6 test POSIX non passano nell'immagine runtime.** Sul `mate` (Linux, finalmente) i due test sul
  gruppo di processi **vanno in timeout a 20 s** dentro `fuegolab-fuegolab:latest`, mentre i test
  iniettati (parser, sequenza dei segnali, degradazione Windows) passano. Il primo expect passa e
  rileva il `pgid` correttamente (`readProcessGroupId` funziona nel container): il blocco è in
  **`endProcessGroup` / `waitForExit`**. Cioè: la *rilevazione* del gruppo è verificata in produzione,
  la **chiusura** no.
  Da indagare: l'immagine è slim (`ps` assente — verificato), e la chiusura potrebbe dipendere da un
  comando che lì non c'è. Se è così, il difetto è **del prodotto**, non del test: in un container
  l'agente lascerebbe processi dietro esattamente dove servono i gruppi.

## Chiuso il 14/12/2026 (ondata 5 + «tutto il resto»)

- **I test POSIX nel container — causa trovata.** `waitForExit` guardava solo `exitCode`: un
  figlio ucciso **da segnale** (SIGTERM/SIGKILL, cioè sempre dopo `endProcessGroup`) ha
  `exitCode === null` e `signalCode` valorizzato, e l'evento `exit` era già passato → la promessa
  non si risolveva mai. Su Windows non si vedeva (taskkill lascia un codice); nel container sì.
  Fix in `shared/src/process.ts` + due test che non dipendono dal sistema. Non era del test: era
  del prodotto — un chiamante che chiude e poi aspetta restava appeso.
- **Voce 2 — nota di ripresa.** `needsResumeNote` in `chat/turns.ts` guarda l'ultimo turno chiuso:
  se è `PROCESS_RESTART`, il turno headless comincia con `RESUME_AFTER_RESTART_NOTE` (workspace e
  file intatti, processi no). 5 test in `chat/__tests__/resumeNote.test.ts`.
- **Voce 3 — File del dietista.** `toolbox: { workspace: true, sandbox: false, skills: "readonly" }`
  nel plugin + `workspace: true` nel manifest. Test in `fitness/server/__tests__/dietitianWorkspace.test.ts`.

## Le cinque cose

### 1. Processi *dentro* il container con `SANDBOX_MODE=agent` — *dal 156*

Scatta quando: **passi a un container per agente** (oggi il default è \`single\`, dove l'executor chiude
il gruppo del comando e quindi il caso è coperto).

Cosa manca: il supervisor chiude il proprio \`docker exec\` (gruppo suo), non il comando **nel**
container. Serve un verbo in più nel protocollo del supervisor — l'agente esegue \`setsid\` e lascia il
pid — cioè la divisione che le note del 156 prevedevano.

### 2. Nota di ripresa dopo `PROCESS_RESTART` — *da 156 / Not yet specified*

Scatta quando: **un riavvio capita a metà lavoro** e l'agente riprende.

Cosa manca: il turno nuovo dovrebbe cominciare dicendo *«il server è stato riavviato: il workspace e i
file sono intatti, i processi che avevi avviato no»*. Oggi non lo dice, e l'agente può annunciare una
perdita che non c'è. Sta in \`chat/headlessTurn.ts\`, una riga nel testo del turno.

### 3. La pagina File del dietista è vuota — *dal 158*

Scatta quando: **il dietista deve scrivere su disco.**

Causa: in \`plugins/fitness\` il dietista non dichiara \`toolbox\`, quindi non ha un workspace; la pagina
File segue l'agente attivo e gli dice «questo agente non ha un workspace» invece di mostrare i file del
coach (che sarebbe una bugia). Rimedio: una riga nel **plugin** (\`toolbox: { workspace: true, … }\` +
\`workspace: true\` nel manifest), non nella cornice.

### 4. L'elenco chat non è su React Query — *dal 152*

Scatta quando: **servono rename/archive/delete ottimistiche**, o quando \`pendingCount\` e il titolo
iniziano a divergere fra SSE e stato locale.

Stato: \`pendingCount\` si decrementa a mano e il titolo arriva dall'SSE. \`chatKeys.chats\` **esiste
già** e l'invalidazione è pronta: mancano le mutazioni.

### 5. Un refetch rifà tutte le pagine caricate — *dal 152*

Scatta quando: **lo storico lungo è aperto** e un refetch (focus, invalidazione, polling) costa N
richieste invece di 1 (N = quante volte hai premuto «Carica precedenti»).

Rimedio indicato: separare «pagina più recente» (\`useQuery\`, pollata) dalle «pagine vecchie»
(\`useInfiniteQuery\`, mai pollata). Non fatto perché raddoppia le query dello stesso endpoint per un
risparmio che si misura solo con lo storico aperto.

## Le tre in *Not yet specified* (non sono debiti: sono decisioni non prese)

- **Thread per agente (side thread) e branch**: un agente con una chat principale e N corsie di lavoro,
  più «prova da qui». Condizione di rientro: quando un agente deve continuare a rispondere mentre
  lavora su un job lungo, o quando serve provare due strade sulla stessa conversazione.
- **\`history_search\` / \`history_read\`**: l'agente cerca da solo nelle proprie conversazioni passate.
  Condizione: quando esiste più di una chat per agente *in modo strutturale* (oggi ce n'è più d'una solo
  se l'utente la crea).
- **Standard Agent Skills (agentskills.io)**: adottare la spec (frontmatter, discovery multi-cartella)
  o restare sulla nostra forma. Condizione: quando una skill deve essere condivisa con una CLI esterna.

## Acceptance / Done when

- Ogni voce qui sopra è chiusa (con il suo commit) **oppure** spostata in un ticket suo, con la ragione
  scritta. Nessuna voce resta qui senza una delle due.
- La voce 1 (nota di ripresa) e la 3 (File del dietista) hanno un test; la 4 ha le mutazioni con
  invalidazione; la 5 ha la misura prima/dopo (richieste per refetch con 5 pagine caricate).
- La 2 si chiude solo con un ambiente \`SANDBOX_MODE=agent\` funzionante: se non c'è, resta qui e si dice.

## Risks

- **Diventa un cassetto.** Sei voci eterogenee in un ticket sono comode da scrivere e facili da
  dimenticare. Mitigazione: ogni voce ha *quando morde*, e chi apre il ticket parte da quella scattata;
  se due scattano insieme, si spezza.
- **Un debito chiuso che resta scritto è peggio di un debito aperto.** La voce «HITL nel run» era la
  prima di questo ticket ed è stata cancellata quando è stata chiusa (`743d448`): se ne chiudi una,
  toglila da qui nello stesso commit.
