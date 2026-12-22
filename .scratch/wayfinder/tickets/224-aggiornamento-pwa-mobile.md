---
id: 224
title: "Aggiornamento PWA su mobile dopo un deploy: Cache-Control, updateViaCache e controllo aggiornamenti affidabile"
label: wayfinder:task
status: closed
assignee: null
blocked_by: []
milestone: M17
created: 2026-12-22
closed: 2026-12-22
---

## Question

Su mobile, dopo un deploy, la PWA installata continua a servire la versione vecchia finché non si
cancellano i dati dell'app. Il meccanismo di aggiornamento esiste (`vite-plugin-pwa` con
`registerType: "prompt"`, `useAppUpdate.ts`, `UpdateBanner`, `SKIP_WAITING` gestito in `sw.js`), ma
non si accorge dell'aggiornamento su telefono.

Cause individuate nel codice:
- `server/src/core/core.ts` (`mountStatic` + fallback `app.get("*")`) non manda **nessun**
  `Cache-Control`: il browser applica la cache euristica a `index.html` e `sw.js`. Su mobile
  (Safari/iOS standalone, Chrome Android) `sw.js` può essere riletto dalla cache HTTP → il worker
  nuovo non viene mai scaricato e il vecchio precache serve all'infinito la vecchia `index.html`.
- `web/src/core/pwa/useAppUpdate.ts` registra `/sw.js` senza `updateViaCache: "none"`; chiama
  `registration.update()` solo a `visibilitychange`; aggancia `updatefound` **dopo** che
  `register()` risolve e guarda `registration.waiting` solo in quel momento (se il worker sta
  ancora installando, l'evento può essere perso per la sessione).
- Anche quando il worker arriva in `waiting`, l'attivazione richiede il tap su «Ricarica»: se il
  banner non compare o viene chiuso, si resta sulla versione vecchia.

Cosa deve succedere: dopo un deploy (web modificato), **al prossimo avvio/ritorno in primo piano**
il banner «nuova versione disponibile» compare da solo su mobile e «Ricarica» porta alla versione
nuova — senza cancellare i dati dell'app, e senza mai ricaricare a metà di un turno in streaming.

## Material

- `server/src/core/core.ts` — `mountStatic` (`serveStatic`), fallback `app.get("*")` che serve
  `index.html` con `c.html(html)`; `/api/*` escluso.
- `web/vite.config.ts` — `VitePWA({ registerType: "prompt", injectRegister: null, workbox: { … } })`;
  `web/dist/sw.js` ascolta già `SKIP_WAITING` (`self.skipWaiting()`).
- `web/src/core/pwa/useAppUpdate.ts`, `UpdateBanner.tsx`, `streamGate.ts` (l'avviso aspetta
  `activeStreamCount === 0`), test in `web/src/core/pwa/__tests__/`.
- `web/src/core/notifications/push.ts` — `ensureRegistration()` registra `/sw.js` come fallback:
  allineare `updateViaCache: "none"` anche lì.
- `Dockerfile` — `COPY --from=web-builder /app/web/dist ./public`.

## Acceptance / Done when

1. **Header di cache espliciti** lato server (testati in Hono, non a occhio):
   - `/sw.js`, `/index.html`, `/manifest.webmanifest`, `/push-sw.js` (e la risposta del fallback
     SPA `app.get("*")`) → `Cache-Control: no-cache` (rivalida sempre con ETag/304, **non**
     `no-store`);
   - `/assets/*` (nomi con hash Vite) → `Cache-Control: public, max-age=31536000, immutable`;
   - `/api/*` invariato.
2. `navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })` in
   `useAppUpdate.ts` (e in `push.ts`), così `sw.js` bypassa la cache HTTP anche su WebKit.
3. **Niente race**: dopo `register()` si guarda anche `registration.installing` (agganciando
   `statechange`), oltre a `waiting` e `updatefound`; `registration.update()` anche su
   `pageshow`/`focus` (oltre a `visibilitychange`), con un timer leggero solo mentre la pagina è in
   primo piano.
4. Resta `prompt` + `streamGate`: mai `autoUpdate`, nessun reload automatico se c'è uno stream;
   «Ricarica» manda `SKIP_WAITING` e il reload parte su `controllerchange` una volta sola.
5. Test: un caso che riproduce l'ordine `register` → `installing` → `installed` senza
   `updatefound` perso; test server sugli header (`/sw.js` e `/` → `no-cache`, un `/assets/…` →
   `immutable`). Verifica manuale su telefono: deploy con una modifica visibile → riaprendo la PWA
   (o tornando in primo piano) compare il banner; «Ricarica» mostra la versione nuova; i dati
   dell'app non si cancellano.
6. `bun run typecheck`, `bun test`, `bun run build:web` verdi.

## Risks

- `no-store` su `index.html`/`sw.js` è più semplice ma spegne ETag/304: si riscarica a ogni
  apertura. Usare `no-cache`.
- Non mettere `no-cache` su `/assets/*`: i nomi sono già content-hash e `immutable` evita
  rivalidazioni inutili a ogni avvio.
- Ordine delle route: `/sw.js` deve essere servito dal file statico e **non** dal fallback
  `index.html` (se il file manca, il fallback risponde HTML → la registrazione del worker fallisce).
- Il service worker generato da `vite-plugin-pwa` va rigenerato: verificare che in `web/dist/sw.js`
  ci siano ancora il listener `SKIP_WAITING` e l'`importScripts("push-sw.js")` dopo il build.
- Non cambiare `registerType` in `autoUpdate`: ricaricherebbe la pagina a metà di uno stream.

## Resolution

Commit sul branch `activity/shell-224-mxykvmih`:

- `24c9466` — `fix(server)`: Cache-Control espliciti sul guscio statico.
- `77d3180` — `fix(pwa)`: `updateViaCache: "none"`, worker in `installing` seguito fino a
  `installed`, `update()` su `focus`/`pageshow`.
- `f54e7d4` — `fix(server)` (review): ETag/304 sui file del guscio rivalidati, 404 mirato per i
  file statici mancanti.
- `776fa49` — `fix(pwa)` (review): opzioni di registrazione condivise, `watchWorker` senza
  doppioni, timer anche su `focus`/`pageshow`.

Cosa è cambiato:

1. **Server** (`server/src/core/core.ts`, `mountStatic`): `/`, `/index.html`, `/sw.js`,
   `/manifest.webmanifest`, `/push-sw.js` e il fallback SPA → `Cache-Control: no-cache` + `ETag`
   debole (dimensione + mtime) con `304` su `If-None-Match`; `/assets/*` →
   `public, max-age=31536000, immutable`; `/api/*` invariato. `/` e i file del guscio hanno una
   rotta propria registrata prima di `serveStatic` e del fallback, così `/sw.js` è sempre il file
   (o 404). Il fallback SPA salta i file statici davvero (estensioni note o `/assets/`) e non i
   deep-link con un punto. Nessuna dipendenza nuova.
2. **`updateViaCache: "none"`** in `web/src/core/pwa/swRegistration.ts` (`SW_URL`,
   `SW_REGISTER_OPTIONS`), usato da `useAppUpdate.ts` e da `ensureRegistration()` in
   `web/src/core/notifications/push.ts`.
3. **Niente race su `updatefound`** (`useAppUpdate.ts`): dopo `register()` si guardano `waiting`
   e `installing` (con `statechange` → `installed`), poi `updatefound`; un `WeakSet` evita di
   agganciare due volte lo stesso worker. `registration.update()` su `visibilitychange`,
   `focus`, `pageshow` e con un timer leggero (5 min) solo mentre `visibilityState ===
   "visible"`, fermato in background e all'unmount.
4. **`prompt` + `streamGate` invariati**: `vite.config.ts` non toccato, nessun reload automatico,
   «Ricarica» manda `SKIP_WAITING` e `controllerchange` ricarica una volta sola.
5. **Test**: `server/src/core/__tests__/staticCacheHeaders.test.ts` (5 test: header su `/`,
   `/index.html`, `/sw.js`, `/manifest.webmanifest`, `/push-sw.js`, `/assets/*`, ETag/304,
   fallback SPA, `/api/*` intatto, file mancante → 404 non HTML);
   `web/src/core/pwa/__tests__/useAppUpdate.test.tsx` (7 test: `updateViaCache`, race
   `register` → `installing` → `installed`, `waiting` al resolve, prima installazione senza
   banner, `update()` su focus/pageshow/visibilitychange, timer con cleanup, `SKIP_WAITING`).

Verifica:

- `bun run typecheck`: verde (shared, server, web, cli).
- `bun test`: 2117 pass, 8 skip (preesistenti), 0 fail su 257 file.
- `bun run build:web`: verde; `web/dist/sw.js` contiene `SKIP_WAITING` (1) e
  `importScripts("push-sw.js")` (1).
- Code review (assi Standards + Spec, sub-agenti `review224-*`): nessuna violazione dura; i
  rilievi (ETag/304 mancante, timer non avviato su focus/pageshow, scope del fallback sui path
  con punto, opzioni SW duplicate, doppio listener sullo stesso worker) sono stati sistemati nei
  commit `f54e7d4` e `776fa49`.
- **Limite**: la verifica manuale su telefono reale (deploy con una modifica visibile → banner
  compare riaprendo la PWA o tornando in primo piano → «Ricarica» mostra la versione nuova e i
  dati restano) **non è stata fatta**: va eseguita dopo il deploy su iOS standalone e Chrome
  Android. Restano inoltre senza header esplicito `/workbox-<hash>.js` e `/icons/*` (fuori dai
  path chiesti dal ticket).
