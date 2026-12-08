---
id: 002
title: "Dove gira in produzione"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: —
created: 2026-12-08
closed: 2026-12-08
---

## Question

Il container va sul mate (server di casa) o su questo PC Windows?

## Resolution

**Dev su questo PC, deploy sul mate.**

- Il mate è raggiungibile via SSH (`Host matebook mate` → `100.89.32.63`), è Debian 13 con Docker 29.8,
  e `/srv` ospita già `opengym`, `yaca`, `karakeep`, `beszel`. Il nuovo servizio si aggiunge lì.
- Tailscale è già configurata sulla tailnet: `tailscale serve --bg 3000` dà l'HTTPS che la PWA richiede.
- Il PC Windows serve solo a scrivere codice e a fare review: non ospita il servizio, quindi non
  introduce dipendenza dall'uptime del PC.

Conseguenze:

- `docker-compose.yml` e volume `./data` vivono in `/srv/<nome>/` sul mate, non nel repo.
- Il `.env` di produzione (secret, invite code, URL pubblico) **non** sta nel repo.
- Serve una procedura di aggiornamento esplicita (`git pull && docker compose up -d --build`).
- Il backup del volume è un timer systemd sul mate (skill `backup-drive`), non un cron scritto a mano.
