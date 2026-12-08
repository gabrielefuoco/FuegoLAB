# 04 · CLI per agenti AI

Riferimento: `transcript.txt:7046-7865`.

## Principio

Tutta la business logic vive in `server/src/apps/<app>/…Service.ts` in TypeScript puro, senza Hono,
senza HTTP, senza Pi. Sopra quel layer ci sono tre interfacce sottili che non duplicano una riga:

1. **REST** — per la PWA
2. **custom tool di Pi** — per la chat dentro l'app
3. **CLI** — workspace `cli/`, per agenti AI esterni (pi CLI, script, un futuro MCP server)

## Comandi previsti

```bash
pos gym exercises --muscle chest --json
pos gym history --exercise <id> --limit 10 --json
pos gym suggest --exercise <id> --variant <id> --workout <activeId> --json
pos gym log-set --workout <id> --exercise <id> --weight 100 --reps 8 --rpe 8.5
pos gym metrics --group chest --window 28d --json
pos gym template list --json
pos diet status --date today --json
pos diet checkin --weight 88.6 --bf 17.5
pos diet search "ricotta" --json
pos diet recipe calc --file recipe.json --json
```

Regole:

- ogni comando che restituisce dati deve avere `--json` (output machine-readable, senza colori né tabelle)
- exit code non-zero su errore, con messaggio su `stderr`
- nessun comando deve richiedere il server HTTP acceso se opera sul DB locale

## Decisione aperta

Come si autentica la CLI quando il container è sul mate e la CLI gira altrove? Due strade:

- **A. SQLite diretta** — la CLI importa i service e apre `/srv/.../app.db`. Semplicissima, ma va
  eseguita sulla macchina del container (o su un volume montato).
- **B. HTTP + token utente** — la CLI parla con l'API. Richiede un token API per utente che oggi non
  esiste nello schema di Better Auth.

È un ticket di grilling, non una scelta da indovinare qui.
