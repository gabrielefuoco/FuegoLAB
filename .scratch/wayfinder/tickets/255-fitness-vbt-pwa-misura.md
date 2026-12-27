---
id: 255
title: "Fitness VBT: schermata Misura B in Allenamento (countdown VAI, live, referto, correzione)"
label: wayfinder:task
status: closed
assignee: agy
blocked_by: [242, 254]
milestone: M20
created: 2026-12-27
closed: 2026-12-27
---

## Question

Portare in produzione la schermata **B** approvata: in `LiveWorkoutView`, accanto a `Serie
fatta`, un pulsante `Misura` apre la schermata a schermo pieno dentro il pannello Palestra;
aggancio, frequenza, rep live, countdown/beep + marker `VAI`, `Termina` con coda, referto con
note/ROM/velocità, correzione reps/RPE, registrazione della serie con misura collegata.

Decisioni: countdown+beep automatico dopo i primi blocchi stabili; `Misura` solo con profilo
VBT + altezza + bridge online; nessun badge/metadato interno; superfici piatte, token e ruoli
`DESIGN.md`; sistema/utente entrambi conservati.

## Material

- Prototipo B approvato:
  `C:\Users\gabri\APP\airpods-vbt\.scratch\proto-fuegolab-vbt\index.html` (solo B; scorrere
  `?scenario=connect|live|tail|result|saved`).
- `plugins/fitness/web/components/LiveWorkoutView.tsx` (`handleLogSet`, draft `values`,
  rest timer, `invalidateWorkout`), `plugins/fitness/web/fitnessApi.ts`,
  `plugins/fitness/web/fitnessDraftContext.ts`, `fitnessUtils.ts`,
  `plugins/fitness/web/components/WorkoutHistoryView.tsx`.
- `web/src/core/i18n/strings.it.ts` (tutte le stringhe; niente italiano hardcoded nei JSX),
  `web/src/core/ui/*` (`Button`, `Stepper`, icone lineari), `DESIGN.md` (D1–D20, igiene dati,
  anti-pattern), `web/src/core/theme/tokens.css`.
- Rotte ticket 254: `GET /api/fitness/vbt/status`, `POST /captures`, `GET /captures/:id`,
  `POST /captures/:id/start`, `POST /captures/:id/terminate`, `POST /captures/:id/cancel`,
  `POST /workouts/:id/sets` con `vbtCaptureId`.
- Ticket 242: passa `?instance=` attivo in tutte le chiamate fitness.

## Cosa fare

### 1. Pulsante `Misura` in `LiveWorkoutView`
- Accanto a `Serie fatta` (riga azioni): pulsante secondario `Misura` con icona lineare AirPods/
  onda, stile `accent-soft`/`accent-ink`, non un secondo accento pieno.
- Visibile/attivo solo se `status` VBT dice `available`: profilo VBT effettivo, `heightCm`,
  bridge online, nessun capture attivo. Se non disponibile: spento con motivo leggibile
  (`Manca il profilo movimento`, `Completa l'altezza nel profilo`, `AirPods non collegati`,
  `Misura già in corso`), senza aprire nulla; click su disabilitato può mostrare toast/nota.
- Il caricamento dello status non deve bloccare la schermata allenamento né generare polling
  continuo: una chiamata quando cambia esercizio/sessione + refresh breve dopo la chiusura di
  una misura.

### 2. `VbtCaptureView` (componente dedicato, schermata B)
Sostituisce temporaneamente il contenuto del pannello Palestra (non l’intera shell desktop;
su telefono occupa il pannello), con:
- **top bar** FuegoLAB: back (annulla/chiude), titolo stato; a destra solo `NNN Hz` con pallino
  verde quando live;
- **connect/connecting**: 3 righe piatte (`Telefono pronto`, `AirPods collegate`,
  `Cerco il movimento…`) e frase `Muovi le AirPods e tienile in mano: da ferme il sensore si
  ferma.`; pulsante disabilitato `Attendo il segnale…`; niente log/ws/block conteggi.
- **ready / countdown + beep**: quando il server passa `ready`, la UI mostra `Pronti` e un
  countdown breve (3-2-1, ~1 s) con beep via Web Audio (senza asset/permessi; se AudioContext
  non disponibile procede silenziosamente); allo scadere chiama `POST /captures/:id/start`
  (marker VAI) e passa a `live`. Countdown **automatico** appena il server dice `ready`:
  3-2-1, un tick al secondo con beep (~3 s in tutto; niente tocco "Pronto"), `VAI` all’ultimo.
  Se l’utente preme back durante il countdown annulla.
- **live**: kicker `Serie N`, titolo esercizio in `text-display` serif, `peso · rep target @
  RPE`; conteggio rep grande mono; waveform sobria; frase che il conteggio live è indicativo e
  la fine la decide il segnale; pulsante pieno `Termina serie`; polling `GET /captures/:id`
  (~350 ms) per reps/Hz/fase. Niente badge, gap, blocchi, elapsed o metadati interni.
- **closing/analyzing**: `Chiudo la serie`, countdown/barra coda dal server
  (`codaRemainingS`), testo “Lascio scorrere ancora due secondi…”; pulsante disabilitato
  `Preparo il referto…`. Se `terminate` fallisce: errore italiano + `Riprova` (nuovo tentativo)
  o `Chiudi`.
- **result**: referto piatto:
  intestazione `Referto serie N`, kicker esercizio/peso, titolo `X rep rilevate`, sottotitolo
  che spiega la correzione;
  strip metriche a 4 colonne con hairline (Rep sistema, RPE base + personale se presente, ROM
  medio cm **solo se `romReliable`**, altrimenti `ROM —` senza cm; MCV media m/s + VL %); note
  deterministiche dal server (inclusa la nota sul `romFallback`/`romSource` se ROM non
  affidabile; niente cm nella colonna ROM della tabella per rep se non affidabile);
  sezione `La tua serie`: stepper reps (default = reps sistema) e RPE (**default = stima del
  sistema**, `rpePersonal ?? rpeBase`), con testo `Sistema: X` / `personale Y su N serie`; se
  l’utente lo corregge si salvano **entrambe** le voci (utente in `workout_sets`, sistema nello
  snapshot) e si mostra la frase di conservazione entrambi (nessun badge; niente
  sovrascrittura); tabella per rep (ROM, MCV, Vpeak, mini-barra MCV); `Rifai` (annulla e
  riparte) e `Registra serie` (pieno).
- **saved**: `Registra serie` chiama `logWorkoutSet` con `vbtCaptureId` e i valori utente
  (weightKg dal draft, reps/RPE corretti); al successo chiude la schermata, invalida
  `activeWorkout`/planned/completed/today, riusa il flusso esistente di fine serie (recupero,
  suggerimento prossima serie, eventuale foglio fine sessione), mostra toast
  `Serie N registrata · sistema e utente salvati`.
- **uscita dal referto senza `Registra serie`** (tasto back): conferma esplicita (`Esci senza
  registrare?`) → la cattura resta archiviata (CSV + referto, fase `result`, nessuna serie
  collegata) ed è leggibile/rianalizzabile dall’agente. Se la PWA viene chiusa o uccisa non
  c’è conferma possibile: la cattura resta comunque (la tiene il server). **Le catture non si
  eliminano.**
- **errori**: phase `error`, errore rete/HTTP, capture scaduta: messaggio in italiano con
  `Riprova`/`Chiudi`; nessuno schermo bianco; il polling si ferma su unmount.

### 3. Riga serie salvata e storico
- Nel ledger della serie (e nel dettaglio storico se semplice) mostrare sotto la riga i dati
  VBT dalla `WorkoutSetDto.vbt`: `Misurata con AirPods · MCV … · VL … · ROM …` e, se
  l’utente ha corretto reps/RPE, `Sistema: N rep · RPE x` senza chip/badge. Nessun badge VBT.
- Se la serie non ha VBT, il ledger resta identico a oggi.
- Il referto completo per rep resta nel dettaglio della cattura (non serve una nuova vista
  storico in MVP; l’agente lo legge dal DB).

### 4. Robustezza mobile
- `navigator.wakeLock.request("screen")` durante la schermata di cattura; rilasciare su
  unmount/cancel/saved/result? (tenerlo fino a result/saved; rilasciare su close); riacquisire
  su `visibilitychange` se torna visibile; errori ignorati.
- Polling con cleanup su unmount, niente setState dopo unmount, niente richieste parallele
  accumulate; se la PWA va in background e torna, il GET riallinea alla fase server (se il
  server ha già chiuso la coda/timeout, mostra direttamente il referto).
- Countdown/beep: cleanup del timeout su unmount/cancel; testabile con timer fake.
- Chiamate VBT passano `?instance=` come da ticket 242; se 242 non è chiuso, allineare qui il
  parametro/stato attivo (blocked_by esplicito).

### 5. Test
- Componente `VbtCaptureView`/`LiveWorkoutView` con API mockate: `Misura` disabilitato/motivo;
  click → connecting → ready → countdown → start chiamato → live con reps/Hz; `Termina` →
  closing con coda → result; modifica reps e RPE → testo differenza e payload
  `POST /sets` con `vbtCaptureId` e valori utente corretti; `Rifiuto`/errore rete con retry;
  cleanup timer/polling; ledger con riassunto VBT e sistema utente.
- Test che nessuna chiamata diretta a bridge/analyzer parta dal browser (solo `/api/fitness/*`).
- `bun run typecheck`, `bun test plugins/fitness`, `bun run ui:check` (o equivalente),
  `bun run build:web` verdi; verifica visiva 390 e 1440 chiaro/scuro.
- Rispetto `DESIGN.md`: niente colori arbitrari, ruoli tipografici della scala, raggi 2/4/5/8,
  niente card dentro card, un solo accento pieno nella schermata, stringhe in `strings.it.ts`.

## Acceptance / Done when

1. Flusso completo dalla UI: misura, countdown+beep, marker, live, termina con coda, referto,
   correzione, registra; la serie salvata ha `vbtCaptureId` e il riepilogo VBT.
2. `Misura` non appare/abilitato senza profilo, altezza o bridge; motivi chiari; nessuna
   regressione sul `Serie fatta` esistente.
3. Test componente/UI sopra verdi; typecheck/build/ui check verdi; nessuna stringa italiana
   hardcoded nei nuovi JSX.
4. Riga salvata senza badge; stile allineato al prototipo B e a `DESIGN.md`.
5. Nessuna modifica al server in questo ticket (solo web/API client/stringhe).

## Risks

- Timer del browser su Android/PWA: il countdown non deve dipendere da un timer server; lo stato
  autorevole resta il GET (se arriva `closing/result` dal server, la UI si allinea).
- Web Audio bloccato o non disponibile: il flusso deve funzionare silenziosamente.
- Non duplicare `handleLogSet`: riusare la stessa logica/invalidazioni/recupero per non divergere
  dal flusso `Serie fatta`.
- `blocked_by 242`: senza il client per `?instance=`, in multi-istanza la misura finirebbe
  sulla Palestra di default; allineare al contesto attivo.

## Resolution

Chiuso il 2026-12-27. `VbtCaptureView.tsx` (schermata B dentro il pannello Palestra, top bar con
back e Hz, connecting/ready/live/closing/analyzing/result/error, countdown automatico 3-2-1
con beep Web Audio, waveform sobria, referto piatto con strip 4 colonne e tabella per rep,
correzione reps/RPE con `rpePersonal ?? rpeBase` di default e conservazione di entrambi,
conferma all'uscita senza registrare, errori con Riprova, Wake Lock + `visibilitychange`,
polling ~350 ms con cleanup), `vbtFormat.ts` (formattazione italiana e mapping motivi),
`vbtCapture.test.tsx` (9 test con API mockate). `LiveWorkoutView`: pulsante secondario
`Misura` con motivo leggibile quando spento, una chiamata di status per esercizio/sessione,
riuso di `handleLogSet` con `{reps, rpe, vbtCaptureId}`, riga ledger piatta; `WorkoutHistoryView`
mostra lo stesso riassunto. Chiavi query `vbtStatus`/`vbtCapture` per istanza in
`web/src/core/data/keys.ts`; stringhe in `strings.it.ts` (blocco `fitnessVbt`); keyframes
waveform in `tokens.css` (rispetta reduced-motion). Verifica: typecheck 0,
`bun test plugins/fitness web/src/core/theme/__tests__/staticRules.test.ts` 146 pass,
`build:web` verde. Non fatto: verifica visiva in browser e `ui:check` (server dev spenti in
questo ambiente); ripristino della schermata B dopo un reload completo della PWA (fuori scope).
