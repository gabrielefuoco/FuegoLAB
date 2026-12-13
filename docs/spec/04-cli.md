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
```

Exit code `0…5` (`0` fatto, `1` turno fallito/rifiutato, `2` uso sbagliato, `3` l'agente aspetta una
persona, `4` timeout dell'attesa — il lavoro continua, `5` host non in esecuzione). Richiede
`AUTOMATION=on` sul server: senza, le rotte rispondono `404` come se non esistessero. Contratto completo
delle rotte, difese e limiti: [docs/automation.md](../automation.md).
