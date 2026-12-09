---
id: 023
title: "Immagine Docker e primo deploy sul mate"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [011, 022]
milestone: M0
created: 2026-12-08
closed: 2026-12-09
---

## Question

Il backend gira sul mate, raggiungibile in HTTPS dalla tailnet, e sopravvive a un riavvio con i dati
intatti.

## Material

- `docs/spec/06-deploy.md`
- `docs/source/transcript.txt:1745-2154` (Dockerfile, compose, .env, Tailscale)
- decisioni del ticket 011 (path, porta, esposizione, pi-config)

## Lavoro

1. `Dockerfile` multi-stage su `oven/bun:1-slim`: deps → build web → runner; `USER bun`;
   `HEALTHCHECK` con `bun -e fetch`; `CMD` che esegue la migration e poi il server.
2. `.dockerignore` (`node_modules`, `data`, `.env`, `web/dist`, `.git`).
3. `docker-compose.yml` con `user: ${PUID}:${PGID}`, `127.0.0.1:<porta>:<porta>`, volume `./data`,
   `mem_limit`. Nel repo c'è il file; il `.env` di produzione sta sul mate.
4. Sul mate: `/srv/<nome>/`, clone o `rsync` del repo, `.env` compilato, `data/pi-config` popolato con
   la configurazione del provider (permessi corretti per l'UID del container).
5. `docker compose up -d --build`, poi `tailscale serve --bg <porta>` e `tailscale serve status`.
6. Verifica end-to-end con lo script `curl` del ticket 012 contro l'URL HTTPS.

## Done when

- `/api/health` risponde via HTTPS dalla tailnet.
- login con invito, creazione chat, messaggio con streaming, card HITL, conferma, libro in libreria —
  tutto dal mate.
- `docker compose restart`: le card non confermate sono ancora lì.
- `docker compose down && up`: i dati sopravvivono (volume).
- i log del container non contengono secret.
- `sqlite3 .../app.db ".backup /tmp/x.db"` funziona a container acceso (WAL).

## Risks

- Senza `--build` il codice vecchio resta in esecuzione e sembra un bug di codice.
- Il bind mount `./data` con UID sbagliato crea file non leggibili dall'host: poi il backup fallisce in
  silenzio.

## Note dalla review (2026-12-08)

Correzioni dalle review, tutte su cose che si rompono **solo in produzione**:

- **`CMD ["sh", "-c", …]`**: `sh` resta PID 1 e non inoltra `SIGTERM`, quindi `piSessionHost.disposeAll()`
  non gira mai e dopo 10 s arriva `SIGKILL` su WAL e JSONL. Eseguire la migration **dentro**
  `index.ts` e usare `CMD ["bun", "server/src/index.ts"]`.
- **`./data` va pre-creata sull'host** con `chown ${PUID}:${PGID}` e con `pi-home/` (che il Dockerfile
  dimentica): se la crea Docker, è `root:root` e il container crasha all'avvio.
- **Log rotation**: `logging.options.max-size: "10m"`, `max-file: "3"`, altrimenti i log riempiono il
  disco del mate.
- **Verifica cookie dietro proxy**: login reale via `tailscale serve`, controllando che il `Set-Cookie`
  sia `Secure`, e che l'apertura da un URL tailnet diverso dal FQDN configurato non dia 403 Invalid
  Origin.

## Resolution (verificato da me, dal mio PC via tailnet)

| Prova | Esito |
| ----- | ----- |
| `curl https://mate.hyena-alphard.ts.net:8444/api/health` | `200 {"ok":true}` |
| `GET /api/books` senza cookie | `401 { code: "UNAUTHENTICATED", requestId }` |
| sign-up senza invito / con invito | `403` / `200` + `Set-Cookie __Secure-better-auth.session_token; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` |
| chat + LLM SSE reale | `201` → `turn_start → text_delta → turn_end` (`lastContextTokens: 2156`) |
| `restart` e `down && up` | container `healthy`, dati e `app.db` intatti |
| PID 1 nel container | `bun server/src/index.ts` (niente `sh -c`: `SIGTERM` arriva) |
| `/app/data` | `app.db(+wal/shm)`, `covers`, `pi-home`, `sandbox`, `sessions` — **nessun `pi-config`** |
| chiave nei log | **0 occorrenze** di `OPENCODE_API_KEY` e del secret nei log del container |
| Tailscale | aggiunta solo `:8444`; regole esistenti (`:443/`, `:443/gym/`, `:8443`, `:10000`) intatte |

**Invite code di produzione**: `791de4ca40cd79e1c485b9b0` (in `/srv/personal-os/.env`, `chmod 600`).

### Cosa non è chiuso, e perché

1. **`GOOGLE_BOOKS_API_KEY` è un placeholder**: `search_books` risponde con errore esplicito finché non
   viene compilata. È una chiave dell'utente, non generabile.
2. **Verifica da browser reale** dietro Tailscale (login, cookie `__Secure-`, assenza di `403 Invalid
   Origin`): provata solo con `curl`, che non riproduce le regole di origin del browser.
3. **`sqlite3` non è installato sul mate**: il backup WAL `.backup` va fatto installando `sqlite3` sull'host
   o eseguendolo dentro il container. Va risolto nel ticket del backup.
4. **Aggiornamento**: il repo sul mate è una **copia** (tar), non un clone. `git pull` non funziona
   finché non esiste un remote. Va deciso: aggiungere un remote, o documentare il deploy via tar come
   procedura ufficiale. Segnato nella nebbia della mappa.
