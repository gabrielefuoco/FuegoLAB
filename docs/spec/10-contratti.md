# 10 · Contratti versionati (la versione minima)

Ticket: `.scratch/wayfinder/tickets/157-contratti-versionati.md`. Riferimento esterno (non
requisito): `docs/architecture/team-api.md` di OpenBot, la parte su compatibilità e finestra di
supporto.

## Il problema, in una riga

`shared/src/sse.ts` è un vocabolario unico e i DTO sono del server **e** del client insieme.
Funziona perché aggiorniamo tutto insieme. Smette di funzionare al primo client che non si può
aggiornare nello stesso momento: la **PWA installata sul telefono**, la **CLI `fuego`** già
distribuita.

I client sono due e mezzo. Il futuro client mobile non c'è, e non gli costruiamo un protocollo
adesso: qui c'è il minimo che serve a non rompere i due e mezzo che ci sono.

## La regola

> **Una feature che cambia il protocollo aggiorna `PROTOCOL_VERSION` e la tabella; una che non lo
> cambia non tocca niente.**

«Cambia il protocollo» vuol dire una cosa sola: **un client che non si aggiorna smette di
funzionare**. Non è «ho toccato `shared/`».

Esempi, per togliere l'ambiguità:

| Modifica | Cambia il protocollo? | Cosa fare |
| -------- | --------------------- | --------- |
| Un evento SSE nuovo (`queue_changed`) | No, è **additivo**: un client vecchio lo ignora | Aggiungi l'evento con `@since vN`, una riga in `SSE_EVENT_VERSIONS`, e aggiorna lo snapshot |
| Un campo **opzionale** nuovo dentro un `data` noto | No, additivo | Aggiungilo, aggiorna lo snapshot; il test «client vecchio con campo in più» deve restare verde |
| Un campo tolto o rinominato | **Sì**: il client vecchio legge `undefined` | Non si fa sul posto: rotta nuova `-vN`, o campo nuovo + `PROTOCOL_VERSION + 1` e la vecchia forma tenuta viva |
| Una rotta nuova che scrive stato | No | Path nuovo (`/api/v1/…`), nessuna modifica alle rotte esistenti |
| Il significato di un campo esistente (stesso nome, altro contenuto) | **Sì** | È la modifica peggiore: rompe in silenzio. Nuovo nome + versione |

## I tre pezzi, e dove stanno

1. **`shared/src/version.ts`** — `PROTOCOL_VERSION`, `MIN_SUPPORTED_CLIENT`, l'header
   `X-Client-Version` e la tabella *versione → cosa aggiunge*. È il file che si apre quando ci si
   chiede «a che punto siamo».
2. **`shared/src/sse.ts`** — ogni evento dichiara `@since vN` e `SSE_EVENT_VERSIONS` è un `Record`
   esaustivo: un evento nuovo senza versione **non compila**.
3. **`shared/src/contract.ts`** — i campi di ogni `data` come `Record` esaustivo. `protocolSnapshot()`
   è la fotografia che `shared/src/__tests__/protocolSnapshot.test.ts` confronta con il contratto
   scritto a mano.

I tre test che rendono la regola eseguibile (in `shared/src/__tests__/`):

- `sseCompatibility.test.ts` — un evento **sconosciuto** non lancia e non perde gli eventi
  successivi (né dentro lo stesso chunk né a cavallo di due chunk).
- `dtoForwardCompat.test.ts` — un DTO con **campi in più** viene decodificato dal client vecchio
  senza errori: i campi noti restano leggibili, il reducer produce le stesse parti.
- `protocolSnapshot.test.ts` — lo snapshot di eventi + campi. Se fallisce, il messaggio dice cosa
  fare: *aggiungi un campo nuovo o una rotta nuova, e aggiorna `PROTOCOL_VERSION`*.

Togliere un campo rompe **due** cose: il typecheck di `contract.ts` (il `Record` esaustivo non
compila più) e lo snapshot. È voluto: il primo ferma la mano, il secondo spiega perché.

## `X-Client-Version`: loggato, contato, mai rifiutato

Il web (`web/src/core/chat/useChatStream.ts`) e la CLI (`cli/src/http.ts`) mandano
`X-Client-Version: <PROTOCOL_VERSION>` su ogni richiesta. Il server, in
`server/src/core/http/clientVersion.ts`, la legge su tutto `/api/*` **prima** dell'autenticazione:

- **conta** ogni versione (`GET /api/metrics` → `clients.byVersion`, più `clients.belowMinimum`);
- **logga una riga per versione** sotto `MIN_SUPPORTED_CLIENT` (non una per richiesta: un client
  che insiste renderebbe il log illeggibile, e la prima riga è già l'informazione);
- **non rifiuta**. Un header assente vale `0` = «non dichiarata» e finisce nel conteggio, non in un
  `400`.

Il rifiuto (`426`) è una decisione **futura**, e si prende guardando `clients.byVersion`: se c'è
ancora qualcuno a una versione vecchia, rifiutarla vuol dire rompere la sua app. La regola di
OpenBot che copiamo è questa: la finestra di supporto è un numero misurato, non una promessa.

**Alzare `MIN_SUPPORTED_CLIENT`** è quindi un atto con due parti: il numero in `version.ts` e una
riga qui che dice *perché* (per esempio: «nessuna richiesta da v1 negli ultimi 60 giorni»). Senza la
seconda, la soglia è un riflesso.

## La PWA che si aggiorna (e non interrompe un turno)

`registerType` in `web/vite.config.ts` è **`prompt`**, non più `autoUpdate`. La differenza è
operativa:

- **`autoUpdate`** (com'era): il service worker nuovo prende il controllo e la pagina **si ricarica
  da sola**. Se stavi guardando un turno che scorre, la risposta sparisce a metà.
- **`prompt`** (com'è ora): il worker nuovo resta in `waiting`, `web/src/core/pwa/useAppUpdate.ts`
  se ne accorge e `UpdateBanner` mostra la striscia **«Nuova versione disponibile · Ricarica ·
  Dopo»**. La ricarica parte quando la premi tu.

E se stai streammando? **L'avviso aspetta.** `useChatStream` registra lo stream aperto in
`web/src/core/pwa/streamGate.ts` (un contatore globale, non un context: le chat sono più d'una) e la
striscia compare solo quando il contatore torna a zero. La regola è
`shouldShowUpdateBanner(needRefresh, activeStreams)` ed è testata senza React
(`web/src/core/pwa/__tests__/streamGate.test.ts`).

Una PWA aperta per giorni non chiede mai un aggiornamento da sola: quando la pagina torna visibile,
`registration.update()` domanda esplicitamente se c'è qualcosa di nuovo. **Il caso vero della PWA
non è l'installazione, è la cache**: la finestra in cui una versione resta indietro è la cache del
service worker, non il momento in cui l'utente ha premuto «installa».

## Cosa NON è questo documento

- **Non è un protocollo.** Niente negoziazione, niente lista di capability, niente `426`. Un numero,
  un header, una tabella.
- **Non è una promessa di compatibilità per sempre.** La finestra di supporto non è scritta qui:
  si scriverà quando ci sarà un numero da guardare (`clients.byVersion`) e una data.
- **Non copre le rotte di scrittura.** Il path versionato (`/api/v1/…`) resta la via per una feature
  nuova che scrive stato. Oggi `/api/*` non è versionato e le rotte si aggiungono: la prima che ha
  bisogno di *cambiare* una rotta esistente apre la `-v1` e questo file si aggiorna con la sua
  condizione di rimozione.
