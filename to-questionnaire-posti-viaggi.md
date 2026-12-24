# Questionario — Decisioni post-test: ricerca luoghi senza chiave Google Places
  
**Purpose:** chiudere le decisioni rimaste aperte dopo i test sulla pipeline keyless `agy → Nominatim → scraping Google Maps`, così che l'implementazione possa partire senza ambiguità.
  
**From:** Gabriele — **To:** Gabriele (decisione asincrona) — **How your answers will be used:** le risposte spuntate qui diventano i requisiti di implementazione (plugin Viaggi / Core Places) al posto della Places API con Demo Key.
  
## Contesto
  
Il 20 dicembre la Demo Key di Places API ha preso 429 (quota giornaliera `SearchTextRequest`) per le chiamate dell'agente Pianificatore. Il 24 dicembre sono stati fatti test locali (Vienna 10 posti, Roma 20, Atene 20 in due giri) su una pipeline senza chiave: **agy** trova i posti (48–240 s, 10–12 ricerche web), **Nominatim** dà l'ancora/validazione (con query normalizzata: via+civico, città, `countrycodes`, niente quartiere, prima via negli incroci → 20/20; distanze dal pin Google 1–18 m, outlier 30–248 m), lo **scraping di Google Maps** (`tbm=map` + `preview/place`) dà tutto il resto — coordinate legate al `fid`, indirizzo (EN + lingua locale), `place_id` `ChIJ…`, orari, rating, foto — in 0,6–0,9 s/posto, 20/20 risolti. Run completo senza agy: 55–71 s. Dettaglio utile: Nominatim in Grecia richiede indirizzo in greco; con il prompt "lingua originale" agy lo fornisce, ma allunga (239 s contro 48 s).
  
## Come rispondere
  
10–15 minuti, oggi. Per ogni domanda spunta **una** casella (o nessuna e scrivi la tua nella nota sotto). L'opzione marcata **(consigliato)** è il default se non hai tempo di decidere. Risposte parziali vanno bene: meglio una domanda saltata che una a caso.
  
## Mappa, orchestrazione, prompt
  
### 1. Mappa: teniamo la chiave per la Google Maps JavaScript API o passiamo a Leaflet/OSM?
  
_Why this matters: è l'unica chiave che resterebbe nel progetto dopo aver tolto Places API (API diversa, quota 100 caricamenti/giorno, nessun costo)._
  
- [ ] Tenere Google Maps JS con la Demo Key solo per la mappa **(consigliato)** — zero lavoro UI
- [x] Migrare `TripMap` a Leaflet + tile OSM — zero chiavi in tutto il progetto, ticket a sé (~450 righe; `mapUtils` è già puro)
- [ ] Non decidere adesso: nel frattempo non toccare `TripMap`
  
>
  
### 2. Chi orchestra la pipeline?
  
_Why this matters: decide chi chiama agy e se l'agente vede o no il passaggio di scraping._
  
- [ ] L'agente master chiama agy (discovery), poi un tool server `enrich_places` fa Nominatim + scraping per la lista **(consigliato)**
- [ ] Un tool unico `search_places` che internamente invoca agy + Nominatim + scraping (l'agente non vede agy)
- [ ] Due tool separati: `find_places` (agy) e `geocode_places` (solo HTTP, per indirizzi singoli)
- [x] tool separati per tutto, l'agente compone il loro ordine. slave agy per la ricerca, enrich_places per nominatim, un tool per scraping di google maps passando ciò che serve, uno per il geocode. poi compone la card con ciò che serve e i dati si salvano da qualche parte (serve persistenza, anche per le foto)
  
>
  
### 3. Cosa chiediamo ad agy nel prompt?
  
_Why this matters: la lingua originale serve a Nominatim (in Grecia senza greco: 11/20 hit; con greco normalizzato: 20/20), ma costa tempo._
  
- [ ] Solo nome + indirizzo in **lingua originale**, output secco, max ~10 ricerche; niente latin, niente orari se assenti **(consigliato)**
- [ ] Nome + indirizzo originale **e** traslitterazione latin (come nel test: 239 s)
- [ ] Solo latin (48 s) e recuperare la grafia locale dal payload di Maps (più fragile)
- [x] di base nome+ indirizzo, quante ricerche servono lo decide l'user o l'agente (possono essere 10 o 100). poi anche altro se serve (in base a cosa gli restituisce di default la sua ricerca)
>
  
### 4. Rating e recensioni Google: li mostriamo in UI?
  
_Why this matters: prima la Demo Key li escludeva per scelta; lo scraping li espone (18–20/20 nei test). È una decisione di prodotto + ToS._
  
- [ ] No per ora: nome, indirizzo, coordinate, orari, foto **(consigliato)**
- [ ] Sì, con attribuzione "Dati Google" visibile
- [x] Sì, senza attribuzione
  
>
  
### 5. Rischio ToS dello scraping come fonte di orari/foto: cosa accettiamo?
  
_Why this matters: lo scraping può rompersi o essere bloccato (visto un fail parziale su Atene, payload degradati da 4 KB)._
  
- [x] Accettato, con attribuzione e fallback pulito (placeholder se Google blocca) **(consigliato)**
- [ ] Ridurre l'esposizione: orari/rating solo da OSM/agy, scraping solo per le foto
- [ ] Non accettato: niente scraping, solo OSM + Nominatim (meno dati, niente foto)
  
>
  
## Cosa mostrare all'utente
  
### 6. Lingua dell'indirizzo mostrato in UI
  
- [x] Locale come principale + traduzione EN/IT come secondaria **(consigliato)**
- [ ] Sempre IT/EN (indirizzo del payload `hl=en`)
- [ ] Solo lingua locale, senza traduzione
  
>
  
### 7. Quante foto per posto?
  
_Why this matters: il payload ne contiene 20–30; oggi la card ne mostra 1 e il visore fino a 10._
  
- [ ] 1 in card + 3–4 nella galleria **(consigliato)**
- [x] 1 in card + fino a 10 nel visore (comportamento attuale)
- [ ] Solo 1 foto in card, niente galleria
  
>
  
### 8. Se Google Maps non risolve il posto e resta solo Nominatim (errore 30–250 m): che pin mettiamo?
  
- [x] Pin approssimativo con etichetta "posizione stimata" solo per giorno/ancora; per la tappa: nessun pin **(consigliato)**
- [ ] Pin approssimativo sempre, con etichetta
- [ ] Nessun pin: la tappa resta "senza coordinate"
  
>
  
### 9. Orari di apertura: dove si vedono?
  
- [x] Normalizzati (giorni/ore) e mostrati nel dettaglio della tappa **(consigliato)**
- [ ] Anche in card
- [ ] Solo nel risultato del tool per l'agente, non in UI
- [ ] Aggiungere anche il filtro "aperto adesso"
  
>
  
### 10. Quanti risultati per ricerca/carosello?
  
- [ ] 10 **(consigliato)**
- [ ] 20 (come restituiti da agy nei test)
- [ ] 5
- [ ] quello che serve, no limiti fissi
  
>
  
## Default tecnici da confermare
  
### 11. Soglia di coerenza tra pin Google e punto Nominatim per accettare il match
  
_Why this matters: nei test sono passati match legittimi con scarto 145–336 m (Nominatim impreciso, Google giusto)._
  
- [ ] 400 m **(consigliato)**
- [x] 200 m (più stretta: scarta di più, anche match buoni)(ricordiamoci di testare se va)
- [ ] 1 km (permissiva: rischio di accettare la filiale sbagliata)
  
>
  
### 12. Dati identificativi salvati sul POI
  
- [x] `place_id` + `osm_id` **(consigliato)**
- [ ] Solo `place_id`
- [ ] Nessuno dei due (solo nome/indirizzo/coordinate)
  
>
  
### 13. Cache (in attesa del tuo Redis condiviso): chiavi e TTL proposti
  
- [x] Tabella proposta: dettagli `place_id` 30 g · query→`fid` 7 g · geocode 30 g · foto 7 g · negativi 1 h · rate-limit scraping 1 req/s globale fra tenant **(consigliato)**
- [ ] TTL più corti: dettagli 7 g, foto 3 g, resto uguale
- [ ] Decido quando implemento Redis (qui: va bene qualsiasi default)
  
>
  
### 14. Fallback totale (né Maps né Nominatim risolvono)
  
- [x] Tappa senza coordinate + carosello con link nome+indirizzo + placeholder foto: va bene così **(consigliato)**
- [ ] Fermare la proposta e far rifare la ricerca all'agente
- [ ] Altro
  
>
  
## Anything else?

C'è qualcosa che non è stato chiesto e che cambierebbe una di queste risposte (vincoli di tempo, budget token di agy, altre app che useranno gli stessi tool, preferenze UI)?

>

---

## Esito — decisioni finali (24 dic 2026)

- **Mappa**: Leaflet + tile OSM, zero chiavi (ticket a sé per `TripMap`; la Demo Key resta solo finché la mappa Google è in piedi).
- **Orchestrazione**: tool separati, l'agente compone l'ordine — agy per la discovery, `enrich_places` (Nominatim, batch), tool di scraping Google Maps, tool di geocode (indirizzo singolo).
- **agy**: base nome + indirizzo; budget di ricerche deciso da utente/agente (10 o 100, nessun limite fisso); benvenuto l'extra che la ricerca restituisce di default.
- **Rating/recensioni**: mostrati, **senza attribuzione**. **Nessuna attribuzione** da nessuna parte (anche per foto/orari).
- **ToS**: scraping accettato, con fallback pulito (placeholder se Google blocca).
- **Indirizzo**: lingua locale primaria + traduzione EN/IT secondaria.
- **Foto**: 1 in card + fino a 10 nel visore; persistiti **solo gli URL** (nessun byte salvato).
- **Pin**: se manca Google Maps, pin approssimativo con etichetta "posizione stimata" solo per giorno/ancora; per la tappa nessun pin.
- **Orari**: normalizzati (giorni/ore) nel dettaglio tappa.
- **Risultati**: nessun limite fisso.
- **Soglia di validazione**: 200 m (verificare sul prossimo test; sui dati attuali scarta solo match Nominatim errati).
- **Identificativi**: `place_id` + `osm_id`.
- **Persistenza**: tabella POI in `app.db` (dati + URL foto); **i tool stessi** fanno upsert al momento; Redis solo cache calda quando arriva.
- **Cache/TTL**: dettagli `place_id` 30 g · query→`fid` 7 g · geocode 30 g · foto 7 g · negativi 1 h · rate-limit scraping 1 req/s globale fra tenant.
- **Fallback totale**: tappa senza coordinate + carosello con link nome+indirizzo + placeholder foto.
