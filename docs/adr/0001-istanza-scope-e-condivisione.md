# L'istanza è l'unità di proprietà, di scope dei dati e di condivisione

Fino a oggi in FuegoLAB l'unità di proprietà era l'utente: ogni tabella dei plugin, il workspace e
le chat portavano `userId`. Dal grilling del 2026-12-16 (mappa 4, Viaggetto) l'unità è l'**istanza**
— un contenitore con un nome creato dall'utente, che contiene 1..N agenti (definizioni dei plugin)
e ha N membri (un titolare che la amministra, gli altri che la usano).

**Conseguenze.**

- I dati (tabelle dei plugin), il **workspace** e le chat appartengono all'istanza e sono condivisi
  da agenti e membri; la memoria dell'agente (sessione Pi) resta per chat.
- Ogni tabella di plugin porta `instanceId` al posto di `userId`, e la guardia di confine lo impone
  (prefisso **e** istanza): senza, un membro di un'istanza potrebbe leggere dati di un'altra.
- Il modello per-utente resta il caso degenere: le app che dichiarano un'istanza di default (Libri,
  Fitness) la creano da sole per ogni utente, e con una sola istanza il rail mostra gli agenti come
  prima.

**Alternative scartate**: il doppio binario (plugin vecchi per `userId`, nuovi per `instanceId`) —
tiene due regole di confine e non rende condivisibili Libri e Fitness; l'istanza = agente (un
agente per contenitore) — non permette due agenti sugli stessi dati (Pianificatore + Guida, e più
tardi Insegnante + Interrogatore).

Vedi `.scratch/wayfinder/map-4-viaggetto.md` e i ticket 170–180. Glossario in `CONTEXT.md`.
