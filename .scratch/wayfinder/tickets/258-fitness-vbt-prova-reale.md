---
id: 258
title: "Fitness VBT: prova reale in palestra senza PC (AirPods + telefono, PWA)"
label: wayfinder:research
status: open
assignee: null
blocked_by: [257]
milestone: M20
created: 2026-12-27
closed: null
---

## Question

Verificare sul campo, senza PC, il flusso completo deciso: allenamento attivo nella PWA,
`Misura` accanto a `Serie fatta`, aggancio AirPods, frequenza, countdown + beep + `VAI`,
conteggio live, `Termina` con coda, referto con note/ROM/velocità, correzione sistema/utente e
serie salvata collegata alla misura. Raccogliere numeri e problemi reali per chiudere l’MVP.

Serve Gabri in palestra; il ticket può essere preso quando il deploy 257 è pronto. Rete:
online-only (dati mobili/Tailscale verso il mate).

## Material

- Ticket 253–257 chiusi; prototipo B:
  `C:\Users\gabri\APP\airpods-vbt\.scratch\proto-fuegolab-vbt\index.html`.
- Telefono con `airpods-bridge` v16+ installata e servizio attivo, AirPods cariche e collegate,
  PWA FuegoLAB aperta con login; profilo fitness con `heightCm` compilato; sessione di
  allenamento con esercizio mappato (es. Military Press Bilanciere → `overhead_press`, o
  Chest Press Macchina → `chest_press`) e carico/RPE da piano.
- Accesso SSH al mate per verificare log/DB/CSV (senza intervento sul telefono in palestra se non
  il flusso utente).

## Cosa fare

1. **Preparazione**: avviare la sessione attiva nella PWA (dal piano di allenamento), verificare
   che `Misura` sia attivo accanto a `Serie fatta`; controllare che il bridge sul telefono sia
   online (foreground service/notifica) e le AirPods collegate; niente PC in palestra.
2. **Prima serie**: toccare `Misura`; seguire aggancio (righe `Telefono pronto`, `AirPods
   collegate`, `Cerco il movimento…`); muovere le AirPods come necessario; verificare frequenza
   mostrata (attesa ~120–180 Hz in movimento, 0/attesa se ferme); sentire beep/countdown e
   partire al `VAI`; fare le rep reali; `Termina serie`; attendere coda/referto.
3. **Referto e correzione**: annotare rep rilevate dal sistema, RPE base (e personale se
   presente), ROM, MCV/VL, note; correggere se il sistema sbaglia almeno una reps o un RPE (es.
   sistema 10 → utente 9 oppure RPE sistema 9 → utente 8) e verificare che compaia la frase di
   conservazione di entrambi; `Registra serie`.
4. **Seconda/terza serie**: ripetere almeno altre 1–2 serie (anche su un secondo esercizio
   mappato se il piano lo prevede), verificando che il ledger aggiorni la riga con il riassunto
   VBT e che il recupero parta come prima; una serie senza `Misura` (`Serie fatta`) per
   controllare la non-regressione.
5. **Controlli lato mate**: verificare che per ogni capture ci sia il CSV in `data/vbt/`,
   `vbt_captures`/`vbt_analyses` popolati, `workout_sets.vbt_capture_id` collegato, nessun
   errore nei log; confrontare per almeno una serie il conteggio/ROM/VL del referto con
   `vbt analyze` sul CSV archiviato (stesso exercise/height/load); controllare che l’eventuale
   correzione utente NON abbia modificato l’analisi di sistema.
6. **Evidenze**: riportare numeri (capture id, serie, reps sistema/utente, RPE base/personale/
   utente, ROM, MCV, VL, Hz, tempi handshake/coda/analisi, esito), eventuali screenshot e
   problemi. Se emerge un bug bloccante, aprire ticket dedicato con log/CSV (non allargare questo
   ticket in implementazione).

## Acceptance / Done when

- Almeno **2 serie reali** complete in palestra senza PC, con `Misura`, beep/VAI, live,
  `Termina`, referto, registrazione e almeno una correzione sistema/utente verificata.
- Una serie normale (`Serie fatta`) continua a funzionare.
- CSV archiviati e righe DB collegate verificati; analisi di sistema invariata dopo correzione.
- Report nel ticket con: come è andata, numeri sopra, tempi, problemi trovati, eventuali ticket
  aperti. Se il CSV è una misura nuova del modulo VBT, copiarlo/registrarlo anche in
  `airpods-vbt` secondo `AGENTS.md` (nome `YYYY-MM-DD_<esercizio>_<reps>.csv` + `docs/DATA.md`).
- Nessuna modifica di codice in questo ticket (solo verifica e report).

## Risks

- Telefono in tasca/PWA in background: il server deve chiudere coda/timeout; verificare che al
  ritorno in foreground la PWA si riallinei (se il tempo reale lo rende difficile, annotare il
  comportamento come problema).
- AirPods ferme fuori orecchio → flusso congelato/Hz 0: verificare che il messaggio “muovi le
  AirPods” sia chiaro e che il beep non parta a vuoto.
- Segnale/rete in palestra: se la rete manca, fermarsi e riportare (nessuna modalità offline).
- Rischio di confondere un problema di prodotto con un problema di hardware/batteria/stack
  AirPods: annotare stato e versione app bridge (`/status`) per ogni prova.
