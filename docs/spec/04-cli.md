# 04 · CLI per agenti AI

Riferimento: `transcript.txt:7046-7865`. La decisione di autenticazione è nella Resolution del ticket
*Autenticazione della CLI quando il container è remoto*.

## Principio

Tutta la business logic vive in `server/src/apps/<app>/…Service.ts`, in TypeScript puro: senza Hono,
senza Pi, senza HTTP. Sopra quel layer ci sono tre interfacce sottili che non duplicano una riga:

1. **REST** — per la PWA
2. **custom tool di Pi** — per la chat dentro l'app
3. **CLI** — workspace `cli/`, per agenti AI esterni

## La CLI parla con l'API, non col database

**Deciso**: HTTP con **token per utente**. La CLI non apre il file SQLite, non fa `ssh`, non entra nel
container. Conseguenze:

- l'isolamento multi-utente resta **una sola regola applicata in un solo posto**;
- funziona da qualsiasi macchina della tailnet, incluso un agente AI su un altro host;
- revocare un token non tocca la password dell'utente;
- il token si crea dalla UI/sessione (`POST /api/tokens`) e si usa come
  `Authorization: Bearer fuego_…`. I token `pos_` emessi prima della rinomina restano validi finché non
  scadono o vengono revocati: il parser accetta entrambi i prefissi.

## Comandi previsti

```bash
fuego auth login                    # salva il token in ~/.config/fuegolab/credentials.json (600)
fuego gym exercises --muscle chest --json
fuego gym history --exercise <id> --limit 10 --json
fuego gym suggest --exercise <id> --variant <id> --json
fuego gym log-set --workout <id> --exercise <id> --weight 100 --reps 8 --rpe 8.5
fuego gym metrics --group chest --window 28d --json
fuego diet status --date today --json
fuego diet checkin --weight 88.6 --bf 17.5
fuego diet search "ricotta" --json
fuego diet recipe calc --file recipe.json --json
fuego books list --status read --min-rating 8 --json
fuego books list --instance "Vacanze" --json     # nome o id dell'istanza
fuego instances [--app <appId>] [--json]           # le proprie istanze (titolare o membro)
```

Regole:

- ogni comando che restituisce dati ha `--json` (output machine-readable, senza colori né tabelle);
- exit code non-zero su errore, messaggio su `stderr`;
- nessun comando richiede il server acceso se non deve parlare con l'API — e **tutti** lo richiedono,
  perché l'accesso è HTTP;
- scope: un token `read` basta per `list`, `metrics`, `status`, `search`; `log-set`, `checkin`, `recipe
  calc --save` richiedono `write`.

## Endpoint dei token (Core)

| Metodo | Path | Note |
| ------ | ---- | ---- |
| POST | `/api/tokens` | `{ name, scopes, expiresInDays? }` → il token in chiaro **una sola volta** |
| GET | `/api/tokens` | elenco senza token né hash, con `lastUsedAt` |
| DELETE | `/api/tokens/:id` | revoca |

Il DB conserva **solo** l'hash SHA-256; il confronto è in tempo costante; il token non finisce mai nei log.

## Istanze: la convenzione unica e `--instance` (ticket 210)

Il token API resta **dell'utente** e vale per tutte le sue istanze (da titolare o da membro);
l'istanza si sceglie per richiesta. La convenzione è una sola, per le rotte dei plugin, la porta
macchina (`/api/v1/agents/...`), le routine e la CLI:

- **istanza esplicita**: `?instance=<id>` (o `?instanceId=<id>`) nell'URL; le POST accettano anche
  `instanceId` (o `instance`) nel corpo JSON. Deve essere un'istanza dell'app di cui il chiamante è
  titolare o membro: un non-membro (o un'istanza di un'altra app) riceve `404`, senza confermare che
  l'id esiste;
- **senza parametro**: l'istanza di **default** dell'app per il chiamante, auto-creata se l'app la
  dichiara (Libri → «La mia libreria», Fitness → «Palestra»). Se l'app non dichiara una default e il
  chiamante ne vede una sola, si usa quella; se ne vede più d'una e nessuna è la default →
  `400 VALIDATION` con un messaggio che chiede `?instance=<id>`; se non ne vede nessuna → `404`.

Nella CLI `--instance <nome|id>` è un'opzione globale dei comandi che toccano i dati (`books`, `gym`,
`diet`, `agent run`). La CLI risolve il **nome** in id listando `GET /api/v1/instances?app=<appId>`
(fra le istanze del chiamante, titolare o membro) e poi passa `?instance=<id>` alla rotta; l'id è
accettato direttamente. Nome sconosciuto, nome ambiguo (due istanze con lo stesso nome: usare l'id) o
istanza di cui non si è membri danno un errore chiaro con exit code `1`; `--instance` vuoto è un errore
d'uso (`2`). Senza `--instance` la CLI non manda nulla e il server sceglie la default dell'app.

```bash
fuego instances                          # id, app, nome, ruolo (owner|member)
fuego instances --app books --json       # macchina-readable
fuego books list --instance "Vacanze"    # per nome
fuego books list --instance inst-...     # per id
```

La porta `AUTOMATION` e le rotte delle routine seguono la stessa regola: il messaggio della porta
accetta `?instance=` o `instanceId` nel corpo, e una routine appartiene all'istanza (la scelta
avviene alla creazione; poi l'id della routine basta, con l'accesso verificato sulla membership).

## Cosa non è la CLI

Non è una scorciatoia per aggirare l'autorizzazione, e non è un secondo modo di accedere al DB. Se un
giorno serve un accesso diretto (es. un job di manutenzione sul mate), è un'altra cosa: uno script con
`docker exec`, dichiarato come operazione amministrativa, non come interfaccia per agenti.

## La porta locale: `fuego agent run` (ticket 151)

La CLI parla ai **domain service** (`fuego books add` scrive una riga). Per far *lavorare un agente* da
uno script c'è una porta dedicata, `/api/v1/*`, con la stessa identità (`Authorization: Bearer`,
`api_tokens`) e un comando:

```bash
fuego agent run "<app>/<agente>" "<testo>" [--wait] [--json] [--id <chiave>] [--timeout <s>]
                 [--instance <nome|id>]
```

`--instance` sceglie l'istanza (nome o id fra le proprie); senza, la default dell'app per il
chiamante. La CLI la risolve a monte e la passa alla porta come `?instance=<id>`.

Exit code `0…5` (`0` fatto, `1` turno fallito/rifiutato, `2` uso sbagliato, `3` l'agente aspetta una
persona, `4` timeout dell'attesa — il lavoro continua, `5` host non in esecuzione). Richiede
`AUTOMATION=on` sul server: senza, le rotte rispondono `404` come se non esistessero. Contratto completo
delle rotte, difese e limiti: [docs/automation.md](../automation.md).
