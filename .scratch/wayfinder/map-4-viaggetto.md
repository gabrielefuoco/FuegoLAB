# Mappa 4 — Viaggetto: il viaggio dentro FuegoLAB, e le istanze condivise

`wayfinder:map` · aperta 2026-12-16 · convenzioni in [TRACKER.md](TRACKER.md) · ticket `170`–`180`

Nasce dal brainstorming del 2026-12-16; le decisioni sono state prese nel grilling del 2026-12-16
(domanda per domanda, con `domain-modeling` → `CONTEXT.md`). Prima per priorità: porta con sé le
due fondamenta condivise (istanze d'agente e condivisione).

## Destination

L'app **Viaggi** vive in FuegoLAB: un viaggio è un'**istanza** con un nome (un contenitore che
possiede dati, workspace e membri e contiene uno o più agenti), con il suo Pianificatore, i suoi
giorni, tappe e documenti, e i suoi **membri**; due persone organizzano lo stesso viaggio parlando
con lo stesso agente, in una chat condivisa, e vedono gli stessi dati sincronizzati. Sopravvive
tutto il dominio di Viaggetto — i sedici tool, la conferma HITL, la mappa, il CSV, il wallet — e
spariscono Supabase, la sua auth, la RLS, il proxy Mistral, la PWA duplicata, la pagina pubblica
con token e l'offline.

## Notes

- **Core ↔ plugin**: **istanze** (170–171), **membri** (172–176), **chat d'istanza** (173),
  **HITL** (174), **rail** (175), **notifiche**, **artefatti**, **slave** e il **client Places**
  (213, `core/places`: Demo Key, contatore, field mask, ToS — serve anche ad altri agenti) sono
  **Core**. Il **plugin Viaggi** porta solo il suo dominio: tabelle (`trips`, `days`, `stages`,
  `stage_documents`), servizio, il Pianificatore e i suoi tool, la vista Viaggio.
- **Da dove viene**: `C:/Users/gabri/APP/Other/viaggio/viaggetto` — PWA React + Supabase, quattro
  tabelle (`trips`, `days`, `stages`, `stage_documents`), un agente Mistral con 16 tool e
  `needsApproval`.
- **Modello deciso** (glossario in `CONTEXT.md`): definizione d'agente (codice, plugin) · istanza
  (l'unità con un nome: dati, workspace, membri, 1..N agenti) · membri (titolare = chi crea e
  gestisce; gli altri membri usano tutto). Il 2×2 (1/N agenti × 1/N utenti) è il prodotto
  cartesiano.
- **Le fondamenta che questa mappa porta con sé**: le istanze (170, 171) e la condivisione (172,
  173, 174, 175, 176). Servono anche a Media, Studio e Delphi, che sono mappe successive.
- **Prima di toccare il codice**: `docs/spec/08-plugins.md` (contratto del plugin), il confine del
  plugin (`server/src/core/registry/scopedDb.ts`), `server/src/core/workspace/paths.ts` (oggi
  `<DATA>/workspaces/<userId>/<agentId>`), `server/src/core/pi/paths.ts` (`buildPiSessionPath`:
  per chat, non per agente).
- **Cosa si butta**: Supabase (db + auth + RLS + signed URL), `services/supabaseClient.ts`, il
  proxy Mistral e il loop tool-calling (il turno lo fa il Core), la PWA duplicata (FuegoLAB è già
  PWA), la pagina pubblica con token, l'offline.
- **Cosa si porta**: i 16 tool di `services/aiService.ts`, il gate `needsApproval` → HITL,
  `utils/spatialUtils.ts` (TSP), l'import CSV, la mappa Mapbox, `types.ts` e `dbService.ts`.
- Skill da consultare: `domain-modeling` (glossario), `ponytail` per non portare più del serve.

## Decisions so far

Dal grilling del 2026-12-16 (le decisioni sono scritte nei ticket che le attuano):

- [Istanze nel Core](tickets/170-istanze-nel-core.md) — **chiuso il 2026-12-17** (`4026df5`):
  l'istanza è l'unità di proprietà; 1..N agenti, membri; istanza di default dichiarata dall'app;
  workspace per istanza.
- [Scope dei dati per istanza](tickets/171-scope-dati-per-istanza.md) — **chiuso il 2026-12-17**
  (`55c8c24`): `instanceId` in ogni tabella dei plugin; la guardia lo impone; Libri e Fitness
  convertiti subito, dati migrati nelle istanze di default; rotte con `?instance=` o l'istanza di
  default.
- [Rotte delle istanze e dei membri](tickets/172-rotte-istanze-membri.md) — **chiuso il 2026-12-17**
  (`5d5412e`): creare/elencare/rinominare/cancellare, membri fra utenti registrati (solo il
  titolare), agenti (minimo uno), elenco utenti; ogni rotta da «è mio» a «sono membro» (404/403).
- [Chat dell'istanza](tickets/173-chat-dell-istanza.md) — **chiuso il 2026-12-17** (`c76f654`): chat
  visibili a tutti i membri, bolle con autore e avatar (stile Telegram); `/human` non sveglia
  l'agente; `@menzione` notifica ma l'agente risponde.
- [HITL dell'istanza](tickets/174-hitl-istanza.md) — **chiuso il 2026-12-17** (`de4d934`):
  qualunque membro conferma o annulla; la proposta mostra chi l'ha proposta e chi l'ha confermata.
- [Rail delle istanze e selettore agenti](tickets/175-rail-istanze-selettore-agenti.md) — **chiuso
  il 2026-12-17** (`8cbcaab`): rail = istanze (quando sono >1), agenti dentro se >1; url con
  l'istanza; «+» crea (nome + agenti).
- [Impostazioni dell'istanza](tickets/176-impostazioni-istanza.md) — **chiuso il 2026-12-17**
  (`27ed1de`): nome, agenti, membri, cancellazione: solo titolare.
- [Plugin Viaggi](tickets/177-plugin-viaggi-schema-rotte.md) — **chiuso il 2026-12-17** (`3c4e470`):
  il viaggio è l'istanza, niente
  tabella `trips`; giorni, tappe, documenti con `instanceId`.
- [Il Pianificatore](tickets/178-pianificatore-tool-hitl.md) — **chiuso il 2026-12-17** (`ab793d2`):
  i tool portati (senza routing/ottimizzatore); letture eseguono, modifiche in proposta HITL;
  delega agli slave (`policy.slaveTools`).
- [Vista Viaggio](tickets/179-vista-viaggio.md) — **chiuso il 2026-12-17** (`91443f8`): timeline,
  documenti, import CSV; spazio per la mappa (214).
- [Condivisione end-to-end](tickets/180-condivisione-e2e-gate.md) — **chiuso il 2026-12-17**
  (`ce00234`): lo scenario a due membri, e il gate (`gate:instance`).
- [Motore geo (server)](tickets/213-motore-geo-server.md) — **chiuso il 2026-12-17** (`2f94b5b`):
  ricerca POI e geocoding con la
  **Maps Demo Key** (senza carta), **link a Google Maps** (tappa e percorso del giorno), **niente
  routing né ottimizzatore**: l'ordine lo decide l'agente; i voti li racconta uno slave agy.
  — grilling 2026-12-16/17
- [La mappa che si vede](tickets/214-mappa-posti-e-percorsi.md) — **chiuso il 2026-12-17**
  (`8233fd6`): **Google Maps JS**, marker numerati e colorati per giorno, frecce dritte tra le
  tappe, fit-bounds, popup, link a Google Maps. — grilling 2026-12-16/17

Risolte nel grilling geo (16–17/12, deepsearch `C:/Users/gabri/Documents/Second_Brain/Senza nome
1.md`, prova dello slave agy, mappa 10):

- **Niente routing né ottimizzatore**: Routes API, `optimizeWaypointOrder`, matrice e 2-opt si
  buttano; l'ordine delle tappe lo propone il Pianificatore in chat. Le indicazioni le dà **Google
  Maps con un click** (hyperlink, nessuna API): per tappa `query_place_id`, per il giro del giorno
  `waypoints`.
- **Mappa: Google Maps JS** (dati Google su mappa Google, coerente coi ToS) → Mapbox esce.
- **Niente carta: Maps Demo Key** (decisa il 17/12, dopo che Google Cloud ha rifiutato la PostePay
  — le prepagate non sono accettate). Places (New) + Maps JS con la Demo Key: **100 richieste/giorno
  per API**, poi si ferma (zero addebiti possibili); niente billing, niente quota Cloud, niente
  alert. Contatore app `GEO_DAILY_CAP=100` con messaggio chiaro.
- **Lo slave agy consiglia, il master compila** (mappa 10): per «dove mangio» il Pianificatore
  spawna uno slave **agy** (ricerca Google, **`effort` basso**) che chiude il report con un blocco
  **YAML** leggero (nome, voto, indirizzo); il master legge il blocco e chiama `search_places`
  (Demo Key) per ogni nome → coordinate, `place_id`, orari → propone le tappe. (Uno slave pi può
  fare tutto con `web_search` + `search_places`: opzione.) Niente Places Enterprise, niente `rating`
  strutturato (la Demo Key esclude gli UGC: il voto è «raccontato»).
- **ToS**: `place_id` si tiene per sempre; coordinate/indirizzi Google max 30 giorni (lo stage
  salva `place_id` + indirizzo; le coordinate si riprendono).
- **La chiave AI Studio (Gemini) resta inutilizzata**: il Grounding Google Maps è paid-only.

Risolte nel grilling delle nebbie (2026-12-16):

- **Il passaggio di titolo è fuori v1** → *Out of scope*: il titolare resta chi ha creato l'istanza.
- **Ogni agente ha nome e avatar**: per ora avatar segnaposto, più avanti alcuni disegnati e
  scegliibili. Le **copertine** delle istanze restano nebbia.

Risolte nel giro corto (2026-12-16):

- **Chat condivise**: qualunque membro può rinominarle o archiviarle (come può scriverci); i
  messaggi di un membro tolto **restano** nell'istanza, col nome di chi li ha scritti → 173.

Decisioni prese senza ticket, sempre nel grilling del 2026-12-16:

- **Il titolare è chi crea l'istanza** (chi condivide per primo): aggiunge e rimuove i membri, non
  «paga» — il costo è condiviso, è un self-hosted di persone fidate. Una persona può essere
  titolare di un'istanza e membro di un'altra.
- **Le istanze si vedono dentro la stessa app**, sia quelle proprie sia quelle in cui si è membri.
- **Creare un'istanza e invitare un membro sono due gesti separati** (la copia diverge, la
  condivisione converge).
- **In v1 la Viaggi propone un solo agente, il Pianificatore**; la Guida si aggiunge a
  un'istanza quando serve (è già possibile: gli agenti si aggiungono dopo).
- **Nessun link pubblico**: si condivide solo con i membri; senza login non si vede niente.
- **L'offline in viaggio è fuori scope in v1**: l'agente ha bisogno di rete.
- **Il workspace è dell'istanza** (uno, condiviso da agenti e membri); la memoria (sessione Pi)
  resta per chat.

## Not yet specified

<!-- vuota: nebbia chiusa il 2026-12-17, le voci sono in Out of scope -->

## Out of scope

- **Routing e indicazioni stradali** (Routes API, Mapbox Directions, Valhalla) e **ottimizzatore**
  delle tappe (`optimizeWaypointOrder`, VROOM, 2-opt): si va su Google Maps con un link.
- **Trasporto pubblico e traffico**: rimandati a Google Maps.
- **Mapbox** (mappa e token): sostituito da Google Maps JS.
- **Il passaggio del titolo** di un'istanza a un altro membro: in v1 il titolare resta chi l'ha
  creata (chi vuole uscire si fa togliere, o si cancella l'istanza).

- **Supabase, la sua auth e la RLS**: si tengono solo come reperto.
- **Il proxy Mistral e il loop tool-calling**: il turno è del Core, il modello è quello di FuegoLAB.
- **La PWA duplicata**: FuegoLAB è già PWA.
- **La pagina pubblica con token** (`/share/:token`): si condivide solo con i membri; senza login
  non si vede niente.
- **L'offline in viaggio** (service worker, cache del wallet): fuori scope in v1.
- **Un'app di viaggio "pubblica"** con account per sconosciuti, marketplace o viaggi aperti.
- **Un servizio di prenotazione** (voli, hotel, pagamenti): fuori dal dominio attuale.
- **Le notifiche oltre a quelle decise** (es. «Marco ha confermato la tua proposta»): si veda la
  mappa 8 (fuori scope in v1).

- **Nebbia chiusa il 2026-12-17** (deciso: queste voci non si fanno; restano qui per memoria).
- **La Guida**: la definizione (sola lettura, risponde su giorni/tappe/documenti) esiste come
  idea; si aprirà un ticket quando la prima istanza reale chiede «e adesso che faccio oggi?».
- **Le copertine delle istanze** (l'idea della vecchia «viaggetto»): restano nebbia, da riprendere
  con calma.
- **«Usa la mia posizione»** dal browser (geolocalizzazione) per «dove mangio qui adesso»: in v1 il
  riferimento è l'ancora del giorno o un indirizzo detto in chat.
