---
id: 031
title: "PWA installabile, hardening e backup verificato"
label: wayfinder:task
status: open
assignee: null
blocked_by: [023, 028]
milestone: M2
created: 2026-12-08
closed: null
---

## Question

L'app si installa sul telefono come PWA, non si rompe con la tastiera aperta, e il volume sul mate è
backuppato **e ripristinabile**.

## Material

- `docs/spec/05-web.md` (sezione *PWA*), `docs/spec/06-deploy.md` (backup)
- `docs/source/transcript.txt:2155-3414` (`vite.config.ts` con manifest e workbox)
- skill `backup-drive`

## Lavoro

1. Manifest completo (nome, icone, `display: standalone`, `orientation: portrait`, `start_url`,
   `scope`, `theme_color #09090b`, shortcuts `/books` e `/fitness`).
2. Workbox: `navigateFallback` con `denylist: [/^\/api\//]` e `runtimeCaching` **NetworkOnly** per `/api/`
   — verificare che SSE e auth non passino mai dalla cache.
3. Viewport: `100dvh`, safe-area, textarea che cresce, input sopra la tastiera.
4. Installazione reale su Android e iOS; verifica del comportamento in standalone (cookie, refresh su
   `/books`, riapertura su una chat).
5. Backup: timer systemd sul mate con `sqlite3 .backup` + `rsync` di `sessions/` e `covers/`, verso la
   destinazione decisa nel ticket 011. **Eseguire un restore di prova** su una cartella temporanea e
   verificare che il DB si apra e contenga i dati.

## Done when

- icona sulla home, avvio in standalone, nessun flash bianco.
- spegnendo il server l'app mostra un errore chiaro (non una schermata bianca) e i dati già caricati
  restano leggibili.
- `systemctl list-timers` mostra il backup; un file di backup recente si apre con `sqlite3` e contiene
  `books` e `chat_sessions` con righe.

## Risks

- Un backup mai ripristinato non è un backup.
- Il service worker che cachea `/api` è il modo classico di rompere auth e streaming in modo invisibile.

## Note dalla review (2026-12-08)

Il red team ha trovato due problemi nel backup:

- **`pi-config/` non va nel backup cloud**: contiene `auth.json` con le chiavi del provider in chiaro.
  Escluderlo, o usare un remote cifrato.
- **Finestra di snapshot**: `sqlite3 .backup` fotografa il DB a T0, `rsync` di `sessions/` e `covers/`
  copia a T1. Cancellazioni tra T0 e T1 producono righe senza JSONL. Documentare l'ordine e gestire i
  file mancanti al restore.
