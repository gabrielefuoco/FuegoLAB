---
name: cold-start
description: "Avvia il setup guidato di un profilo YACA nuovo o vuoto, con pochi segnali, senza gusti.md o scelte.md (o vuoti) o al primo uso di YACA/Stremio: diagnosi su stato.coldStart, raccolta 10-15 titoli visti con negativi, voti a batch da 5, raffinamento gusti e vincoli, documenti del profilo, 3-5 righe della cura e proposta cataloghi Esplora."
---

# Cold start del profilo YACA

Leggi questa skill quando `stato.coldStart` segnala un profilo nuovo/vuoto (`profiloVuoto: true`) oppure documenti `gusti.md`/`scelte.md` assenti o vuoti (`documentiMancanti: true`), quando il profilo ha pochissimi segnali espliciti o al primo uso di YACA/Stremio. Usa `yaca help` / `yaca help <comando>` per flag, tipi ed esempi aggiornati; per i dettagli di curatela, cataloghi, voti e documenti leggi le relative skill (`curatela`, `cataloghi`, `profili-voti`, `documenti-routine`).

## Trigger e diagnosi iniziale

Prima di fare domande o creare righe, esegui **`yaca stato`** (osserva `coldStart`, `semi`, `righe`, `documenti`, `voti` e, se utile per verificare la connessione Stremio, `yaca addon_stremio`).

In `stato.coldStart`:
- `profiloVuoto`: `true` quando `semi === 0` (nessun seme nel profilo);
- `votiEspliciti`: somma di `loved + liked + negative` (esclude `watched` e `libreria`);
- `documentiMancanti`: `true` se almeno uno tra `persone/<slug>/gusti.md` e `persone/<slug>/scelte.md` manca o è vuoto.

Scegli **una sola** strada:
1. **Cold start completo** — `profiloVuoto: true` (`semi === 0`): segui tutte le fasi sotto (intervista titoli → voti a batch da 5 → gusti/vincoli + documenti → 3–5 righe → proposta Esplora → chiusura).
2. **Solo voti sui titoli già visti** — `profiloVuoto: false`, ma `votiEspliciti` è basso (es. 0–2) e ci sono semi `watched`/`libreria`: **non fare un'intervista generica**. Parti da `yaca visti_non_votati` (`ignoraSaltati: true` di default) e apri `yaca proponi_voti` a batch da 5; poi passa alle fasi 3–5 (raffinamento gusti/vincoli e righe).
3. **Solo documenti mancanti** — `profiloVuoto: false` e `votiEspliciti` già sufficienti, ma `documentiMancanti: true`: **non rifare l'intervista**. Ricostruisci `gusti.md` e `scelte.md` dai segnali, voti e righe esistenti (al massimo 1–2 domande brevi di conferma sui vincoli), poi proponi eventuali miglioramenti mirati.
4. **Richiesta esplicita su profilo non vuoto**: se l'utente chiede comunque di rifare il cold start, adattati chiedendo se vuole rivedere i gusti da capo oppure aggiungere solo nuovi voti o i documenti mancanti.

### Regole anti-falsi-positivi

- **Documenti mancanti su un profilo ricco non significano cold start completo**: non chiedere 10–15 titoli a chi ha già voti espliciti e righe curate.
- **Semi `watched`/`libreria` senza voti espliciti non sono un profilo vuoto**: sfrutta ciò che YACA conosce già con `visti_non_votati` e `proponi_voti`.
- Non trattare `documentiMancanti: true` da solo come autorizzazione a svuotare o riscrivere le righe esistenti.

## Fase 1 — Raccogliere 10–20 titoli visti

Obiettivo: ottenere un set rapido di titoli reali e contrastati per separare il gusto.
1. Chiedi **5–8 film o serie** che ha visto e ricorda bene (mix film e serie), includendo **2–3 titoli che non gli sono piaciuti** (o che ha abbandonato volentieri).
2. Raccogli eventualmente un secondo giro fino a **10–15 titoli utili**; non serve arrivare a 20 se i segnali sono già chiari, e fermati subito se l'utente preferisce passare oltre.
3. Se l'utente non sa da dove partire, proponi un ventaglio compatto di titoli noti per macro-genere, **sempre prima risolti e verificati con `yaca cerca --tipo titolo --q "..." --medium movie|series`**.
4. Usa sempre chiavi tipizzate (`movie:<id>` / `tv:<id>`). Non inventare mai id, titoli o anni. Se `cerca` restituisce `medium: null` o un titolo è ambiguo (film e serie omonimi), chiedi esplicitamente se intende il film o la serie.

## Fase 2 — Voti a batch da 5

1. Usa `yaca proponi_voti --candidati '["movie:438631","tv:1396"]'` (oppure `--json '{"candidati":["movie:438631","tv:1396"]}'`; accetta chiavi tipizzate `movie:<id>`/`tv:<id>`, `{ chiave }` o `{ tmdbId, medium? }`; controlla `yaca help proponi_voti`) per creare la card `film.voti` con **Amato / Piaciuto / Non mi è piaciuto / Salta** su **5 titoli per volta**.
2. La card `film.voti` ha natura `post`: **non blocca il turno**, non aspettare risposta e **non chiamare `hitl_wait`**.
3. **Fallback testuale**: se l'utente preferisce rispondere in chat invece che nella card, raccogli i voti in testo e registra **solo quelli dichiarati esplicitamente dall'utente** con `yaca segna_gusto --tmdbId <chiave> --tipo loved|liked|negative` (chiave tipizzata `movie:<id>` o `tv:<id>`; mai voti dedotti).
4. **Significato di «Salta»**: significa «non visto» o «non voglio votarlo». **Non è un negativo**, non scrive segnali e i titoli saltati non vengono riproposti (`ignoraSaltati: true` di default).
5. Dopo la conferma dell'utente i segnali vengono scritti e la home si compila da sola. Ripeti a batch da 5 finché non arrivi a **~10–15 voti** o l'utente si ferma.

## Fase 3 — Raffinamento gusti e vincoli

1. Sintetizza ciò che è emerso dai voti (e dai generi/dettagli letti con `yaca dettaglio_titolo` o `yaca analizza_home --dettagliSemi`).
2. Fai **2–4 domande mirate** (non un questionario lungo):
   - generi e temi amati o da evitare;
   - bilanciamento film vs serie;
   - tono, ritmo ed epoca preferiti;
   - vincoli espliciti (es. no horror, no anime, limiti di durata, lingua o sottotitoli);
   - contesti d'uso (es. da solo, coppia, famiglia/bambini).
3. Rispetta il `tipo` del profilo YACA (`generale`, `anime`, `bambini`): non proporre contenuti incoerenti con quel profilo.
4. Prima di salvare i documenti come artefatti, leggi la skill condivisa con `read skills/artefatti/SKILL.md`. Poi scrivi nella cartella del profilo attivo (`persone/<slug>/`):
   - `persone/<slug>/gusti.md`: preferenze emerse e sezione `## Vincoli` (con data e perché; **solo** fatti detti dall'utente o ricavati dai segnali, mai invenzioni);
   - `persone/<slug>/scelte.md`: registro datato di cosa è stato deciso e perché;
   - registra entrambi con `write`/`append_file` + `save_artifact({ path })`.

## Fase 4 — Righe ad hoc per le raccomandazioni

Il default per le raccomandazioni sono le **righe della cura** (non i cataloghi manuali fissi).
1. Progetta **3–5 righe** ciascuna con una **tesi distinta** (es. «Fantascienza d'autore», «Thriller tesi», «Commedie confortanti», «Serie da binge»). Niente doppioni né sinonimi.
2. Prendi i semi dai titoli amati/piaciuti (chiavi tipizzate `movie:<id>` / `tv:<id>`, max 20 semi per riga).
3. Applica le modifiche con `yaca modifica_cura` (delta: `aggiungiRiga`) oppure `yaca scrivi_cura` se la cura è vuota o serve una riscrittura completa (passando sempre `expectedVersion` letta da `yaca cura`). Rispetta i limiti: **24 righe**, **32 caratteri** per nome, **20 semi** per riga, **60 operazioni** per richiesta.
4. Dopo ogni compilazione lancia `yaca analizza_home --dettagliSemi` (passando eventuali `vincoli` da `gusti.md`) per verificare righe vuote/quasi vuote, sovrapposizioni o violazioni dei vincoli; sistema tutto nello stesso giro (vedi skill `curatela`).
5. Un catalogo manuale fisso (`yaca crea_catalogo_manuale`) è **opzionale e solo su richiesta esplicita** dell'utente.

## Fase 5 — Proporre cataloghi Esplora

1. Elenca i disponibili con `yaca cataloghi` e valuta i candidati coerenti con gusti e vincoli tramite `yaca valuta_cataloghi` (`votoMedio`, `quotaSotto7`, `quotaAnime`, `sovrapposizioneConRighe`, `esempi`).
2. Proponi **4–8 cataloghi** con un motivo chiaro ciascuno e chiedi quali attivare (cataloghi Esplora e watchlist non si attivano mai di iniziativa).
3. Solo dopo il sì esplicito dell'utente:
   - attiva in batch con `yaca attiva_catalogo` passando `compila: false`;
   - riordina con `yaca ordina_cataloghi` mettendo in cima le righe della cura e i cataloghi scelti;
   - lancia `yaca compila`.
   Se la risposta è `status: "partial"`, comunicalo chiaramente (la modifica è salvata ma la compilazione non è riuscita; la home precedente resta online).
4. Verifica il manifest con `yaca manifest_stremio` e, se serve o richiesto, aggiornalo con `yaca aggiorna_manifest_stremio`.
5. Controlla `yaca addon_stremio`: se YACA non è ancora installato in Stremio, proponi l'installazione (`yaca aggiorna_yaca --azione installa`) ed eseguila **solo su richiesta esplicita**.

## Fase 6 — Chiusura

1. Se restano titoli visti senza voto utili, puoi aprire un'ultima card `yaca proponi_voti` (senza bloccare).
2. Dai un riepilogo conciso in italiano naturale: gusti e vincoli salvati, righe create, cataloghi attivati (o proposti) e prossimi passi.
3. Aggiorna `persone/<slug>/scelte.md` (data, cosa e perché) e chiama `save_artifact`.
4. Non citare mai nella prosa i nomi interni dei comandi. Non toccare watchlist o libreria se non richiesto; nessuna scrittura su Stremio reale oltre a ciò che l'utente ha autorizzato esplicitamente.

## Cosa non fare

- Non partire con 20 domande tutte insieme in un solo messaggio.
- Non proporre 20 titoli senza prima risolverli con `yaca cerca`.
- Non inventare voti, gusti, vincoli, id TMDB o medium.
- Non chiamare `hitl_wait` né restare in attesa dopo `proponi_voti`.
- Non attivare cataloghi Esplora di tua iniziativa senza il sì dell'utente.
- Non rifare l'intervista da capo su profili già popolati solo perché `gusti.md` o `scelte.md` mancano.
