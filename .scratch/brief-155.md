# Ticket 155 — ProviderDescriptor: il Core smette di sapere come funziona Pi

## Obiettivo (una frase)

`server/src/core/pi/sessionHost.ts` è 1189 righe e fa sei mestieri; `chat/routes.ts` ragiona «Pi fa X»
invece di «un provider deve fare X». Serve un **confine minimo** fra Core e provider, con
**comportamento costante**: nessuna feature nuova, nessun cambio di protocollo, e i test esistenti
verdi **senza modificare le asserzioni**.

**Leggi il ticket intero**: `.scratch/wayfinder/tickets/155-provider-descriptor.md` — `## Material` per
il confine proposto, `## Acceptance` per le condizioni di fatto, `## Risks` per le trappole (in
particolare: se per far passare gli stessi test serve un `if (provider.id === …)` nel Core, il confine
è nel posto sbagliato).

## Cosa implementare

1. **`shared/src/provider.ts`**: il contratto (`ProviderDescriptor`, `ProviderEvent`, capabilities).
   **Non importa nulla** di Pi, DB o React — con un test che lo verifica leggendo i sorgenti, come fa
   già `shared/src/__tests__/` per gli altri contratti.
2. **`server/src/core/providers/registry.ts`**: risolve l'adapter da `LLM_PROVIDER` (oggi solo `"pi"`).
   Un valore sconosciuto **fallisce all'avvio** con un messaggio esplicito, non a metà turno.
3. **Divisione di `sessionHost.ts`** in `providers/pi/adapter.ts` (apertura sessione, eventi) e
   `providers/pi/translate.ts` (evento Pi → `ProviderEvent`). Nessun file del Core importa
   `@earendil-works/pi-coding-agent`, **tranne** l'adapter e `toolPolicy`.
4. **`chat/routes.ts`**: via gli `if` su Pi. Parla di `ProviderEvent` e di `session.steer/abort/dispose`.
5. **Il test che è il criterio di verità**: due adapter montati (Pi reale con `fakeSession` + un
   adapter finto che emette gli stessi `ProviderEvent`) e **gli stessi test di turno** che passano su
   entrambi. Se non si riesce a scriverlo, il seam è sbagliato: **fermati e chiedi** invece di
   allargare il Core.
6. **`docs/spec/09-provider.md`**, ~60 righe: qual è il contratto, cosa bisogna scrivere per aggiungere
   un provider, e quali sono le **ipotesi** (la policy dei tool è del Core, il *come* applicarla è
   dell'adapter).

## Vincoli

- **Rifattorizzazione a comportamento costante.** Nessuna stringa di errore esposta cambia, nessun
  evento SSE cambia forma, la compaction resta «native» (il test del `147` non si tocca).
- **Non toccare**: `server/src/core/automation/**`, `cli/**` (li sta scrivendo un altro slave in
  parallelo), `plugins/**`, `web/**`, `server/drizzle/**`.
- **Non toccare** `server/src/core/chat/turns.ts` (è del ticket `156`, che viene dopo di te).
- Se devi toccare `server/src/core/core.ts` per il wiring del registry, fallo **in un punto solo e
  minimo**: anche l'altro slave passa da lì.
- Nessuna dipendenza nuova. Nessun secondo runtime aggiunto: il seam si rende esplicito, non si usa.

## Ambiente

Il worktree ha `data/` vuoto. Per i test non serve; per una prova a mano:

```bash
DATA_DIR=<repo-principale>/data DB_PATH=<repo-principale>/data/app.db PORT=3011 \
  bun --env-file=<repo-principale>/.env server/src/index.ts &
```

Login: `drill@fuegolab.local` / `drill-password-1234`.

## Comandi di verifica (devono passare tutti, senza toccare le asserzioni esistenti)

```bash
bun run typecheck
bun test
bun run gate:fourth-app
```

E una prova **reale** che un turno funziona ancora da capo a fondo (via `curl` o dal browser): un
messaggio, la risposta in SSE, e un turno con un tool. Nel report: comando e output.

## Cosa restituire nel report

1. File toccati, con una riga di motivo, e **il prima/dopo delle righe** di `sessionHost.ts`.
2. Il contratto `ProviderDescriptor` per intero (è la cosa che si legge fra sei mesi).
3. Il test a due adapter: come l'hai scritto e cosa dimostra.
4. Il grep che prova che nessun file del Core importa Pi (a parte adapter e `toolPolicy`).
5. Esito dei tre comandi + la prova del turno reale.
6. Cosa NON hai fatto e perché. Se il seam richiede un `if` nel Core, **fermati e chiedi**.
