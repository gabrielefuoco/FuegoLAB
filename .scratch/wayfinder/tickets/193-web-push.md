---
id: 193
title: "Web Push: abbonamenti per dispositivo, service worker, invio solo se non stai guardando"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [189, 190]
milestone: M10
created: 2026-12-16
closed: 2026-12-17
---

## Question

Il Web Push (grilling del 2026-12-16, mappa 8): gli **stessi eventi** dell'inbox, con le **stesse
preferenze per tipo**, e **solo se non stai guardando** (presenza, 190).

- **Chiavi VAPID** in `.env` (pubbliche/private, generate una volta); il server firma l'invio.
- **Abbonamento per dispositivo/browser**: tabella `push_subscriptions` (userId, endpoint, chiavi
  p256dh/auth, createdAt, userAgent?); l'utente lo attiva/disattiva dalle impostazioni (chiede il
  permesso del browser); più dispositivi per la stessa persona.
- **Service worker** (la PWA esiste già in `web/src/core/pwa`): gestisce `push` (mostra la notifica
  di sistema con titolo e corpo brevi) e `notificationclick` (apre/porta al collegamento).
- **Invio**: `notify()` (189) — quando crea la riga per un destinatario senza presenza sul bersaglio,
  invia il push a tutti i suoi abbonamenti; se un abbonamento è scaduto (410/404) si rimuove.
- I dispositivi che rifiutano il permesso restano senza push e vedono solo l'inbox: nessun errore.
- Test: l'invio è isolato dietro un'interfaccia finta (niente rete nei test), la rimozione a 410,
  il payload e il click; un test del service worker se l'infra lo permette.

## Material

- `web/src/core/pwa/` — `useAppUpdate.ts`, `streamGate.ts`: il service worker e l'infra PWA di oggi
- `web/src/core/layout/SettingsDialog.tsx` — attiva/disattiva + permesso
- `server/src/core/db/schema.ts`, `server/src/core/env.ts` — `.env` (VAPID), tabella abbonamenti
- `tickets/189`, `tickets/190`
- `web/vite.config.*` / config PWA — dove si registra il service worker

## Acceptance / Done when

- Attivato il push da un dispositivo, un evento (es. menzione) con te lontano produce una notifica di
  sistema che, cliccata, apre il bersaglio; con te presente sul bersaglio **non** arriva niente.
- Disattivato (o permesso negato) → nessun errore, resta l'inbox.
- Un tipo spento nelle preferenze non manda né la riga né il push.
- `bun run typecheck && bun test && bun run build:web` verdi.

## Risks

- Web Push vive solo su HTTPS (o localhost): sul mate serve il dominio/Tailscale con TLS; verificare
  prima di costruirci sopra.
- iOS accetta il push solo per le PWA **installate** in home screen: dirlo nella UI, o si aspetta che
  «non funziona».
- Il service worker non deve rompere l'aggiornamento PWA esistente (`useAppUpdate.ts`).

## Resolution

Risolto il 2026-12-17 (slave pi, commit `f830651`): nuovo servizio del Core `server/src/core/push/` — **VAPID** (JWT ES256) e cifratura **RFC 8291 aes128gcm** fatte a mano con `node:crypto` (nessuna libreria nuova), `PushSender` iniettabile; tabella `push_subscriptions` + migration `0022_push_subscriptions`; rotte `GET /api/push/public-key`, `POST/DELETE /api/push/subscriptions`; `notify()` invia a tutti i dispositivi del destinatario **solo se la riga nasce** e rimuove gli abbonamenti a 404/410. Env `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` facoltativi: se mancano il push è spento con log chiaro (errore all'avvio se a metà/incoerenti), `.env.example` con i comandi per generarle. Web: `web/public/push-sw.js` (`push` + `notificationclick`, importato dal SW Workbox via `importScripts`), `web/src/core/notifications/push.ts` (permesso, subscribe, registra, disiscrive), interruttore nel pannello Notifiche con stati spiegati (permesso negato, browser senza push, server senza chiavi). 54 test nuovi; `bun run build:web` verde (`dist/sw.js` con l'import). Resta fuori dai test un invio a un push service reale (serve HTTPS + browser).
