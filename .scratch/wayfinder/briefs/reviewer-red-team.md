Sei un revisore red team. Lavora nella repo `C:/Users/gabri/APP/multipiagent`.

OBIETTIVO
Trovare i modi in cui questo piano produce un bug, una fuga di dati o un incidente operativo — e
dire come evitarlo. Non devi scrivere codice: devi scrivere una review.

COSA LEGGERE
1. `.scratch/wayfinder/map.md`, `.scratch/wayfinder/TRACKER.md`.
2. `docs/spec/90-gaps.md` (elenco dei difetti già noti: **non ripeterli**, cerca quelli che mancano).
3. `docs/spec/01-core-backend.md` e `docs/spec/06-deploy.md` (il motore e il deploy).
4. I 31 ticket in `.scratch/wayfinder/tickets/`.
5. Il codice del materiale dove serve: `docs/source/transcript.txt` righe 5750-6400 (handler SSE),
   6400-6700 (route HITL), 5308-5750 (sessionHost). Indice in `docs/source/INDEX.md`.

DOMANDE A CUI RISPONDERE, UNA PER UNA
1. **Isolamento multi-utente**: dove può fallire? Elenca ogni punto in cui un `userId` viene preso da
   un posto diverso dalla sessione (payload, path, query, nome file JSONL, copertine, CLI, export).
2. **HITL**: quali sequenze di tap producono uno stato incoerente? (doppio tap, batch con un item
   fallito, conferma dopo cancellazione del libro, conferma da due dispositivi, card di un turno
   vecchio, chat cancellata con pending aperte).
3. **SSE**: cosa succede con client che si disconnette, proxy che bufferizza, turno lunghissimo,
   due tab aperte sulla stessa chat, reload a metà stream. Quali di questi casi non hanno un ticket.
4. **File e path**: `data/` contiene JSONL, copertine, SQLite, configurazione del provider. Dove si può
   uscire dalla cartella, leggere il file di un altro utente, servire un content-type pericoloso,
   riempire il disco, o perdere dati in un backup a caldo?
5. **Deploy sul mate**: cosa rompe il container in produzione e non in locale? (UID/GID, WAL su bind
   mount, OOM a 1G, `idleTimeout`, Tailscale, cookie, migrazione all'avvio, secret nel repo).
6. **Qualità dei ticket come ordini di lavoro**: un agente che apre un ticket e non ha la nostra
   conversazione, ha abbastanza per lavorare? Indica i ticket che generano domande e cosa manca
   (acceptance non verificabile, materiale non linkato, decisione ancora aperta dentro un task).

REGOLE
- Ogni punto: file/riga + lo scenario concreto che lo attiva + la correzione proposta.
- Ordina per gravità: data loss / leak > corruzione stato > incidente operativo > attrito.
- Non ripetere i difetti già elencati in `docs/spec/90-gaps.md`: se li ritieni mal risolti, dillo e
  spiega perché la correzione proposta non basta.
- Non riscrivere i ticket. Segnala.

OUTPUT
Scrivi la review completa in `docs/reviews/2026-12-08-red-team.md` (crea la cartella se serve), in
italiano, massimo ~150 righe, con le 6 domande come intestazioni.
L'ultima riga del file deve essere:
`REPORT: red-team — <una riga con il rischio più grave trovato>`
Quando hai finito stampa a schermo solo quella riga `REPORT:`.
