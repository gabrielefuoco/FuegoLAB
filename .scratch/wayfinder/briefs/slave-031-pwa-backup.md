Sei un ingegnere che chiude il cerchio operativo. Repo: `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Due risultati, entrambi verificabili:
1. l'app si **installa sulla home** del telefono come PWA e non si rompe in modalità standalone;
2. il volume sul mate è **backuppato e ripristinabile**: un restore di prova deve funzionare davvero.
Chiude il ticket `031` in `.scratch/wayfinder/tickets/031-pwa-e-backup.md`.

FATTI SUL SERVER (già verificati, non perdere tempo a ricontrollarli)
- `ssh mate` senza password; **`sudo` senza password**; Debian 13, systemd 257, sessione utente attiva.
- Container `personal-os` attivo e `healthy`, in `/srv/personal-os/`, volume `./data` montato su `/app/data`.
- **`sqlite3` NON è installato** sull'host. `rsync` **non** è installato.
- `rclone` è installato ma **non ha nessun remote configurato** (`rclone listremotes` è vuoto).
- L'app è servita su `https://mate.hyena-alphard.ts.net:8444`.

COSA LEGGERE PRIMA
1. `.scratch/wayfinder/tickets/031-pwa-e-backup.md`.
2. `docs/spec/05-web.md` (sezione *PWA*) e `docs/spec/06-deploy.md` (sezione backup, con il punto 3 sui
   dettagli subdoli).
3. `docs/source/transcript.txt:2155-3414` — `vite.config.ts` con `vite-plugin-pwa` e workbox: è il punto
   di partenza.
4. `web/vite.config.ts` attuale (esteso dal ticket 028: **non** contiene ancora il plugin PWA) e
   `web/public/icons/` (4 icone PNG già generate e valide).

PARTE A — PWA
1. Aggiungi `vite-plugin-pwa` alle devDependencies di `web/` e configura in `web/vite.config.ts`:
   `registerType: "autoUpdate"`, manifest completo (`name: "Personal OS"`, `short_name`, descrizione,
   `theme_color`/`background_color` `#09090b`, `display: "standalone"`, `orientation: "portrait"`,
   `start_url: "/"`, `scope: "/"`, le 4 icone già presenti con `purpose: "maskable"` per quella dedicata,
   e `shortcuts` per `/books`).
2. Workbox, in modo **rigido**: `navigateFallback: "/index.html"`,
   `navigateFallbackDenylist: [/^\/api\//]`, `cleanupOutdatedCaches: true`, e `runtimeCaching` con
   handler **`NetworkOnly`** per ogni path `/api/`. Il service worker non deve **mai** intercettare SSE,
   auth o mutazioni HITL. Motivo: dietro c'è `text/event-stream` e un cookie di sessione.
3. Verifica che la PWA sia valida **davvero**, non «sembra ok»:
   - `bun --cwd web run build` produce `web/dist/manifest.webmanifest` e i file del service worker;
   - il manifest contiene le icone con le dimensioni giuste e gli shortcut;
   - ricostruisci il container sul mate e verifica via HTTPS che
     `GET /manifest.webmanifest` risponda `200 application/manifest+json` e che
     `GET /api/health` **non** venga servito dal service worker (deve arrivare dal server: controlla che
     gli header di risposta non siano quelli di una cache).
   - Con Playwright (già usato nei ticket 028/029) verifica in Chromium: il service worker si registra,
     la pagina funziona in viewport mobile, e un ricaricamento su `/books` non dà 404.

PARTE B — BACKUP E RESTORE
4. Installa `sqlite3` sull'host (`sudo apt-get install -y sqlite3`) — serve perché il backup deve
   funzionare **anche se il container è giù**. Se preferisci evitarlo, usa `VACUUM INTO` via
   `docker exec`, ma allora **documenta** che il backup dipende dal container acceso.
5. Scrivi `scripts/backup.sh` (nel repo, versionato) che:
   - fa `sqlite3 /srv/personal-os/data/app.db ".backup '/percorso/backups/app-<data>.db'"` (mai `cp` a
     caldo: il DB è in WAL);
   - archivia `sessions/` e `covers/` con `tar` (rsync non c'è);
   - ruota: tiene le ultime N copie (scegli N e scrivilo; es. 7 giornaliere + 4 settimanali);
   - logga su `journalctl` e fallisce con exit code ≠ 0 se qualcosa non va.
6. Timer systemd **di sistema** (sul mate): `personal-os-backup.service` + `.timer`, giornaliero (scegli
   l'ora e scrivila), con `Persistent=true`. Documenta i due file nel report.
7. **Restore di prova, obbligatorio**: in una directory temporanea, ripristina un backup e verifica che il
   DB si apra, contenga le tabelle (`user`, `books`, `chat_sessions`, `pending_actions`) e almeno una riga
   se c'è. Senza questo passaggio il backup non è considerato fatto.
8. Nota su `rclone`: **nessun remote è configurato**. Non inventarne uno e non configurare account. Lascia
   in `scripts/backup.sh` un blocco commentato e documentato per l'invio a un remote (`rclone copy`), e
   scrivi nel report che l'utente deve configurare il remote con la skill `backup-drive`.

VERIFICA FINALE (trascrivi tutto)
- `bun run typecheck`, `bun test` (79 oggi: non devono rompersi), `bun --cwd web run build`.
- deploy sul mate e `manifest.webmanifest` servito correttamente.
- `systemctl list-timers` mostra il timer; `systemctl start personal-os-backup.service` produce un file.
- il restore di prova: comandi e output.
- `docker compose restart` dopo il deploy: l'app torna `healthy`.

OUTPUT
`docs/research/pwa-backup-report.md` (max ~70 righe): configurazione PWA, file del service worker
generati, i due file systemd, la politica di rotazione scelta, la trascrizione del restore, e l'elenco di
cosa deve fare **l'utente** (installazione sul telefono, remote rclone).
Ultima riga: `REPORT: pwa-backup — <una riga con l'esito>`, poi stampa solo quella.
