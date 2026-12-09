# Report Deploy su `mate` (`ticket 023`)

## Artefatti nel repo
- `Dockerfile`: multi-stage su `oven/bun:1-slim` (`deps` con `bun install --frozen-lockfile`, `web-builder` con `bun run --cwd web build` + `# TODO(M1)` per UI stub, `runner` con `--production`, `USER bun`, `HEALTHCHECK` via `bun -e fetch`, `CMD ["bun", "server/src/index.ts"]` senza `sh -c`).
- `.dockerignore`: esclude `node_modules`, `data`, `.env`, `web/dist`, `public`, `.git`, `.scratch`, `*.pdf`, `*.db*`, `*.log`.
- `docker-compose.yml`: `container_name: personal-os`, `restart: unless-stopped`, `user: "${PUID:-1000}:${PGID:-1000}"`, `127.0.0.1:3000:3000`, `env_file: .env`, volume `./data:/app/data`, `mem_limit: 1G`, `logging` (`max-size: 10m`, `max-file: 3`).
- `README.md`: aggiunta sezione `## Deploy (produzione su mate)` con comandi esatti.

## Comandi eseguiti sul `mate`
```bash
ssh mate "sudo mkdir -p /srv/personal-os && sudo chown gabri:gabri /srv/personal-os"
tar -czf - --exclude=node_modules --exclude=data --exclude=.env --exclude=web/dist . | ssh mate tar -xzf - -C /srv/personal-os
ssh mate "mkdir -p /srv/personal-os/data/{sessions,covers,pi-home} && chown -R 1000:1000 /srv/personal-os/data"
# /srv/personal-os/.env (chmod 600): BETTER_AUTH_SECRET (openssl rand -base64 32), INVITE_CODE, OPENCODE_API_KEY (da ~/.pi/agent/auth.json), GOOGLE_BOOKS_API_KEY=PLACEHOLDER_GOOGLE_BOOKS_API_KEY
ssh mate "cd /srv/personal-os && docker compose up -d --build"
ssh mate "sudo tailscale serve --bg --https=8444 3000"
```

## Credenziali e configurazione prod
- `INVITE_CODE` generato: `791de4ca40cd79e1c485b9b0` (24 char, `SIGNUP_MODE=invite`).
- `BETTER_AUTH_URL` / `TRUSTED_ORIGINS`: `https://mate.hyena-alphard.ts.net:8444`.
- `LLM_PROVIDER=opencode-go`, `LLM_MODEL=deepseek-v4.1-flash`, `OPENCODE_API_KEY` caricata solo in `/srv/personal-os/.env` (`chmod 600`).
- `GOOGLE_BOOKS_API_KEY`: lasciata come placeholder (`PLACEHOLDER_GOOGLE_BOOKS_API_KEY`) — la ricerca libri (`search_books`) risponde con errore esplicito (`ok: false`, HTTP 400 da Google Books) finché non viene compilata una chiave reale.

## Trascrizione verifiche (tutti i check eseguiti)
- `GET https://mate.hyena-alphard.ts.net:8444/api/health`: `HTTP/1.1 200 OK` → `{"ok":true}`.
- `GET /api/books` senza cookie: `HTTP/1.1 401 Unauthorized` → `{"code":"UNAUTHENTICATED",...}`.
- `POST /api/auth/sign-up/email` senza `x-invite-code`: `HTTP/1.1 403 Forbidden` → `{"message":"Codice invito non valido."}`.
- `POST /api/auth/sign-up/email` con `x-invite-code`: `HTTP/1.1 200 OK`, `Set-Cookie: __Secure-better-auth.session_token=...; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`; successivo `GET /api/books` con cookie → `200 OK` `[]`.
- Chat + LLM SSE (`POST /api/apps/books/chats` → `POST /api/chats/:id/messages`): `201 Created` → stream SSE reale `turn_start` → `text_delta` → `turn_end` (`lastContextTokens: 2156`).
- `docker compose restart`: container tornato `healthy`, `GET /api/apps/books/chats` con stesso cookie → `200 OK` (dati e `app.db` intatti).
- `docker compose down && docker compose up -d`: container ricreato e `healthy`, `GET /api/apps/books/chats` e `GET /api/books` → `200 OK` (volume persistito).
- Dentro il container (`docker exec personal-os`):
  - `ls -la /app/data`: presenti `app.db`, `app.db-shm`, `app.db-wal`, `covers`, `pi-home`, `sandbox`, `sessions` (tutti `bun:bun`, `1000:1000`); **nessun** `pi-config`.
  - `env | grep -c OPENCODE`: `1` (solo env, nessun file montato).
  - `/proc/1/cmdline`: `bun server/src/index.ts` (PID 1 diretto, niente `sh -c`).
- Log container (`docker logs personal-os`): `KEY_IN_LOGS=0`, `SECRET_IN_LOGS=0`.
- `docker inspect`: `Memory=1073741824` (1G), `User=1000:1000`, `LogOpts=max-size:10m,max-file:3`, `Health=healthy`.
- `sudo tailscale serve status`: aggiunta `:8444 → http://127.0.0.1:3000` (tailnet only); regole esistenti intatte e verificate (`:443/` `200`, `:443/gym/` `200`, `:8443` `307`, `:10000` `200`).
- Suite locale post-modifiche: `bun run typecheck` exit 0; `bun test` `66 pass / 0 fail`.

## Cosa manca per dichiarare M0 chiuso
1. Compilare una `GOOGLE_BOOKS_API_KEY` reale in `/srv/personal-os/.env`, riavviare con `docker compose up -d` ed eseguire `scripts/e2e.sh` contro `https://mate.hyena-alphard.ts.net:8444` (ricerca → HITL confirm → `/api/books`).
2. Verifica da browser reale dietro proxy Tailscale (login, cookie `__Secure-` e assenza di `403 Invalid Origin`).
3. Nota operativa: `sqlite3` CLI non è installata sull'host `mate` (per il backup WAL `.backup` installare `sqlite3` o eseguirlo via container).

REPORT: deploy — container personal-os healthy su mate in HTTPS (:8444), auth/invito, LLM SSE e persistenza verificati; restano GOOGLE_BOOKS_API_KEY reale e check browser per chiudere M0.
