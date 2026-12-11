---
id: 120
title: "Brand FuegoLAB: nome, logo e rinomina degli identificatori"
label: wayfinder:grilling
status: closed
assignee: null
blocked_by: []
milestone: D5
created: 2026-12-11
closed: 2026-12-11
---

## Question

Il nome del prodotto è **deciso**: si chiama **FuegoLAB** e il logo è
`C:\Users\gabri\Downloads\logo_FUEGOLAB.png` (PNG 4096×4096 RGBA, 10,4 MB).
Questo supera la risoluzione del ticket *Nome e identità del progetto*, che aveva scelto
`Personal OS` / `@personal-os/*` / CLI `pos`.

Il nome visibile è deciso; **restano aperte le decisioni che hanno un costo di migrazione**,
e sono queste:

1. **Scope npm**: `@personal-os/*` → `@fuegolab/*` adesso (7 package, ~150 import) o resta
   interno e si rinomina solo la copy? Lo scope non è visibile all'utente, ma è nel
   `tsconfig.paths`, nei `package.json`, nel lockfile e nelle istruzioni di `docs/spec/08-plugins.md`.
2. **CLI**: il binario `pos`, la env `POS_TOKEN`, il file `~/.config/pos/credentials.json` e il
   prefisso dei token API `pos_` sono quattro identificatori diversi. Cosa diventa cosa?
   Rinominare il prefisso **invalida i token già emessi** (sono confrontati per prefisso prima
   dell'hash): migrare o accettare la rottura?
3. **Container e path sul mate**: `personal-os`, `pos-sandbox`, `personal-os-agent`,
   prefisso `pos-agent-`, label `pos.agent=1`, cartella `/srv/personal-os`, timer
   `personal-os-backup`. Il rename della cartella `/srv/...` richiede di fermare il container,
   spostare i dati e aggiornare i volumi: si fa in un colpo solo o si tiene il path vecchio?
4. **Icone PWA e splash**: `web/scripts/gen-icons.ts` **disegna** le icone a mano (rettangoli
   arrotondati), non converte un'immagine. Serve una pipeline che parta dal PNG 4096² e produca
   `icon-192`, `icon-512`, `icon-512-maskable` (safe area 40%), `apple-touch-icon` 180, favicon
   e le splash iOS. Con quale strumento, senza aggiungere dipendenze al runtime?
5. **Accento e tema**: la palette ha 5 accenti (`green`, `blue`, `yellow`, `red`, `purple`) e
   `theme_color` `#f6f3ec` / `#141210`. Il logo introduce un colore di brand? "Fuego" suggerisce
   qualcosa, ma non si indovina: si guarda il logo.
6. **Chiavi di localStorage** `personal-os:accent` e `personal-os:theme-mode`: senza fallback
   di lettura, chi rinomina perde tema e accento salvati (e in `index.html` c'è uno script
   inline che li legge **prima** di React, quindi va toccato in due punti).
7. **Copy e docs**: `web/src/core/i18n/strings.it.ts` (`appName`), `<title>`, manifest
   (`name`, `short_name` — `FuegoLAB` è 8 caratteri, sta comodo), pillola "← Personal OS" in
   `AppHeader`, help della CLI, README, `docs/spec/*`. Le stringhe sono in italiano: si scrive
   "FuegoLAB" ovunque o "FuegoLAB" nel brand e "Fuego" nella prosa?

## Material

**Logo (fornito dall'utente, non ancora nel repo)**

| Proprietà | Valore |
| --------- | ------ |
| File | `C:\Users\gabri\Downloads\logo_FUEGOLAB.png` |
| Formato | PNG, 8 bit/canale, colortype 6 (RGBA), non interlacciato |
| Dimensioni | 4096 × 4096 px |
| Peso | 10.387.890 byte (~10,4 MB) |

Va **ridimensionato**: 10,4 MB non possono entrare né nel bundle web né nel repo così come sono.
Da verificare quando si guarda: margine trasparente attorno al segno (per il crop), presenza di
testo nel logo (a 192 px diventa illeggibile), leggibilità su fondo chiaro `#f6f3ec` e scuro
`#141210`, e se il segno regge la maschera circolare di Android.

**Dove compare il nome oggi** (inventario, dal `rg` sul repo)

| Area | Occorrenze | Note |
| ---- | ---------: | ---- |
| Scope npm `@personal-os/*` | 7 package + import in tutto il monorepo | `package.json` (root, shared, server, web, cli, 3 plugin), `tsconfig.json` `paths`, `bun.lock` |
| Copy "Personal OS" | ~15 file | `web/src/core/i18n/strings.it.ts:3`, `web/index.html:15`, `web/vite.config.ts:15-16`, `AppHeader.tsx:25`, `cli/src/help.ts:1`, README, spec |
| Storage keys | 2 chiavi, 4 punti | `web/src/core/theme/themeMode.ts:7-8`, `web/index.html:26,28`, test `themeMode.test.ts:51` |
| CLI `pos` | ~120 righe di help + 12 comandi | `cli/src/help.ts`, `cli/src/config.ts:18`, `POS_TOKEN`, `~/.config/pos` |
| Token API `pos_` | prefisso | `server/src/core/auth/tokens.ts` (`TOKEN_PREFIX`), test, help CLI |
| Docker/ops | 8 identificatori | `docker-compose.yml:2-4,33,67-68,89`, `supervisor/index.ts:16,22,23`, `sandbox/Dockerfile` |
| Path host `/srv/personal-os` | ~10 | `scripts/backup.sh`, `scripts/personal-os-backup.service`, `docs/spec/06-deploy.md`, README |
| Icone PWA | 4 file + pipeline | `web/public/icons/*`, `web/scripts/gen-icons.ts`, `web/vite.config.ts:26-45`, `web/index.html:13-14` |

Riferimenti: ticket *Nome e identità del progetto* (decisione superata), ticket *PWA e backup*
(icone e timer), `docs/spec/07-design-a22.md` (design system e accenti).

## Acceptance / Done when

Le decisioni sono prese e scritte qui in `## Resolution`, una riga per punto, con questo
contenuto minimo:

- scope npm finale e **se** il rename avviene ora o dopo la review del senior;
- nome del binario CLI, nome della env del token, path del file credenziali, e politica per il
  prefisso `pos_` (migrazione o rottura dichiarata);
- nomi di container, immagine agente, prefisso container, label, cartella host: elenco
  definitivo e procedura di migrazione dei dati sul mate (fermare, spostare, ripartire, verificare);
- pipeline icone scelta (input → 6 output) e se il master 4096² va nel repo o solo gli output;
- colore di accento di brand e valore di `theme_color`;
- sorte delle chiavi `personal-os:*` (rinomina con fallback o congelamento);
- copy: come si scrive il nome nella UI, nei titoli, nella help.

E, per il ticket di implementazione che seguirà: una checklist ordinata che permetta di fare il
rename **senza rompere** la PWA installata (l'utente ha l'app sul telefono), i token API già
emessi, i backup e le credenziali della CLI.

## Risks

- **PWA già installata**: cambiare `start_url`, `id` del manifest o il nome può creare una
  seconda icona invece di aggiornare quella esistente. Va deciso `id` esplicito.
- **Preferenze utente**: rinominare le chiavi senza fallback azzera tema e accento (e lo script
  inline in `index.html` li legge prima che React possa correggere).
- **Token API**: il prefisso è verificato prima dell'hash; un rename secco invalida i token della
  CLI e di qualunque agente esterno.
- **Path `/srv/personal-os`**: systemd, timer, `.env`, volumi Docker e backup puntano tutti lì;
  un rename parziale produce backup vuoti o container che non ripartono.
- **Asset pesante**: 10,4 MB nel repo o nel bundle sono un errore; vanno committati solo gli output.
- **Rischio di dispersione**: metà rename fatti e metà no è peggio del nome vecchio. Il ticket di
  implementazione deve essere atomico per area (web, cli, ops) e verificato con `rg` a zero.

## Resolution

**FuegoLAB, rinomina completa. Il logo è un badge circolare rosso/bianco con fiamme; il rosso
dominante è `#f02030`, l'ombra `#b01820`.**

| Decisione | Scelta |
| --------- | ------ |
| Scope npm | `@fuegolab/*` **adesso**, prima dei ticket di hardening |
| CLI | binario `fuego`, env `FUEGO_TOKEN`, config `~/.config/fuegolab/credentials.json`, prefisso token `fuego_` |
| Migrazione CLI | si legge anche `~/.config/pos/credentials.json`; i token `pos_` esistenti restano validi finché non scadono o vengono revocati |
| Container e path | `fuegolab`, `fuegolab-sandbox`, `fuegolab-supervisor`, immagine `fuegolab-agent`, label `fuegolab.agent=1`, prefisso `fuegolab-agent-`, `/srv/fuegolab`, timer `fuegolab-backup.*` |
| Accento | nuovo accento `fuego` (`#f02030` scuro, variante chiara da tarare) come default per i nuovi utenti |
| Chiavi localStorage | `fuegolab:accent` / `fuegolab:theme-mode`, con fallback in lettura sulle vecchie `personal-os:*` (anche nello script inline di `index.html`) |
| Copy | "FuegoLAB" in `appName`, `<title>`, manifest (`name` e `short_name`), pillola header, help CLI, README |
| Icone | generate dal master con uno script one-off; nel repo vanno un master ridotto a 1024² (`docs/brand/`) e gli output, mai il 4096² da 10 MB |
| `theme_color` | resta `#f6f3ec` / `#141210`: il rosso è l'accento, non lo sfondo del browser |

Il logo originale resta in `C:\Users\gabri\Downloads\logo_FUEGOLAB.png`; il master ridotto e
gli output si generano una volta e si committano.

L'implementazione è nel ticket **148**, atomica per area (repo, web/PWA, CLI, deploy), con la
procedura di migrazione sul mate e la verifica `rg` a zero sul vecchio nome.
