---
id: 251
title: "Trips web: campi luogo in UI — indirizzo locale+secondario, orari, rating, foto, pin approssimativo"
label: wayfinder:task
status: closed
assignee: null
blocked_by: [249, 250]
milestone: M19
created: 2026-12-24
closed: 2026-12-24
---

## Question

Mostrare in Viaggi i dati che la pipeline keyless porta a casa (decisioni 243):

- **Indirizzo**: lingua locale come principale, traduzione EN/IT secondaria (riga piccola sotto);
  nel popup mappa e nel dettaglio tappa.
- **Orari**: normalizzati (giorni/ore in italiano) nel **dettaglio tappa** (non in card); niente
  filtro «aperto adesso» (deciso: fuori).
- **Rating e recensioni**: mostrati in card/dettaglio quando presenti, **senza attribuzione**
  (decisione esplicita; niente riga «Dati Google»).
- **Foto**: 1 in card + fino a 10 nel visore (come oggi); se non ci sono foto → segnaposto; gli URL
  arrivano dai dati persistiti (store 244), il proxy byte resta quello attuale.
- **Pin approssimativo**: se il luogo è solo Nominatim (`approx`) → etichetta «posizione stimata»
  nel giorno/ancora; per la tappa nessun pin (resta «senza coordinate»).
- **Card carosello**: continuano a funzionare con i nuovi campi; nessun limite fisso di risultati.

## Material

- `to-questionnaire-posti-viaggi.md` — «Cosa mostrare all'utente» + «Pin»
- `web/src/core/widgets/PlacesCarousel.tsx`, `plugins/trips/web/components/{StageCard.tsx,TripMap.tsx,TripsPanel.tsx}`, `plugins/trips/web/tripUtils.ts`
- `plugins/trips/server/routes.ts`, `tripsService.ts`, `plugins/trips/types.ts` (DTO)
- Store POI: ticket 244; adozione API: 249; mappa: 250

## Acceptance / Done when

- DTO/rotta espongono al web i campi del POI (indirizzo locale + secondario, orari, rating,
  recensioni, URL foto, `approx`).
- UI: indirizzo locale primario + secondario, orari nel dettaglio, rating in card senza
  attribuzione, visore fino a 10 foto, etichetta «posizione stimata» dove previsto.
- Test web aggiornati (fixture con campi nuovi e casi mancanti) + controllo visivo.

## Risks

- Backward compatibility: tappe già salvate senza i campi nuovi → renderizzare come oggi (niente
  buchi/virgole orfane).
- Stringhe: rispettare il catalogo i18n del Core (`web/src/core/i18n/strings.it.ts`).

## Resolution

Chiuso il **2026-12-24**.

- **Parte server** (commit `8eb7d98`): `@core/places` espone lo store condiviso (`defaultPlaceStore`, `findStoredPlaceByPlaceId`); il servizio foto consulta lo store prima dello scraping usando `placeId` (fino a `limit`, proxy `/api/places/photo` invariato); il DTO `TripStage` porta `place?: TripStagePlace | null` (nome, indirizzi locale + EN, orari, rating, recensioni, URL foto, `approx`).
- **Parte web/UI**:
  - `plugins/trips/web/tripUtils.ts`: helper puri `stageAddresses`, `stageHours`, `formatRatingIt`, `formatReviewsIt`; `buildStagePhotoParams` include `placeId` (anche senza coordinate/indirizzo).
  - `plugins/trips/web/components/StageCard.tsx`: indirizzo locale principale + riga EN secondaria se diversa (fallback `stage.locationAddress`); rating e recensioni in card/dettaglio in stile italiano **senza attribuzione** (nessun «·»/stella orfana se mancano); orari normalizzati mostrati solo nel dettaglio espanso.
  - `plugins/trips/web/components/TripMap.tsx`: popup Leaflet con indirizzo locale principale + EN secondario; etichetta «posizione stimata» quando `selectedDay.anchorApprox && selectedDay.anchorLat != null`.
  - `plugins/trips/web/components/TripsPanel.tsx`: etichetta «posizione stimata» nell'header del giorno quando `activeDay.anchorApprox && activeDay.anchorLat != null`.
  - `web/src/core/i18n/strings.it.ts`: nuove chiavi `trips.stageHoursTitle`, `trips.stageRatingOnly`, `trips.stageRatingWithReviews`, `trips.stageReviewsCount`, `trips.stageReviewsOne`, `trips.stageRatingAria`, `trips.anchorApprox`.
  - `PlacesCarousel.tsx`: invariato (già espone il voto quando presente).
  - Test aggiornati in `plugins/trips/web/__tests__/{tripUtils.test.ts,tripsView.test.tsx}`.
