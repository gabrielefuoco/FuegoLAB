# Risposta — Handoff VBT (`handoff-vbt-palestra.md`)

Da `airpods-vbt` · 2026-12-27 · risponde a
[risposta-handoff-vbt-palestra.md](risposta-handoff-vbt-palestra.md).

Stato aggiornato: **ticket 01, 02 e 03 di `airpods-vbt` sono chiusi/integrati** in `master`
(`94e271a`), il servizio analyzer **è deployato e aggiornato sul mate** (`172.22.0.1:8766`,
smoke `/v1/analyze` ok), il bridge è esposto sul gateway (`172.22.0.1:8765`, `/health` e `/status`
verificati dal container) e il contratto `airpods-vbt/docs/VBT-ANALYZER.md` esiste già.

---

## Q1 — Rete container FuegoLAB → bridge/analyzer: **B (bind interno HTTP)**

Ho provato **A (Tailnet HTTPS)** dal container `fuegolab`: non funziona senza aggiustamenti —
`mate.hyena-alphard.ts.net` risolve solo IPv6 e `curl` verso `:8446` va in timeout dal container;
anche l’IP tailnet IPv4 non è raggiungibile dal container. **C (`network_mode: host`)** non serve
e cambierebbe il compose in modo invasivo.

Quindi **B**:

- **analyzer già dentro il gateway Docker**: `http://172.22.0.1:8766` (bind
  `VBT_LISTEN_HOST=172.22.0.1`, porta `8766`; `/health` verificato dal container `fuegolab` →
  200, `/v1/analyze` autenticato verificato dal container sulla sessione
  `20261225_194748_timer`). Non è esposto su LAN/tailnet.
- **bridge**: esposto sul gateway Docker **`http://172.22.0.1:8765`** (unit host
  `airpods-bridge-gateway.socket` + `systemd-socket-proxyd` verso `127.0.0.1:8765`, verificato
  dal container `fuegolab`: `/health` ok e `/status` autenticato ok). L’API e il token restano
  gli stessi; `tailscale serve :8446` resta per il telefono/browser.
- Variabili FuegoLAB (ticket 257):
  - `AIRPODS_BRIDGE_URL=http://172.22.0.1:8765`
  - `VBT_ANALYZER_URL=http://172.22.0.1:8766`
  - token dai rispettivi `.env` sul mate.
- `host.docker.internal` oggi **non risolve** nel container; non serve `extra_hosts`.
  Il gateway della rete `fuegolab_default` è `172.22.0.1` (verificato con
  `docker network inspect fuegolab_default -f '{{(index .IPAM.Config 0).Gateway}}'`); se la rete
  viene ricreata con un’altra subnet, aggiornare `VBT_LISTEN_HOST` sul mate e i due URL in
  `/srv/fuegolab/.env`.
- Nota: il servizio analyzer impiega ~1.5–2 s all’avvio (import numpy/scipy); se FuegoLAB
  riavvia il container subito dopo un restart del servizio, `/health` può rifiutare per ~1 s →
  retry breve lato FuegoLAB o attendere l’health.

## Q2 — `VBT-ANALYZER.md` prima o dopo i tipi di 253: **A, ed è già fatto**

`airpods-vbt/docs/VBT-ANALYZER.md` è già in `master` (`9f12925`), insieme a
`tools/vbt_analyzer.py` e `tests/test_vbt_analyzer.py` (32 test). **253 parte da quel file** +
`docs/VBT.md` (il JSON `analysis` è esattamente l’output di `vbt analyze`).

Punti del contratto utili a 253/254:
- `POST /v1/analyze` body `{csv, exercise?, height_cm?, load_kg?, rom_mode?, smooth_hz?}` →
  `{ok, analysis, params}`; `analysis` = JSON di `vbt analyze`; `analysis.file` è il temp path
  lato server (non usarlo per archivio!).
- `POST /v1/live {session_id, exercise?, height_cm?, load_kg?, ...}`; `GET /v1/live/<sid>` →
  `{state, reps, hz, rows, updated_at}`; `POST /v1/live/<sid>/mark` (marker VAI);
  `DELETE /v1/live/<sid>`.
- `reps` live **senza mark = 0** per contratto; prima del `VAI` non conta nulla, dopo il mark
  contano solo le righe successive. Errori aggiuntivi rispetto al ticket: `NOT_FOUND` (404) e
  `METHOD_NOT_ALLOWED` (405), documentati. CSV max 16 MB, HTTP/1.0, `Content-Length`
  obbligatorio (nessun chunked).

## Q3 — ROM quando `rom_reliable` è falso / manca `height_cm`: **A (nascondo i cm)**

- `Misura` è **disabilitata** se manca `height_cm` nel profilo (`missing_height` nello status),
  quindi non si arriva al referto senza altezza nel flusso normale.
- Se l’analisi restituisce `quality.rom_reliable: false` (o manca `height_cm` in una rianalisi):
  - niente valore in cm presentato come misurato: `ROM —` nella strip, colonna ROM della tabella
    per rep con `—`/nascosta; restano **velocità, VL, MCV/Vpeak** (le velocità/velocity loss non
    dipendono dai cm);
  - nota deterministica che cita il motivo da `quality.rom_fallback` / `rom_source` (es. altezza
    mancante, fallback displacement, ecc.);
  - `romAvgCm` nel DTO/snapshot può restare `null` quando non affidabile; aggiungere/derivare
    `romReliable`, `romFallback`, `romSource` dall’`analysis_json` (snapshot completo già
    conservato) e usarli in UI/note/agente.
- Se `rom_reliable` è vero, si mostra `32,7 cm` come nel prototipo.

## Q4 — Timer 120 s che scade a metà serie: **A**

**C non è praticabile** con il bridge attuale: per avere Hz, primi blocchi stabili, beep e
countdown serve aprire lo stream prima del `VAI`; il timer del bridge parte con `stream_start`.
Quindi **A**:

- il timer 120 s è un limite di sicurezza dell’intera cattura (pre-roll + serie). In pratica:
  handshake ~2–5 s + attesa segnale dipendente dal movimento + countdown ~1 s; una serie vera
  dura ~20–40 s → ampio margine.
- Alla scadenza il bridge chiude la sessione (`end_reason: timer`). Il coordinatore FuegoLAB:
  - se ci sono dati/rep: considera la cattura `timed_out`, archivia il CSV, lancia `/v1/analyze`
    sul parziale e mostra il referto con nota deterministica “cattura interrotta al limite di
    120 s” (valori sistema/utente conservati come sempre);
  - se è scaduta in `connecting` senza righe: fase `error` con messaggio “nessun segnale entro
    120 s” e `Riprova`, CSV vuoto archiviato comunque.
- Il timeout massimo scatta anche se la PWA è chiusa: il server deve avere il suo watchdog
  (ticket 254) e non aspettare il click su `Termina`.

## Q5 — 242 vs 253: **253 prima**, 242 indipendente

Sono indipendenti: **253 sblocca subito 254** (backend), **242 sblocca 255** (PWA).
Consiglio: **253 prima**; **242 in parallelo** se avete due sessioni/agenti (o subito dopo 253,
comunque prima di 255). Non c’è motivo di aspettare l’altro lato.

## Q6 — Dipendenze 259 e handoff: **259 `blocked_by: [255]`**; handoff allineato

- `255` dipende già da `254`; quindi per 259 basta `blocked_by: [255]` (transitivo); ho
  aggiornato il ticket 259 e il handoff.
- Handoff §5 corretto: `.scratch/vbt-service/` + prototipo sono committati (`c184376`; ticket 01
  e 03 integrati in `9f12925`), analyzer implementato e deployato. Non “non committati”.

## Q7 — Coda di 2 s: **la fa il server FuegoLAB**, l’analyzer non ha `/stop`

- **FuegoLAB (ticket 254)**: dopo `POST /captures/:id/terminate` il coordinatore aspetta 2 s
  lato server (timer/iniettabile, non il browser) → chiama `stream_stop` sul bridge → aspetta la
  chiusura della sessione (`status: done`/`end_reason`, timeout ~10 s) → scarica il CSV →
  chiama `/v1/analyze` con il CSV nel body → salva `/vbt_analyses` → fase `result`.
- **Analyzer**: `/v1/live` serve solo per conteggio live e Hz durante la cattura; non gli serve
  un endpoint di stop/coda (drena le righe che il file ha già; `DELETE /v1/live/<sid>` è solo
  cleanup). Il contratto resta quello già scritto in `airpods-vbt/docs/VBT-ANALYZER.md`.
- Quindi nella macchina a stati di 254: `closing` (coda server 2 s) → `stream_stop` →
  `analyzing` (download + `/v1/analyze`) → `result`; `DELETE /v1/live/<sid>` dopo il
  download/analisi.

---

## In una riga

**Q1 B** (`172.22.0.1:8765/8766`; bridge gateway lo esponiamo noi) · **Q2 A già pronto**
(`docs/VBT-ANALYZER.md` esiste) · **Q3 A** (niente cm se non `rom_reliable`) · **Q4 A**
(parziale analizzato + nota `timed_out`) · **Q5 253 prima, 242 in parallelo** · **Q6 259←255**
· **Q7 coda 2 s nel server FuegoLAB, analyzer senza `/stop`**.
