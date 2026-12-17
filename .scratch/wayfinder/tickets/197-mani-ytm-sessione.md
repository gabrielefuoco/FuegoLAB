---
id: 197
title: "Le mani: il plugin chiama il CLI `ytm` (subprocess, serializzato) e la sessione si carica con il login in WebView (come BitChord)"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [196]
milestone: M12
created: 2026-12-16
closed: 2026-12-17
---

## Question

Deciso nel grilling del 2026-12-16 (mappa 6): **tutto sul server** e **il plugin chiama il CLI
`ytm`** (subprocess) — l'agente vede solo i tool, il sandbox e bash non entrano.

**La sessione — come fanno i client open source (riedito il 2026-12-17, guardando BitChord).**
BitChord (Android e, dal #691, desktop con WebView JavaFX) **apre la vera pagina di login Google in
una WebView interna**: `https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&prompt=select_account&continue=https%3A%2F%2Fmusic.youtube.com%2F`;
aspetta che la pagina torni su `music.youtube.com`; legge il **cookie jar della WebView** (deve
contenere `__Secure-3PAPISID`), interroga la pagina viva con una sonda JS su `ytcfg`
(`LOGGED_IN`, `DELEGATED_SESSION_ID`/`DATASYNC_ID`, `SESSION_INDEX`, `VISITOR_DATA`,
`INNERTUBE_CLIENT_VERSION`) e costruisce `authorization: SAPISIDHASH …`. Non tocca il browser
dell'utente e non riavvia niente. (OAuth device-code: scartato — rotto a monte da nov 2024 e
servirebbe un progetto Cloud con OAuth client.)

FuegoLAB non è un'app nativa: la «WebView» è un **helper locale** sul PC dell'utente (stessa URL di
login, stesso cookie jar, stessa sonda):

- **`bun run ytm-login -- --instance <nome|id> [--url <server>] [--token <tok>]`** (script nel
  repo, es. `scripts/ytm-login.ts`, con `playwright` già nel repo; Chrome/Edge/Chromium con
  **profilo temporaneo**, finestra visibile, `headless: false`): l'utente fa il login Google (2FA e
  passkey funzionano, è la pagina vera); quando l'URL è su `music.youtube.com` e il cookie jar ha
  `__Secure-3PAPISID`, lo script legge i cookie (`context.cookies()`), **tiene solo i domini
  `youtube.com`/`music.youtube.com`** (mai `.google.com`), esegue la sonda `ytcfg` nella pagina,
  calcola `SAPISIDHASH`, chiude il browser e **cancella il profilo temporaneo**;
- poi consegna la sessione al server via API dell'utente:
  `PUT /api/v1/instances/:id/secrets/session` (segreti d'istanza, 208) con
  `{ cookie, authorization, "x-goog-authuser": "0", origin, dataSyncId?, authUser?, visitorData?, clientVersion?, capturedAt }`.
  Solo il titolare (è il segreto dell'istanza). Niente copia-incolla di header a mano; un
  `--manual` (incolli il file) resta come ripiego per ambienti senza browser.
- **Lato server**: il wrapper `ytm` materializza `browser.json` dal segreto in una cartella
  **privata e fuori dal workspace** (es. `<DATA>/private/media/<instanceId>/`, 0600, mai stampata
  né nei log né negli errori) e lo passa al CLI. Per più istanze e per isolare i dati, il CLI va
  **pinned/vendorizzato** nel plugin (`plugins/media/server/ytm/…`) con un override minimo di
  `DATA_DIR` (env) e il pacing intatto; in alternativa un `YTM_DATA_DIR` per istanza.
- **La sessione è dell'istanza**: in un'istanza condivisa tutti i membri la usano (le scritture
  vanno sull'account YouTube del titolare) con un avviso quando si aggiunge un membro a un'istanza
  Media. Stato con `ytm doctor` (viva / morta: `yt_li`). Sessione morta → **errore chiaro, si
  ferma**: non si ripara da sola; si rifà con lo stesso helper.
- Pannello/impostazioni: il titolare vede stato (viva/morta, data) e il comando da lanciare per
  rinnovarla (il segreto non si mostra mai, il valore non torna al client).

**Il resto del ticket (invariato)**:

- Wrapper del CLI (`bin/ytm.py` + `bin/ytmlib/`): una funzione per ogni comando che serve
  (`doctor`, `search`, `library`, `history`, `playlist list|show`, `like`, `unlike`,
  `playlist create|add|remove-items|edit|delete`), invocati con `--json` dove c'è. Si parsa lo
  stdout; i **codici di uscita** sono il contratto: `0` ok, `1` sessione morta, `2` errore d'uso,
  `3` rate limit / gating anti-bot → errori tipizzati verso i tool.
- **Serializzazione**: le chiamate a `ytm` non sono concorrenti (le chiamate parallele a InnerTube
  danno 429 immediati) — una coda/mutex attorno al processo; le scritture più lente (pacing dentro
  il CLI, `bin/ytmlib/config.py`).
- **Installazione**: python + `uv` (PEP 723) + il codice di `ytm` (la skill) + `yt-dlp` — dove
  (immagine del server? host del mate?) e come si aggiorna: decidere e documentare nel README.
- Niente tool che esponga `auth` o la porta di debug; output ASCII.
- Test: un finto `ytm` (script) che risponde coi codici 0/1/2/3 — il wrapper mappa gli errori bene,
  serializza le chiamate, non stampa mai la sessione; per l'helper: funzioni pure (cookie header
  solo `youtube.com`, `SAPISIDHASH`, payload del segreto) + il resto con browser finto/se skip live.

## Material

- `C:/Users/gabri/.agents/skills/youtube-music/` — `bin/ytm.py`, `bin/ytmlib/` (`client.py`,
  `cmds_*.py`, `config.py` pacing, `out.py` ASCII, `errors.py`), `SKILL.md` (regole, tabella `yt_li`)
- `https://github.com/kushagrasinghx/BitChord` — `app/src/main/java/com/music/bitchord/auth/YtMusicLoginScreen.kt`
  (URL di login, sonda `ytcfg`, cookie jar, `hasApiSid`) e `desktopApp/.../DesktopWebSignIn.kt` (PR #691)
- `plugins/media/server/` (da 196), i tool dell'agente `video` (`videoTools.ts`, 199)
- `server/src/core/secrets/**` (208: `instance_secrets`, `getSecret`), `server/src/core/process/` o
  `sandbox/` — come si lancia un processo sul server, `playwright` nel `package.json` di radice
- `tickets/210` — `fuego --instance`, `GET /api/v1/instances?app=`

## Acceptance / Done when

- Il wrapper esegue i comandi con `--json`, mappa 0/1/2/3 in esiti tipizzati, serializza (due
  chiamate parallele non partono insieme: test con un finto CLI che lo verifica), e non fa mai
  uscire la sessione in log/errori.
- La sessione si carica con l'helper (`ytm-login`, login in WebView/Chrome temporaneo → segreto
  `session` dell'istanza) e `doctor` ne dice lo stato; con sessione morta un tool risponde
  «sessione morta» e non tenta nulla.
- Installazione documentata e riproducibile; `bun run typecheck && bun test` verdi.

## Risks

- Se `ytm` gira nel container del server, `.data` e la sessione vanno su un volume persistente; se
  gira sull'host, il server deve poterlo lanciare (utente, permessi, path).
- 3200 righe di CLI esterno: la versione va fissata (pin nel plugin) e il wrapper testato coi
  codici, non coi testi.
- L'helper Playwright dipende da un Chrome/Chromium sul PC dell'utente: se manca, `--manual` resta
  il ripiego; il login Google dentro un browser pilotato può mostrare avvisi («browser non
  sicuro») — BitChord lo fa con una WebView nativa, non con un browser automatizzato: da provare
  dal vivo appena c'è l'helper.

## Resolution

Risolto il 2026-12-17 (slave pi, commit `24c81fc`): CLI `ytm` **vendorizzato/pinnato** in `plugins/media/server/ytm/` (unico override `YTM_DATA_DIR` in `config.py`, `PIN.json`, pacing intatto); wrapper `createYtm` **serializzato** (coda globale), timeout, codici 0/1/2/3 in errori tipizzati, `browser.json` materializzato dal segreto `session` in `<DATA>/private/media/<instanceId>/` (0600, fuori dal workspace) con redazione di cookie/header/path in log ed errori; segreto `session` dichiarato dal plugin + rotta `GET /api/media/ytm/status` (solo titolare: viva/morta/assente + data + comando, mai il valore); pannello web `SessionPanel`. **Helper `scripts/ytm-login.ts`** (playwright, Chromium/Chrome/Edge con profilo temporaneo): stessa URL di BitChord (`accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&prompt=select_account&continue=…music.youtube.com`), attende `music.youtube.com` + `__Secure-3PAPISID`, legge i cookie **solo youtube.com/music.youtube.com**, sonda `ytcfg`, calcola `SAPISIDHASH`, fa `PUT /api/v1/instances/:id/secrets/session` e cancella il profilo; ripiego `--manual`. Test con finto `ytm` (codici, serializzazione, niente sessione in uscita) + unità helper; README aggiornato.
