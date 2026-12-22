# Ticket 225 — Caricamenti del client: markdown senza flash grezzo, preload dei widget

Repo: la tua cwd è il worktree del gruppo `shell-225` (branch `activity/shell-225-…`, base `master` con mappa 11 e ticket 224-225). Bun 1.4.5 nel PATH. Se manca `node_modules`: `bun install --frozen-lockfile`.

Leggi per intero il ticket: `.scratch/wayfinder/tickets/225-caricamenti-client-markdown-widget.md` — è la specifica (Question, Material, Acceptance, Risks). Rileggi anche `web/src/core/widgets/AssistantBody.tsx`, `widgets/WidgetRenderer.tsx`, `widgets/OpenUIRenderer.tsx`, `core/markdown/Markdown.tsx`, `web/src/main.tsx`, `web/src/core/chat/ChatWorkspace.tsx` (dove monta `AssistantBody`), `web/vite.config.ts` (`workbox.globIgnores`, `build`).

## Obiettivo

Alla prima risposta di una sessione si vede il markdown **grezzo** per ~mezzo secondo (lazy chunk `Markdown` + il suo CSS/KaTeX, con fallback `whitespace-pre-wrap`), e il primo widget aspetta il download del chunk `OpenUIRenderer` (~2,1 MB). Implementa il ticket:

1. **Preload del chunk Markdown** dopo il primo paint (idle) o all'apertura di una chat: una funzione (`web/src/core/markdown/preload.ts` o in `Markdown.tsx` — separa per non creare cicli) che fa `import("./Markdown")`, **idempotente**, con guardia per ambienti senza `requestIdleCallback`/`window`; chiamata da `main.tsx` o `App.tsx` (in `requestIdleCallback` con fallback `setTimeout`, dopo il primo render). Niente nuovo chunk eager: il modulo Markdown deve restare dietro `import()` dinamico.
2. **Fallback senza testo grezzo**: in `AssistantBody.tsx` (`MarkdownPart`) il fallback del `Suspense` non è più `<div className="whitespace-pre-wrap">{value}</div>` ma uno `Skeleton` con la stessa forma/misura (righe `h-3.5`/`h-4`, dentro la colonna di lettura). Se decidi di tenere il grezzo per i soli blocchi di codice, documentalo in un commento; altrimenti vale per tutto. Aggiorna/o aggiungi il test che dimostra che il fallback non contiene il testo grezzo.
3. **Preload dei widget solo quando serve**: `OpenUIRenderer` va preloadato all'apertura di una chat il cui agente dichiara la capability `ui` (guarda come la chat/il registry conosce le capability dell'agente: `core/registry`, `registry/types`, `capabilities.ui` — cerca come si legge la capability di un agente; se non hai un dato pulito a portata, esponi una funzione pura tipo `shouldPreloadWidgets(agent)` e chiamala dal punto più vicino che ha già quell'informazione) oppure quando `splitFences`/`hasWidget` vede la prima fence `openui-lang` in streaming — scegli il punto minimo e sicuro, **non** in `App`/`main` per tutti. Il fallback del `lazy` in `WidgetRenderer` deve mostrare la label coerente con `WidgetSkeleton` (stato «preparazione») invece dello scheletro muto.
4. Non rimettere `OpenUIRenderer` nel precache (`globIgnores` resta), non caricare widget per chat senza capability `ui`.

## TDD — seam concordati

Lavora test-first su:
- funzione di preload markdown: chiamata una volta sola (idempotente), nessun throw in happy-dom senza `requestIdleCallback`, non tocca `document` in modo inatteso;
- `MarkdownPart`/`AssistantBody`: il fallback non contiene il testo grezzo (test esistente in `web/src/core/chat/__tests__/` o `web/src/core/markdown/__tests__/`, guarda `chatEmptyAndLoading.test.tsx` e simili);
- gating dei widget: `shouldPreloadWidgets` true/false secondo la capability `ui` (test puro).

Durante: test mirati `bun test <file>` e `bun run --cwd web typecheck`. Alla fine la suite completa.

## Vincoli

- Non toccare `server/**`, `web/src/core/pwa/**`, `web/src/core/notifications/**`, `.scratch/wayfinder/tickets/224-…` (un altro worker sta facendo il ticket 224 in parallelo).
- Non modificare `web/vite.config.ts` se puoi evitarlo (in particolare `globIgnores` e `registerType` restano); niente dipendenze nuove.
- `web/src/core/i18n/strings.it.ts`: usa chiavi esistenti (`widget.preparing` c'è); se aggiungi una chiave, mettila in fondo e dillo nel report.
- Niente deploy, niente docker/ssh.
- Commit nel worktree (branch corrente), messaggi convenzionali (`perf(web): …`, `fix(web): …`).
- Non modificare `.scratch/wayfinder/map-11-guscio-web.md`: lo aggiorna il coordinatore dopo l'integrazione.
- Chiudi il ticket: in `.scratch/wayfinder/tickets/225-caricamenti-client-markdown-widget.md` metti `status: closed`, `closed: 2026-12-22` e aggiungi `## Resolution` con l'hash del commit, il riassunto e l'esito delle verifiche (dichiara cosa non hai potuto verificare a schermo su telefono).

## Verifica (prima di `slaves done`)

```bash
bun install --frozen-lockfile        # solo se manca node_modules
bun run typecheck
bun test <file mirati>               # durante
bun test                             # TUTTA la suite, una volta
bun run build:web
ls -la web/dist/assets | grep -i -E "Markdown|OpenUIRenderer"
```

Poi fai la **code review** del tuo diff: leggi `C:\Users\gabri\.agents\skills\code-review\SKILL.md` e applicala sui cambi rispetto a `master` (asse Standards + asse Spec del ticket); sistemi i rilievi, ri-esegui i test toccati e riporta l'esito nel report.

## Report (`slaves done`)

`--outcome succeeded|failed`, `--files <paths>`, corpo: hash del commit, cosa hai cambiato per punto (1-4), esito test (numeri), esito build, esito code review, cosa resta da verificare a schermo (390×844) e ogni dubbio. Per domande: `slaves ask --run <runId>` e fermati.
