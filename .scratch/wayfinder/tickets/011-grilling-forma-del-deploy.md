---
id: 011
title: "Forma del deploy sul mate"
label: wayfinder:grilling
status: open
assignee: null
blocked_by: []
milestone: M0
created: 2026-12-08
closed: null
---

## Question

Il mate ospita già `opengym`, `yaca`, `karakeep`, `beszel`. Come si inserisce il nuovo servizio senza
disturbare gli altri?

Da decidere con la persona:

1. **Posizione**: `/srv/<nome>/` con `docker-compose.yml` + `data/`? Oppure dentro un compose esistente?
2. **Porta**: `127.0.0.1:3000` è libera sul mate? Se no, quale?
3. **Esposizione**: `tailscale serve` (solo tailnet) o `funnel` (pubblico)? Chi deve poter entrare?
4. **`pi-config`**: si copia una volta da `~/.pi/agent` del PC, o si monta una cartella dedicata sul
   mate con credenziali proprie? Chi le aggiorna quando cambia un token?
5. **Aggiornamento**: `git pull && docker compose up -d --build` a mano, o un `make deploy` /
   script? Il repo del mate è un clone separato o un deploy da SSH?
6. **Backup**: timer systemd con `sqlite3 .backup` + `rsync` di `sessions/` e `covers/`, destinazione
   Drive via `rclone` (skill `backup-drive`). Frequenza e retention?
7. **Limiti**: `mem_limit: 1G` basta? Il mate ha quanto disco libero?

## Material

- `docs/spec/06-deploy.md` (compose, env, Tailscale, backup)
- `docs/source/transcript.txt:1745-2154`
- skill `matebook` (accesso, `/srv`, deploy) e skill `backup-drive`

## Done when

Una riga in *Decisions so far* con: path, porta, modalità di esposizione, provenienza di `pi-config`,
procedura di aggiornamento in un comando. Il `.env` di produzione esiste **sul mate**, non nel repo.

## Risks

- Montare `~/.pi/agent` condiviso tra CLI locale e container significa che un `pi` in esecuzione sul PC
  e uno nel container possono scrivere lo stesso `auth.json`.
- `funnel` espone pubblicamente: senza `SIGNUP_MODE=invite` e un `INVITE_CODE` robusto, chiunque trova
  l'URL può crearsi un account.

## Note dalla review (2026-12-08)

Due punti da aggiungere alla decisione:

- **Log rotation** del container (`max-size`/`max-file`): il mate ha un disco solo e i log di un
  servizio che parla con un LLM crescono.
- **Cosa entra nel backup**: `app.db`, `sessions/`, `covers/` sì; `pi-config/` **no** (contiene
  `auth.json` con le chiavi del provider). Va deciso qui, non nel ticket 031.
