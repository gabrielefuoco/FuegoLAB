---
id: 148
title: "Brand FuegoLAB: rinomina atomica di repo, web/PWA, CLI e deploy"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: H1
created: 2026-12-11
closed: 2026-12-11
---

## Question

La decisione *Brand FuegoLAB* è chiusa: nome, logo, scope, CLI, container, path e accento. Questo
ticket esegue la rinomina **prima** dei ticket di hardening, così nessun lavoro in corso viene
riscritto.

Il logo è `C:\Users\gabri\Downloads\logo_FUEGOLAB.png` (4096×4096 RGBA, 10,4 MB): badge circolare
rosso/bianco con fiamme e "FUEGOLAB" sull'arco. Rosso dominante `#f02030`, ombra `#b01820`.

## Material

- Ticket *Brand FuegoLAB: nome, logo e rinomina degli identificatori* (decisione)
- `shared/src/apps.ts` (`ACCENT_COLORS`), `web/src/core/theme/tokens.css` (accenti dark/light),
  `web/src/core/theme/themeMode.ts` (chiavi storage), `web/index.html` (script inline),
  `web/vite.config.ts` (manifest), `web/src/core/i18n/strings.it.ts`, `web/src/core/layout/AppHeader.tsx`
- `cli/src/*` (`pos`, `POS_TOKEN`, `~/.config/pos`), `server/src/core/auth/tokens.ts` (`TOKEN_PREFIX`)
- `docker-compose.yml`, `supervisor/index.ts` (`pos-agent-`, `pos.agent=1`), `sandbox/Dockerfile`,
  `scripts/personal-os-backup.*`, `scripts/backup.sh`, `README.md`, `docs/spec/06-deploy.md`
- `web/scripts/gen-icons.ts` (disegna le icone: **non** converte un'immagine)

## Acceptance / Done when

### A. Repo e scope

- 7 package rinominati `@fuegolab/{shared,server,web,cli,plugin-books,plugin-fitness,plugin-files}`;
  `tsconfig.json` paths, tutti gli import, `package.json` e `bun.lock` aggiornati;
- `bun install && bun run typecheck && bun test` verdi.

### B. Web e PWA

- `appName`, `<title>`, manifest (`name: "FuegoLAB"`, `short_name: "FuegoLAB"`) e pillola
  dell'header aggiornati; manifest con **`id` esplicito** (es. `/`) e `start_url` invariati, così
  la PWA installata si aggiorna invece di creare una seconda icona;
- accento `fuego` aggiunto a `ACCENT_COLORS`, ai token CSS (dark + light) e alla validazione;
  default per i nuovi utenti; test aggiornati;
- chiavi storage `fuegolab:accent` / `fuegolab:theme-mode` con **fallback in lettura** sulle
  vecchie `personal-os:*`, sia in `themeMode.ts` sia nello script inline di `index.html`;
- icone generate dal logo: `icon-192`, `icon-512`, `icon-512-maskable` (safe area ~40%),
  `apple-touch-icon` 180 (opaco), favicon 32. Nel repo: master ridotto a 1024² in
  `docs/brand/logo-fuegolab-1024.png` + output; **mai** il 4096² da 10 MB;
- `theme_color` resta `#f6f3ec` / `#141210`.

### C. CLI

- binario `fuego`; `FUEGO_TOKEN`; `~/.config/fuegolab/credentials.json` (permessi 600);
- migrazione: se il file nuovo manca, si legge `~/.config/pos/credentials.json`; i token `pos_`
  già emessi restano validi (il parser accetta entrambi i prefissi) finché non scadono o vengono
  revocati; i token nuovi usano `fuego_`;
- help, errori e test aggiornati; `pos` non deve più comparire nei comandi mostrati.

### D. Deploy e ops

- `docker-compose.yml`: servizio/container `fuegolab`, `fuegolab-sandbox`, `fuegolab-supervisor`,
  immagine `fuegolab-agent`, label `fuegolab.agent=1`, prefisso `fuegolab-agent-`;
- `/srv/personal-os` → `/srv/fuegolab`; timer e service `fuegolab-backup.*`; `HOST_APP_DIR` e
  remote di backup (`gdrive:fuegolab-backups`) aggiornati;
- procedura di migrazione scritta e provata sul mate: stop → backup → `mv` → aggiorna `.env`,
  compose, systemd (`daemon-reload`, re-enable del timer) → `up -d --build` → verifica
  `/api/health`, login, una chat, una conferma HITL, timer di backup e restore.

### E. Verifica finale

- `rg -n "personal-os|Personal OS|POS_TOKEN|pos_"` restituisce solo documenti storici (review,
  transcript) o le righe di compatibilità volute;
- la PWA installata si aggiorna senza duplicare l'icona; la CLI vecchia continua a funzionare con
  il token esistente.

## Risks

- **PWA duplicata**: senza `id` esplicito il browser tratta il nuovo manifest come un'altra app.
- **Token invalidati**: cambiare il prefisso senza accettare `pos_` rompe CLI e agenti esterni.
- **systemd dimenticato**: se il timer resta `personal-os-backup`, dopo il `mv` i backup falliscono
  in silenzio. Va verificato con `systemctl list-timers`.
- **Backup**: `HOST_APP_DIR` e il remote devono puntare al nuovo path, altrimenti si archiviano
  cartelle vuote.
- **Master nel repo**: 10 MB di PNG non devono entrare in git; si committa solo il 1024².
- **Ordine**: farlo prima dei ticket 121–147, altrimenti ogni ticket tocca gli stessi file.

## Resolution

Fatto in due worktree paralleli e integrato in master il 2026-12-11: scope `@fuegolab/*`
(`87eb8a0`), CLI `fuego` + `FUEGO_TOKEN` + `~/.config/fuegolab` + prefisso `fuego_` con legacy
`pos_`, web/PWA (`FuegoLAB`, `id: "/"`, accento `fuego #f02030`, chiavi `fuegolab:*` con
fallback), container/immagine/label/`/srv/fuegolab`/systemd (`d5d9212`), icone dal logo e master
1024² in `docs/brand/` (`bb898a5`), favicon 32 (`334c4c2`). 249 test verdi dopo il merge.
La migrazione operativa sul mate resta da eseguire seguendo `docs/spec/06-deploy.md`.
