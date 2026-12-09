---
id: 014
title: "Contratti di integrità dei dati e sicurezza dei file"
label: wayfinder:grilling
status: closed
assignee: gabri
blocked_by: []
milestone: M0
created: 2026-12-08
closed: 2026-12-08
---

## Question

Cinque difetti del transcript non si risolvono con una preferenza: richiedono una regola esplicita che
poi diventa test. Chi decide la regola?

1. **Unità dei timestamp** (`G-01`): una sola, `timestamp_ms`, ovunque? Come si migrano le colonne che
   oggi sono in secondi (nessun dato reale, quindi si può semplicemente correggere lo schema — ma va
   deciso che è così).
2. **Duplicati dei libri** (`G-02`): `uq(userId, externalId)` non blocca i NULL. Le opzioni:
   (a) colonna `dedupeKey` normalizzata (`lower(title)|lower(author)`), calcolata e indicizzata;
   (b) deduplica solo applicativa in `upsertFromHitl`, senza vincolo DB;
   (c) vietare l'aggiunta manuale di libri senza `externalId` (irrealistico: i metadati Google a volte
   non trovano nulla).
3. **Copertine** (`G-05`): allowlist di content-type, limite di dimensione, host allowlist, niente
   redirect. Quali valori? E se il download fallisce, il libro si salva senza copertina (sì, come dice
   il transcript) o si blocca la conferma?
4. **`pending_actions`** (`G-14`): scadenza? cleanup all'archiviazione della chat? deduplica per
   `(chatId, turnId, actionType, bookId)`? Cosa succede se l'utente conferma una card di un libro
   cancellato nel frattempo da un'altra scheda?
5. **`AppId`** (`G-29`): tipo letterale o stringa validata a runtime dal registry?

## Material

- `docs/spec/90-gaps.md` (G-01, G-02, G-05, G-14, G-29)
- `docs/source/transcript.txt:5308-7045` (`booksService.upsertFromHitl`, `downloadCoverLocally`)

## Done when

Una riga per punto in *Decisions so far*, ciascuna scritta come **invariante verificabile**, non come
intenzione. Ognuna diventa un test nel ticket [Suite di test Core + Libri](022-test-core-e-libri.md).

## Risks

- Se la regola resta vaga, il difetto ricompare nel codice e nessuno se ne accorge fino al primo libro
  duplicato in libreria.

## Note dalla review (2026-12-08)

Il red team ha mostrato che due punti non sono «preferenze» ma vincoli tecnici:

- **I/O fuori dalla transazione.** `db.transaction` di `bun:sqlite` è sincrono: dentro non ci possono
  stare `await fetch()` (download copertina, fino a 8 s) né scritture di file. Regola da fissare: *la
  transazione contiene solo SQLite sincrono; le risorse esterne si scaricano prima e i file si
  cancellano dopo il commit*. Va decisa qui perché determina la firma di `HitlHandler`.
- **Claim atomico.** Il pattern leggi-`pending`-esegui-aggiorna ha una race TOCTOU (due tap, due
  dispositivi): serve `UPDATE … WHERE id = ? AND user_id = ? AND status = 'pending'` e verifica di
  `changes === 1`, non una lettura seguita da una scrittura.
- **Validazione di `editedPayload`.** Oggi arriva dal client e finisce nel DB senza schema: ogni
  `HitlHandler` deve dichiarare uno schema TypeBox e rifiutare il payload non conforme (400).
- **Copertine**: `Content-Type` non basta, servono i magic bytes (JPEG/PNG/WebP), `Content-Length`
  verificato e lettura a chunk con abort sopra il limite — `arrayBuffer()` carica tutto in RAM prima
  del controllo.
- **Path**: helper unico `safeResolveUnder(root, …segments)` con `path.resolve().startsWith(root+sep)` e
  `statSync().isFile()`, usato da sessioni e copertine: `path.basename(".")` oggi risolve alla
  directory dell'utente e `Bun.file(dir)` esplode con 500.

## Resolution

| Punto | Regola |
| ----- | ------ |
| Timestamp | `timestamp_ms` su ogni colonna temporale; `read_at` resta `text` ISO. Chiave di ordinamento **normalizzata a testo**: `coalesce(read_at, date(created_at / 1000, 'unixepoch'))` |
| Duplicati libri | colonna `dedupe_key` = `lower(title)|lower(primo autore)`, senza accenti e spazi doppi, con **indice univoco `(userId, dedupe_key)`**; `upsertFromHitl` cerca per `dedupeKey` e aggiorna |
| Copertine | magic bytes (JPEG/PNG/WebP), `Content-Length` verificato, lettura a chunk con abort oltre 2 MB, max 2 redirect solo verso host in allowlist con IP pubblico, risposta con `nosniff` + `CSP: default-src 'none'; sandbox` |
| Download fallito | il libro si salva **comunque**, con `coverPath = null` (come nel transcript). Non blocca la conferma |
| Copertine orfane | a ogni upsert si rimuovono i `<bookId>.*` precedenti prima di scrivere il nuovo |
| Path | helper unico `safeResolveUnder(root, …segments)` con `path.resolve().startsWith(root + sep)` e `statSync().isFile()`, usato da sessioni, copertine e path letti dal DB |
| `editedPayload` | schema TypeBox dichiarato per ogni `HitlHandler`; payload non conforme → `400`; `mode: "update"` con `bookId` inesistente o altrui → `409` |
| Transazioni | solo SQLite sincrono dentro `db.transaction`: risorse esterne scaricate **prima**, file cancellati **dopo** il commit |
| `pending_actions` | deduplica su `(chatId, turnId, actionType, bookId)`; **nessuna scadenza automatica** (una card vecchia è un promemoria, non un rifiuto); cleanup alla cancellazione della chat; il pallino nella cronologia segnala le pending aperte |
| `AppId` | `string`, validato a runtime dal registry. Solo `AgentMeta` resta tipizzato. Nessun tipo letterale |
