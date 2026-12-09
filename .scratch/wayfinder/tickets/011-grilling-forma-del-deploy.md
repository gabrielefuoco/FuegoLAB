---
id: 011
title: "Forma del deploy sul mate"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: M0
created: 2026-12-08
closed: 2026-12-08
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

## Resolution

**Fatti misurati sul mate** (2026-12-08): Debian 13, Docker Compose v5.5.1, git 2.47.3, uid/gid
`1000:1000`, **163 GB liberi**, porta **3000 libera**. Il 443 **non** è libero: `funnel` serve
`/` → `:7860` e `/gym/` → `:8090`; `serve` ha `:10000` → `:3160` e `:8443` → `:3140`. `pi` è già
installato (`/usr/local/bin/pi`) con provider `opencode-go`; `bun` no (irrilevante, gira nel container).

**Decisioni:**

1. **Esposizione**: `tailscale serve --bg --https=8444 3000` →
   `https://mate.hyena-alphard.ts.net:8444`. Tailnet only, nessuna collisione con funnel e `/gym/`,
   certificato valido (PWA installabile). Passare a pubblico, se servirà, è
   `tailscale funnel --bg --https=8444 3000` senza toccare l'app.
2. **Credenziali: solo env.** `OPENCODE_API_KEY` in `/srv/personal-os/.env` (mode 600). **Nessun mount
   di `~/.pi/agent`**, nessuna copia di `auth.json`, nessun `pi-config` nel volume.
   Verificato con due probe: con `agentDir` completamente vuoto e la sola variabile `OPENCODE_API_KEY`,
   `ModelRuntime.getModel("opencode-go", "deepseek-v4.1-flash")` risolve e `getAvailable()` passa da 495
   a 576 modelli. Il catalogo è **dentro il pacchetto**: zero file da montare.
3. **Provider e modello si pinnano in codice**, non da env: `PI_PROVIDER`/`PI_MODEL` **non** sono stati
   rispettati dall'SDK, e senza `model` esplicito la sessione è caduta in silenzio su `google/gemini-4-argon`
   (token pagati sull'account sbagliato). All'avvio: `getModel(...)`; se `undefined` → **fail-fast** con
   messaggio esplicito.
4. **Porta interna 3000**, bind `127.0.0.1:3000` sull'host, raggiunta solo dal proxy TLS.
5. **`agentDir` del container** = `/app/data/pi-home` (vuota, creata e chownata all'UID del container).
6. **Log rotation**: `max-size: 10m`, `max-file: 3`.
7. **Backup**: `app.db`, `sessions/`, `covers/`. **Niente segreti nel volume**, quindi nessuna esclusione
   da fare per le credenziali — restano solo nel `.env` dell'host. Timer systemd (skill `backup-drive`),
   con restore di prova.
8. **Aggiornamento**: `cd /srv/personal-os && git pull && docker compose up -d --build`. La migration
   gira dentro `index.ts` all'avvio.

Conseguenza architetturale: il `pi-config` sparisce dall'albero del volume previsto dal transcript, e
`PI_CODING_AGENT_DIR` non viene usato affatto — l'`agentDir` è un'opzione esplicita passata al factory.
