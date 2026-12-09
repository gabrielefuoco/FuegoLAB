---
id: 023
title: "Immagine Docker e primo deploy sul mate"
label: wayfinder:task
status: open
assignee: "agy:023-deploy"
blocked_by: [011, 022]
milestone: M0
created: 2026-12-08
closed: null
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
