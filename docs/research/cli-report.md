# CLI `pos` per agenti AI (Ticket `027`)

## Tabella comandi → rotte REST (`cli/src/`)
| Comando | Rotta REST / Comportamento | Note |
| --- | --- | --- |
| `pos auth login --token pos_… [--url …]` | Locale (`~/.config/pos/credentials.json`) | `chmod 0600` su POSIX; su Windows ACL utente (no errore se non applicabile) |
| `pos auth logout` | Locale (`unlink` credentials) | Idempotente (`--json` → `{ ok, removed, path }`) |
| `pos auth status` | **`not implemented`** (exit `1`) | `GET /api/tokens` è `requireSessionOnly` (`403` con Bearer); manca `whoami` |
| `pos gym exercises` | `GET /api/fitness/exercises` | Supporta `--muscle`, `--q`, `--include-archived` |
| `pos gym history` | **`not implemented`** (exit `1`) | Manca `GET /api/fitness/history` (`/workouts` non filtra per esercizio né ha serie) |
| `pos gym suggest` | `GET /api/fitness/suggest-load` | `--exercise` obbligatorio, `--variant`, `--workout` |
| `pos gym log-set` | `POST /api/fitness/workouts/:id/sets` | `--workout`, `--exercise`/`--workout-exercise`, `--weight`, `--reps`, `--rpe`, `--set-type` |
| `pos gym metrics` | `GET /api/fitness/metrics` | `--group`→`muscle`, `--exercise`→`exerciseId`, `--window 28d`→`windowDays=28` |
| `pos diet status` | `GET /api/fitness/nutrition-state` | `--date today` o `YYYY-MM-DD` |
| `pos diet checkin` | `POST /api/fitness/checkins` | `--weight`, `--bf`, `--waist`, `--energy`, `--date`, `--notes` |
| `pos diet search` | `GET /api/fitness/foods` | `<query>`/`--q`, `--barcode`, `--category`, `--prep-state`, `--limit` |
| `pos diet recipe calc` | `POST /api/fitness/recipes/calculate` | `--file`, `--target-kcal`, `--gram-step`; con `--save` chiama `POST /api/fitness/recipes` |
| `pos books list` | `GET /api/books` | `--status`, `--q`; `--min-rating` filtrato client-side (rotta non lo legge) |

## Cosa manca lato server (`not implemented` / gap)
1. **`pos auth status`**: `GET /api/tokens` accetta solo sessione cookie (`403 FORBIDDEN` con Bearer) e non esiste un endpoint `whoami` / introspezione token.
2. **`pos gym history`**: `gymService.getHistory` esiste come tool Pi (`gym_get_history`), ma non ha rotta REST in `apps/fitness/index.ts`.
3. **`books list --min-rating`**: `GET /api/books` accetta solo `status` e `q` (il filtro `--min-rating` è applicato lato client).

## Verifiche reali
- **Stato `mate` (`https://mate.hyena-alphard.ts.net:8444`)**: `GET /api/health` → `200 {"ok":true}`, ma il container è al commit `68fe21b` (M0): `GET /api/tokens` con `Bearer pos_dummy` risponde `401 {"code":"UNAUTHENTICATED","message":"Autenticazione richiesta"}` perché `api_tokens` (`034`) e `fitness` (`025`) non sono ancora deployati sul `mate`.
- **E2E su server locale `HEAD` (`http://127.0.0.1:38444`, DB temporaneo)**:
  - `POST /api/tokens` (cookie sessione) → creati `cli-rw` (`["read","write"]`) e `cli-ro` (`["read"]`).
  - `pos auth login --token pos_… --url http://127.0.0.1:38444` → exit `0`.
  - `pos books list --json` → exit `0`, `[]`.
  - `pos gym metrics --group chest --json` → exit `0`, `{"windowDays":42,"exercises":[],"muscleGroups":[]}`.
  - `pos diet checkin --weight 88.6 --json` con token `read`-only → exit `1`, `stderr`: `Errore: il token non ha lo scope \`write\``, `stdout` vuoto.
  - `pos non-esiste` → exit `2`, `stderr`: `Errore: Comando o gruppo sconosciuto: 'non-esiste'.` + usage.
  - `pos auth logout` → exit `0`, rimosso `~/.config/pos/credentials.json`.
  - Revoca finale token di prova: `DELETE /api/tokens/<id>` → `200 {"ok":true,"revokedAt":...}` per entrambi.
- **Suite locale**: `bun run typecheck` → exit `0`; `bun test cli` → `6 pass / 0 fail` (69 assert). `--help` ≤ 60 righe per tutti i gruppi.

## Creazione token per un agente AI
Da sessione web autenticata (cookie Better Auth), creare il token (`["read"]` o `["read","write"]`):
```bash
curl -s -b cookies.txt -X POST https://mate.hyena-alphard.ts.net:8444/api/tokens \
  -H 'content-type: application/json' -d '{"name":"ai-agent","scopes":["read","write"],"expiresInDays":90}'
pos auth login --token pos_...
```

REPORT: cli — Implementata CLI `pos` (auth, gym, diet, books) con zero dipendenze esterne, typecheck/test verdi e verifiche HTTP reali; `auth status` e `gym history` marcati not implemented per rotte assenti, mate ancora a M0 (`68fe21b`).
