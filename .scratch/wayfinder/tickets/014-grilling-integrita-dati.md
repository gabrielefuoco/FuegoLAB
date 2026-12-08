---
id: 014
title: "Contratti di integrità dei dati e sicurezza dei file"
label: wayfinder:grilling
status: open
assignee: null
blocked_by: []
milestone: M0
created: 2026-12-08
closed: null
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
4. **`pending_actions`** (`G-15`): scadenza? cleanup all'archiviazione della chat? deduplica per
   `(chatId, turnId, actionType, bookId)`? Cosa succede se l'utente conferma una card di un libro
   cancellato nel frattempo da un'altra scheda?
5. **`AppId`** (`G-29`): tipo letterale o stringa validata a runtime dal registry?

## Material

- `docs/spec/90-gaps.md` (G-01, G-02, G-05, G-15, G-29)
- `docs/source/transcript.txt:5308-7045` (`booksService.upsertFromHitl`, `downloadCoverLocally`)

## Done when

Una riga per punto in *Decisions so far*, ciascuna scritta come **invariante verificabile**, non come
intenzione. Ognuna diventa un test nel ticket [Suite di test Core + Libri](022-test-core-e-libri.md).

## Risks

- Se la regola resta vaga, il difetto ricompare nel codice e nessuno se ne accorge fino al primo libro
  duplicato in libreria.
