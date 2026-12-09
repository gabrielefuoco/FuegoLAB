# Report Ticket 031 — PWA e Backup verificato

## Configurazione PWA (`web/vite.config.ts` + `vite-plugin-pwa@2.0.0`)
- `registerType: "autoUpdate"`, `includeAssets: ["icons/apple-touch-icon.png"]`.
- Manifest: `name: "Personal OS"`, `short_name: "PersonalOS"`, `lang: "it"`, `theme_color`/`background_color: "#09090b"`, `display: "standalone"`, `orientation: "portrait"`, `start_url: "/"`, `scope: "/"`, 4 icone (`180x180`, `192x192`, `512x512`, `512x512` `purpose: "maskable"`), `shortcuts`: `/books` (`Libri`).
- Workbox: `navigateFallback: "/index.html"`, `navigateFallbackDenylist: [/^\/api\//]`, `cleanupOutdatedCaches: true`, `runtimeCaching` `NetworkOnly` su `url.pathname === "/api" || url.pathname.startsWith("/api/")`.
- File generati (`bun run --cwd web build`): `dist/manifest.webmanifest` (0.71 kB), `dist/registerSW.js` (0.13 kB), `dist/sw.js` (1.57 kB), `dist/workbox-abeb32eb.js` (15.51 kB), precache 10 asset (427.75 KiB).

## Verifiche PWA (`https://mate.hyena-alphard.ts.net:8444`)
- `GET /manifest.webmanifest`: `200 OK`, `Content-Type: application/manifest+json`.
- `GET /api/health`: `200 OK` `{"ok":true}` con `X-Request-Id` sempre diverso su chiamate consecutive via SW attivo (nessun entry `/api/` in CacheStorage).
- Playwright Chromium mobile (`390x844`): SW `activated` + controller attivo, 4/4 icone `200 image/png`, reload su `/books` `200` (redirect pulito a `/login`), `scrollWidth === 390`, 0 errori console/page.

## Backup (`scripts/backup.sh` + `sqlite3 3.46.1` su host `mate`)
- Installato `sqlite3` su `mate`; script versionato in `scripts/backup.sh` (esegue anche a container spento).
- Sequenza: T0 `sqlite3 /srv/personal-os/data/app.db ".backup ..."` + `PRAGMA integrity_check`; T1 `tar -czf` di `sessions/` e `covers/` (`pi-home/` e `.env` esclusi; eventuali cancellazioni T0-T1 tollerate al restore). Log su `journalctl`.
- Rotazione: **7 giornaliere** (`backups/daily/`) + **4 settimanali** domenicali (`backups/weekly/`). Blocco `rclone copy` commentato (nessun remote configurato).

## File systemd (`/etc/systemd/system/`, giornaliero alle `04:15:00`, `Persistent=true`)
```ini
# personal-os-backup.service (copia versionata: scripts/personal-os-backup.service)
[Unit]
Description=Personal OS Backup (SQLite WAL + sessions/covers)
After=local-fs.target
[Service]
Type=oneshot
User=gabri
Group=gabri
EnvironmentFile=-/srv/personal-os/.env
WorkingDirectory=/srv/personal-os
ExecStart=/bin/bash /srv/personal-os/scripts/backup.sh
StandardOutput=journal
StandardError=journal
SyslogIdentifier=personal-os-backup
```
```ini
# personal-os-backup.timer (copia versionata: scripts/personal-os-backup.timer)
[Unit]
Description=Timer giornaliero per il backup di Personal OS
[Timer]
OnCalendar=*-*-* 04:15:00
Persistent=true
RandomizedDelaySec=300
[Install]
WantedBy=timers.target
```

## Trascrizione restore di prova e verifiche finali
```text
systemctl list-timers: Thu 2026-12-10 04:18:31 CET ... personal-os-backup.timer
systemctl start personal-os-backup.service -> app-2026-12-09_175745.db (139264 B, integrity=ok), files-2026-12-09_175745.tar.gz (4695 B)
RESTORE_DIR=/tmp/personal-os-restore-FSHQV6
cp /srv/personal-os/backups/daily/app-2026-12-09_175745.db "$RESTORE_DIR/app.db"
tar -xzf /srv/personal-os/backups/daily/files-2026-12-09_175745.tar.gz -C "$RESTORE_DIR"
sqlite3 "$RESTORE_DIR/app.db" "PRAGMA integrity_check;" -> ok
sqlite3 "$RESTORE_DIR/app.db" ".tables" -> __drizzle_migrations account books chat_messages chat_sessions pending_actions session user verification
counts -> user=1, books=0, chat_sessions=3, pending_actions=0; estratte 3 sessioni in sessions/ + covers/
docker compose restart -> container healthy (wait 4); bun run typecheck exit 0; bun test 79 pass/0 fail; web build ok.
```

## Azioni richieste all'utente
1. Installare la PWA sul telefono da `https://mate.hyena-alphard.ts.net:8444` (Chrome Android / Safari iOS) e verificare launch standalone + tastiera.
2. Configurare il remote `rclone` su `mate` seguendo la skill `backup-drive`, impostare `BACKUP_REMOTE` in `/srv/personal-os/.env` e decommentare la sezione `rclone copy` in `scripts/backup.sh`.

REPORT: pwa-backup — PWA installabile con Workbox NetworkOnly su /api/ e backup systemd su mate con restore verificato (typecheck 0, 79/79 test, healthy).
