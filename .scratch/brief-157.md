# Ticket 157 — la versione minima di «contratti versionati»

## Il problema, in una riga

Oggi `shared/src/sse.ts` è un vocabolario unico e i DTO sono del server **e** del client insieme.
Funziona perché aggiorniamo tutto insieme. Smette di funzionare al primo client che non si può
aggiornare nello stesso momento: **la PWA installata sul telefono**.

Leggi `.scratch/wayfinder/tickets/157-contratti-versionati.md` — `## Acceptance` è il contratto.
**La versione minima, non un protocollo**: il ticket stesso chiede «quale versione minima possiamo
adottare ora, quando i client sono due e mezzo, senza inventare un protocollo per un futuro che non
c'è».

## Cosa implementare

1. **`shared/src/version.ts`**: `PROTOCOL_VERSION: number`, `MIN_SUPPORTED_CLIENT: number`, e un
   commento con la tabella *«versione → cosa aggiunge»* (la prima riga è questa).
2. **`X-Client-Version`** su ogni richiesta SSE e della CLI (`web/src/core/chat/useChatStream.ts`,
   `cli/src/`). Il server **logga** (non rifiuta) un client sotto `MIN_SUPPORTED_CLIENT`, con il
   conteggio per versione in `/api/metrics` o nel log di avvio.
3. **`shared/src/sse.ts`**: documenta riga per riga **la versione che ha introdotto ogni evento**
   (retroattivo: gli eventi esistenti sono `v1`).
4. **I due test che sono la difesa vera** in `shared/src/__tests__/`:
   - un parser SSE che riceve un **tipo sconosciuto** non lancia e **non perde gli eventi
     successivi**;
   - un DTO con un **campo extra** viene decodificato dal client vecchio senza errori.
5. **Il test che rende la regola esecutiva, non un proposito**: uno snapshot della lista degli eventi
   SSE e dei campi dei DTO principali. Togliere o rinominare un campo/evento **deve** far fallire un
   test con un messaggio che spiega: *«rompe un client: aggiungi un campo nuovo o una rotta nuova, e
   aggiorna PROTOCOL_VERSION»*. Senza questo, la regola è un commento.
6. **La PWA che si aggiorna**: oggi non c'è nessun prompt di aggiornamento (`registerSW` non esiste
   nel repo: verificato). Un client installato può restare indietro per giorni senza saperlo. Aggiungi
   l'avviso «nuova versione disponibile — ricarica» con il service worker già configurato in
   `web/vite.config.ts` (`workbox`). Deve essere discreto e non interrompere un turno in corso: se
   c'è uno stream attivo, l'avviso aspetta.
7. **Regola scritta** in `docs/spec/` o in `README.md` § Contratti: *una feature che cambia il
   protocollo aggiorna `PROTOCOL_VERSION` e la tabella; una che non lo cambia non tocca niente.*

## Vincoli

- **Non toccare** `server/**` se non per il logging della versione e le metriche, `chat/turns.ts`,
  `chat/headlessTurn.ts`, `providers/**`, `db/schema.ts`, migrazioni. Due slave stanno lavorando lì
  (154 e 156b).
- **Nessuna migrazione.**
- Nessuna dipendenza nuova (il service worker c'è già).
- Gate verde, `typecheck`, `test`, `build:web`.
- Verifica che il nuovo test di snapshot **fallisca davvero** togliendo un campo: prova la rottura e
  ripristina, come si fa con i test di guardia.

## Cosa restituire nel report

1. File toccati, con una riga di motivo.
2. `PROTOCOL_VERSION` e la tabella versione → cosa aggiunge.
3. I due test di compatibilità e lo **snapshot** che rende esecutiva la regola; e la prova che rompendo
   un DTO il test fallisce (incolla l'errore).
4. Come si comporta la PWA: cosa vede l'utente, e cosa succede se sta streammando.
5. Esito di `typecheck`/`test`/`gate`/`build:web`.
6. Cosa NON hai fatto e perché.
