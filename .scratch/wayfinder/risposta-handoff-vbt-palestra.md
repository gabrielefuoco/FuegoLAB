# Risposta all'handoff VBT (`handoff-vbt-palestra.md`)

Da leggere insieme a [handoff-vbt-palestra.md](handoff-vbt-palestra.md) · 2026-12-27
Scritto come domande per chi ha passato il handoff: le risposte vanno bene anche inline
(`Q1: B`, `Q2: …`) o direttamente in questo file.

Il handoff è chiaro e verificato: ticket 253–259, mappa, prototipo B, `vbt-service/` in
`airpods-vbt`, ultima migration `0030` (quindi 0031 è il prossimo numero), `frontier.sh M20`
mostra solo 253, tutti i path di §8 esistono. Le domande sotto sono solo i punti dove una
decisione scritta oggi evita di rifare lavoro dopo.

---

## Verificato, non serve rispondere

- `POST /command {action:"stream_start"}` del bridge restituisce subito
  `{ok:true, id, mode, seconds}` con la session id, e risponde **409** con `{id}` se c'è già
  uno stream attivo. Quindi: lock globale capture → si può appoggiare a questa risposta (409
  = "capture già attivo"), e il coordinatore conosce la session id senza polling.
- `receiver.py` bind-a `127.0.0.1:8765`; l'unico accesso esterno è
  `tailscale serve --bg --https=8446 http://127.0.0.1:8765` (README del bridge). Vedi Q1.
- `analyzer /v1/live` legge `AIRPODS_BRIDGE_DATA_DIR/sessions/<id>.csv`: analyzer e bridge
  devono stare sullo stesso host (sul mate lo sono, ok).
- In `airpods-vbt` i file `.scratch/vbt-service/` e il prototipo risultano **già committati**
  (commit `c184376`), non "non committati"; `4a27629` è il parent. Solo per allineare il §5.

---

## Domande bloccanti (mi servono prima di 253 e 257)

### Q1 — Come raggiunge il container FuegoLAB bridge e analyzer sul mate?

Il handoff propone `extra_hosts` (`host.docker.internal:host-gateway`) come default, ma il
bridge bind-a il loopback: da dentro il container `host.docker.internal:8765` prende
**connection refused** (host-gateway è l'IP di docker0, non 127.0.0.1 dell'host). Opzioni reali:

- **A. Tailnet HTTPS** — il container chiama `https://mate.hyena-alphard.ts.net:8446` (bridge)
  e `:8766` (analyzer). Serve che il container risolva MagicDNS e si fidi del cert Tailscale.
  Zero modifiche ai servizi host; da verificare risoluzione DNS + CA nel container.
- **B. Bind interno HTTP** — receiver e analyzer ascoltano anche sull'IP di docker0 (o un
  proxy HTTP sul host) e il container va di HTTP nudo con `host-gateway`. Serve toccare il
  servizio systemd del bridge (bind address) o aggiungere un proxy; l'analyzer nasce già così.
- **C. `network_mode: host`** per FuegoLAB — nessun extra_hosts, tutto su 127.0.0.1, ma il
  compose cambia e la porta 3000 del container diventa dell'host.

*Impatto*: definisce ticket 257 (e il binding del ticket 03 in `airpods-vbt`). Preferenza
personale: **A** se il container risolve/fida Tailscale, altrimenti **B** (l'analyzer nasce
bene comunque, il bridge è l'unico da toccare).

### Q2 — `docs/VBT-ANALYZER.md` prima o dopo i tipi di 253?

Il handoff dice che il contratto nascerà col ticket 01 dell'altro repo ("il servizio analyzer
non è ancora implementato"). Ma 253 definisce `vbt_captures`/`vbt_analyses` e i tipi shared
sulla forma del JSON di analisi (`quality`, `reps[]`, `rom_reliable`, `est_rpe`…). Se 253
parte prima che il contratto sia scritto, i nomi derivano da `docs/VBT.md` e possono divergere
da ciò che l'analyzer emetterà.

- **A. Scrivo prima `VBT-ANALYZER.md`** (contratto, non implementazione) come primo
  deliverable del ticket 01; poi 253 costruisce sopra quello. Blocca 253 di poco.
- **B. 253 parte subito** con i tipi da `docs/VBT.md`; l'analyzer si adegua al contratto
  esistente (o si adatta 253 quando il contratto esce).

*Impatto*: ordine 253 vs ticket 01 di `airpods-vbt`. Preferenza: **A**.

### Q3 — Come si comporta il referto quando `rom_reliable` è falso (o manca `height_cm`)?

La B mostra "ROM medio 32,7 cm", ma in `airpods-vbt` il ROM in cm dipende da `height_cm`
(auto-dichiarato) e da assunzioni non calibrate (posizione assoluta, ampiezza costante); c'è
`quality.rom_reliable` e `rom_fallback` (anche `missing_height_cm`). Il handoff non li nomina.

- **A. Nascondo i cm** se `rom_reliable` è falso: solo `%`/VL/velocità, con nota deterministica
  del motivo dal `rom_fallback`. Coerente con "mai presentata come verità misurata".
- **B. Mostro i cm con etichetta di stima** ("ROM stimato ~33 cm") quando il flag è falso.
- **C. Mostro sempre i cm** come nel prototipo, e la nota copre.

*Impatto*: ticket 255 (referto) e 253 (devo sapere se `rom_reliable`/`rom_fallback` servono
nello snapshot). Preferenza: **A**.

### Q4 — Cosa succede se il timer 120 s del bridge scade a metà serie?

`stream_start timer 120` parte dall'inizio della cattura, non dal marker `VAI`: preparazione
+ beep + serie possono consumarlo. Il bridge non chiude da solo un timer lato server (lo
gestisce il device); il coordinatore vede solo che i dati si fermano (sessione chiusa dopo
~90 s di disconnessione).

- **A. Il coordinatore considera la serie conclusa** (`timed_out`), lancia l'analisi sul CSV
  parziale e lo mostra come referto con nota "cattura interrotta al limite di 120 s".
- **B. Si annulla e si rifà**: nessun referto, messaggio "cattura scaduta, riprova con
  `Misura`"; CSV archiviato comunque.
- **C. `stream_start` solo dopo il `VAI`** (dal coordinatore, al posto del pre-avvio): la
  finestra utile diventa tutta la serie, e i 120 s partono quando l'utente è pronto.

*Impatto*: ticket 254 (macchina a stati) e 255 (messaggi). Preferenza: **C** (oppure **A**
se il pre-avvio è necessario per l'handshake). Da dire anche: quanto dura in pratica il
pre-avvio nell'handshake B (riga "Cerco il movimento…"), perché con **A** va tolto dal budget.

---

## Domande leggere (non bloccano lo sviluppo)

### Q5 — `242` (client `?instance=`) in parallelo a 253?

255 è `blocked_by: [242, 254]`. 242 e 253 sono indipendenti e sono i due nodi "da sbloccare"
oggi (`frontier.sh M20` mostra solo 253). Faccio 253 e poi 242, o viceversa?

### Q6 — Dipendenze di 259 e una riga sul handoff

- La mappa dice "259 dopo 255", il handoff "259 dopo 254+255". Quale vale? (Serve solo per
  sbloccare `frontier.sh`.)
- Nel §5: `.scratch/vbt-service/` + prototipo **sono committati** (`c184376`), non
  "non committati". Allineo il handoff se vuoi.

### Q7 — Coda di 2 s: chi la fa?

Il handoff la assegna al **server** (non al browser) e il contratto `/v1/live` ha `mark`
(`VAI`) ma non ha un `stop`: si intende `stream_stop` al bridge + l'analyzer drena gli ultimi
2 s dal CSV in arrivo, oppure l'analyzer espone un `POST /v1/live/<sid>/stop` con la coda 2 s
e il bridge si ferma solo dopo? Serve saperlo in 254 e nel ticket 01.

---

## In una riga

Le risposte a **Q1** (rete), **Q2** (contratto prima dei tipi), **Q3** (ROM) e **Q4**
(timer) mi sbloccano 253/254/257 senza dover tornare indietro. Q5–Q7 sono ordine e dettagli.
