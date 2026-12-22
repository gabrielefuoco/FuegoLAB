# Ticket 224 — Aggiornamento PWA su mobile (Cache-Control, updateViaCache, race updatefound)

Repo: la tua cwd è il worktree del gruppo `shell-224` (branch `activity/shell-224-…`, base `master` con mappa 11 e ticket 224-225). Bun 1.4.5 nel PATH. Se manca `node_modules`: `bun install --frozen-lockfile`.

Leggi per intero il ticket: `.scratch/wayfinder/tickets/224-aggiornamento-pwa-mobile.md` — è la specifica (Question, Material, Acceptance, Risks). Rileggi anche i commenti in `web/vite.config.ts` (VitePWA), `web/src/core/pwa/useAppUpdate.ts`, `web/src/core/pwa/UpdateBanner.tsx`, `server/src/core/core.ts` (`mountStatic` + fallback `app.get("*")`), `web/src/core/notifications/push.ts` (`ensureRegistration`).

## Obiettivo

Su mobile, dopo un deploy, la PWA installata serve la versione vecchia finché non si cancellano i dati. Implementa i fix del ticket:

1. **Header di cache espliciti nel server** (`server/src/core/core.ts`):
   - `/sw.js`, `/index.html`, `/manifest.webmanifest`, `/push-sw.js` (e la risposta HTML del fallback SPA `app.get("*")`) → `Cache-Control: no-cache` (non `no-store`: ETag/304 restano);
   - `/assets/*` (file con hash in `web/dist/assets`) → `Cache-Control: public, max-age=31536000, immutable`;
   - `/api/*` invariato (non toccare il routing API).
   Fai attenzione all'ordine: `/sw.js` deve servire il file statico, non l'HTML del fallback. Non introdurre dipendenze.
2. **`updateViaCache: "none"`**: in `useAppUpdate.ts` (`navigator.serviceWorker.register(SW_URL, { scope: "/", updateViaCache: "none" })`) e in `push.ts` (`ensureRegistration` quando registra `/sw.js`).
3. **Niente race su `updatefound`**: dopo `register()` guarda anche `registration.installing` (aggancia `statechange` → `installed`), oltre a `waiting` e `updatefound`; `registration.update()` anche su `pageshow`/`focus`, oltre a `visibilitychange` (valuta anche un timer leggero solo mentre `document.visibilityState === "visible"`, con cleanup).
4. Restano `registerType: "prompt"` + `streamGate` (mai `autoUpdate`, nessun reload se c'è uno stream attivo; «Ricarica» manda `SKIP_WAITING` e `controllerchange` ricarica una volta sola).

## TDD — seam concordati

Lavora test-first su questi due confini:
- **Server**: un test in `server/src/core/__tests__/` che monta il core (o l'app Hono come fanno i test esistenti della cartella — studia come creano il core con `publicDir` temporaneo) con un `publicDir` finto contenente `index.html`, `sw.js`, `manifest.webmanifest`, `push-sw.js`, `assets/app-abc123.js` e verifica: `Cache-Control: no-cache` su `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest`, `/push-sw.js`; `public, max-age=31536000, immutable` su `/assets/app-abc123.js`; `/api/...` non toccato.
- **Client**: in `web/src/core/pwa/__tests__/` (happy-dom, guarda i test esistenti): `register` chiamato con `updateViaCache: "none"`; caso di `updatefound` emesso prima che il `.then()` di `register` risolva (worker in `installing`, poi `statechange` → `installed`) → il banner compare (`needRefresh` true); `waiting` già presente al resolve → banner; niente banner se `controller` assente (prima installazione).

Prima di ogni passo: `bun run --cwd web typecheck` o `bun run typecheck`; test mirati con `bun test <file>`; alla fine la suite completa.

## Vincoli

- Non toccare `web/src/core/markdown/**`, `web/src/core/widgets/**`, `web/src/main.tsx`, `web/src/App.tsx`, `DESIGN.md`, `web/vite.config.ts` (un altro worker sta facendo il ticket 225 in parallelo; se davvero ti serve una riga in vite.config, motivala nel report ma evita).
- Non toccare `web/src/core/i18n/strings.it.ts` se non strettamente necessario (se aggiungi chiavi, mettile in fondo e dillo nel report).
- Niente deploy, niente docker/ssh, niente nuove dipendenze.
- Commit nel worktree (branch corrente), messaggi convenzionali (`fix(pwa): …`, `fix(server): …`).
- Non modificare `.scratch/wayfinder/map-11-guscio-web.md`: lo aggiorna il coordinatore dopo l'integrazione.
- Chiudi il ticket: in `.scratch/wayfinder/tickets/224-aggiornamento-pwa-mobile.md` metti `status: closed`, `closed: 2026-12-22` e aggiungi `## Resolution` con l'hash del commit e il riassunto di cosa hai fatto e di come hai verificato (compreso il limite della verifica manuale su telefono: dillo esplicitamente).

## Verifica (prima di `slaves done`)

```bash
bun install --frozen-lockfile        # solo se manca node_modules
bun run typecheck
bun test server/src/core/__tests__/<il tuo file>   # mirato, durante
bun test web/src/core/pwa                          # mirato, durante
bun test                                           # TUTTA la suite, una volta
bun run build:web
grep -c "SKIP_WAITING" web/dist/sw.js               # deve essere ≥1
grep -c "push-sw.js" web/dist/sw.js                 # deve essere ≥1
```

Poi fai la **code review** del tuo diff: leggi `C:\Users\gabri\.agents\skills\code-review\SKILL.md` e applicala sui cambi rispetto a `master` (asse Standards + asse Spec del ticket); sistemi i rilievi, ri-esegui i test toccati e riporta l'esito nel report.

## Report (`slaves done`)

`--outcome succeeded|failed`, `--files <paths>`, corpo: hash del commit, cosa hai cambiato per punto (1-4), esito test (numeri), esito build, esito code review, cosa resta da verificare a mano (telefono reale) e ogni dubbio. Per domande: `slaves ask --run <runId>` e fermati.
