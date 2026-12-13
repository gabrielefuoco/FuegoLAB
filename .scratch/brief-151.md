# Ticket 151 — la porta locale: uno script mette in coda un turno e ne legge l'esito

## Obiettivo (una frase)

Oggi l'unico modo per far lavorare un agente è una sessione Better Auth (la PWA) o la CLI, e la CLI
parla ai **domain service**, non agli agenti: non esiste un `curl` con cui un cron, un hook di git o
uno script bash sul server possa dire «ehi `gym-coach`, guarda questo e dimmi cosa ne pensi».

**Leggi il ticket intero**: `.scratch/wayfinder/tickets/151-automazione-locale-dagli-script.md` — in
particolare `## Material` (le regole 3–9 che restano nostre), `## Acceptance` (le condizioni di fatto)
e `## Riferimenti OpenBot`. Quelle decisioni sono già prese: non riaprirle, implementale.

## Le decisioni che il ticket ha già preso (e che valgono)

- **Nessuna identità nuova**: `Authorization: Bearer <token>` con `api_tokens` (quelli della CLI).
  L'app e l'agente stanno nel path.
- **`AUTOMATION=off|on`, default `off`**, più una **allowlist di agenti**. Con `off` le route
  rispondono `404` e nessun documento le pubblicizza.
- **Difese prima del token**: richiesta con header `Origin`, o con `Host` diverso da
  `127.0.0.1:<porta>`, riceve `403` **senza leggere il token** (difesa dal DNS rebinding).
- **Il token non finisce mai negli argomenti di un comando** (`/proc/<pid>/cmdline` è leggibile da
  altri utenti): solo header, e nei documenti solo `-H @headers`.
- **Limiti espliciti**: corpo > 32 KiB → `413`; oltre N richieste/ora per token → `429` con
  `Retry-After`; **le letture non consumano quota**.
- **`clientMessageId`** stabile nei retry → stesso `deliveryId`, anche dopo un restart; scadenza 24h.
- **`GET /api/v1/deliveries/:id`** non consuma nulla e restituisce `{ status, turnId, error, answer }`
  con `answer` = ultimo messaggio dell'assistente a turno finito; `404` per il delivery di un altro
  utente.

### C'è una tensione nel ticket: risolvila e **dillo nel report**

`## Acceptance` chiede una «tabella di idempotenza con scadenza 24h», ma lo stesso ticket dice
«le route non introducono un secondo store: tutto passa da `chat_turns` e `pending_actions`». Prima
di scrivere una tabella nuova, cerca la strada che non la richiede: `chat_messages.client_message_id`
esiste dal ticket 122, e `chat_turns` ha già stato, esito e messaggio finale. Se si può fare con
un'indice unico su `(chat_id, client_message_id)` e una finestra di 24h, **non aggiungere una
tabella**: spiega nel report come hai risolto. Se invece serve davvero una tabella, motivalo.

## Cosa implementare

1. **Route** (`server/src/core/automation/` o dove sta meglio nel Core, con `defineRoute` se il
   pattern esiste):
   - `POST /api/v1/agents/:appId/:agentId/messages` → `202 { messageId, deliveryId }`; chat occupata →
     `409 { code: "CHAT_BUSY", retryAfterMs }` (la coda è il ticket `152`, **non** farla qui);
   - `GET /api/v1/deliveries/:deliveryId` → `{ status, turnId, error, answer }`;
   - `GET /api/v1/pending` → le `pending_actions` non scadute dell'utente (domande HITL e
     approvazioni), e `POST /api/v1/pending/:id/answer`; un'azione scaduta risponde `409`, non `500`.
2. **Guardia** nel punto d'ingresso: `AUTOMATION=off` → `404`; `Origin`/`Host` non ammessi → `403`
   **prima** del token; allowlist di agenti; 413; 429 con `Retry-After`.
3. **CLI** (`cli/src/`): `fuego agent run "<app>/<agente>" "<testo>" [--wait] [--json] [--id <chiave>]
   [--timeout <s>]` con gli **exit code documentati**: `0` fatto, `1` turno fallito/rifiutato, `2` uso
   sbagliato, `3` l'agente aspetta una persona, `4` timeout dell'attesa (**il lavoro continua**), `5`
   host non in esecuzione. `--json` produce **un solo** oggetto, anche in errore. `--id` è la retry
   key. `--timeout` scade l'**attesa**, non il lavoro.
4. **Documentazione**: in `docs/` una pagina breve con i `curl` che funzionano (`-H @headers`) e la
   tabella degli exit code. Aggiorna `DESIGN.md` solo se una regola nuova nasce qui.
5. **Test** (obbligatori, e sono il cuore del ticket): `403` con `Host: evil.example` **senza** token;
   `404` con `AUTOMATION=off`; idempotenza di `clientMessageId` (stesso `deliveryId`) e sua scadenza;
   `404` per il delivery di un altro utente; `413`; `429` con `Retry-After`; le letture **non**
   consumano quota; `pending` scaduta → `409`.

## Vincoli

- **Non toccare** `web/**` (il prodotto web non cambia) né `plugins/*/server/**`.
- **Non** implementare la coda (`152`), lo scheduler (`153`) o `await_event` (`154`).
- Nessuna dipendenza nuova.
- Il gate `bun run gate:fourth-app` deve restare verde: queste route sono **del Core**, non di un
  plugin, quindi non devono entrare nel confine dei plugin.
- Il comportamento di default non cambia: con `AUTOMATION` non impostata, il prodotto è identico a
  prima.

## Ambiente

Il worktree ha `data/` vuoto. Per provare serve un server con il DB del repo principale, su una porta
libera, con `AUTOMATION=on` e un token API:

```bash
DATA_DIR=<repo-principale>/data DB_PATH=<repo-principale>/data/app.db PORT=3010 \
  AUTOMATION=on bun --env-file=<repo-principale>/.env server/src/index.ts &
```

Il token si crea con la CLI o dall'endpoint dei token (`api_tokens`). Login web di prova:
`drill@fuegolab.local` / `drill-password-1234`.

## Comandi di verifica (devono passare tutti)

```bash
bun run typecheck
bun test
bun run gate:fourth-app
bun run build:web          # il web non deve cambiare: la build deve restare verde
```

E una prova **vera**, non solo test: `curl` contro il server locale che accoda un messaggio, legge il
delivery finché non è `completed`, e stampa `answer`. Incolla comando e output nel report.

## Cosa restituire nel report

1. File toccati, con una riga di motivo.
2. **Come hai risolto la tensione sull'idempotenza** (tabella nuova o indice su `client_message_id`) e
   perché.
3. Le route finali, con un esempio di `curl` per ognuna.
4. La tabella degli exit code della CLI e come si comporta `--timeout` rispetto al lavoro.
5. L'output della prova con `curl` (accoda → leggi → `answer`).
6. Esito dei quattro comandi.
7. Cosa NON hai fatto e perché. Se un vincolo è impraticabile, `slaves ask`, non aggirarlo.
