/**
 * Tipi del dominio Viaggi (ticket 177): nessun React, nessun database, leggibili da
 * server e client — come `capabilities.ts`.
 *
 * Il **viaggio è l'istanza** (`instances` del Core): il titolo del viaggio è il nome
 * dell'istanza, non viene duplicato qui. Questi tipi descrivono solo ciò che sta dentro:
 * giorni, tappe e documenti.
 *
 * Portati da Viaggetto (`types.ts` + `supabase_schema.sql`): i campi sono gli stessi, i
 * nomi in camelCase come nel resto di FuegoLAB.
 */

/** Un giorno del viaggio. */
export interface TripDay {
  id: string;
  title: string;
  subtitle: string | null;
  zones: string | null;
  /** Data di calendario in forma testuale (es. «2026-07-12»), come la scrive l'utente. */
  dateStr: string | null;
  /** Nome del giorno («Sabato»), separato dalla data: in Viaggetto era così. */
  dayName: string | null;
  /** Ancora geografica del giorno: indirizzo e coordinate. */
  anchorAddress: string | null;
  anchorLat: number | null;
  anchorLng: number | null;
  /**
   * `true` = coordinate stimate da Nominatim (ticket 249): pin approssimativo, la UI lo
   * etichetta «posizione stimata» (ticket 251). `false` = coordinate esatte (scelte a mano
   * o da Google Maps).
   */
  anchorApprox: boolean;
  sortOrder: number;
  createdAt: string;
}

/**
 * I dati del **POI** di una tappa, presi dallo store del Core (`places`, ticket 244): è
 * quello che la pipeline keyless (243/249) ha portato a casa. La UI (ticket 251) mostra
 * l'indirizzo locale come principale e quello EN come secondario, gli orari nel dettaglio,
 * rating e recensioni **senza attribuzione**, le foto (`photos`) e l'etichetta «posizione
 * stimata» quando `approx`.
 *
 * I campi assenti dal record sono `null` (o lista vuota per `photos`): mai buchi che
 * costringono il web a distinguere fra `undefined` e `null`.
 */
export interface TripStagePlace {
  name: string | null;
  /** Indirizzo in lingua locale (via + civico, città): il principale in UI. */
  addressLocal: string;
  /** Traduzione EN/IT (dallo scraping Maps), secondaria; `null` se non c'era. */
  addressEn: string | null;
  /** Orari normalizzati (giorni/ore, già in italiano), `null` se non ci sono. */
  hours: string[] | null;
  rating: number | null;
  reviews: number | null;
  /** URL `http(s)` delle foto: 1 in card + fino a 10 nel visore (proxy byte invariato). */
  photos: string[];
  /** `true` = pin stimato da Nominatim (nessuna scheda Google Maps esatta). */
  approx: boolean;
}

/** Una tappa di un giorno. */
export interface TripStage {
  id: string;
  dayId: string;
  sortOrder: number;
  timeSlot: string | null;
  icon: string | null;
  activityTitle: string;
  description: string | null;
  lat: number | null;
  lng: number | null;
  locationAddress: string | null;
  /** `place_id` Google del posto (da `google_maps_place`): `null` per le tappe senza posto risolto. */
  placeId: string | null;
  /** I sotto-passi della tappa (in Viaggetto: `sub_steps`, json). */
  subSteps: string[];
  imageUrl: string | null;
  /**
   * I dati del POI (ticket 251): presente quando `placeId` trova un record nello store
   * del Core, altrimenti `null` (tappa senza posto risolto o store senza quel posto).
   */
  place?: TripStagePlace | null;
  createdAt: string;
}

/**
 * Un documento (biglietto, prenotazione) agganciato a una tappa.
 *
 * `file` è un **path relativo al workspace dell'istanza**, dentro `inbox/` o `out/`
 * (es. `inbox/biglietto-treno.pdf`). Non è un URL né un bucket: il file vive su disco nel
 * workspace condiviso da agenti e membri dell'istanza (ticket 177).
 */
export interface TripDocument {
  id: string;
  stageId: string;
  file: string;
  fileName: string;
  fileType: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Richieste (corpi delle rotte e ingressi del servizio)
// ---------------------------------------------------------------------------

export interface CreateTripDayInput {
  title: string;
  subtitle?: string | null;
  zones?: string | null;
  dateStr?: string | null;
  dayName?: string | null;
  anchorAddress?: string | null;
  anchorLat?: number | null;
  anchorLng?: number | null;
  anchorApprox?: boolean;
  /** Assente = in coda ai giorni esistenti. */
  sortOrder?: number;
}

export interface UpdateTripDayInput {
  title?: string;
  subtitle?: string | null;
  zones?: string | null;
  dateStr?: string | null;
  dayName?: string | null;
  anchorAddress?: string | null;
  anchorLat?: number | null;
  anchorLng?: number | null;
  anchorApprox?: boolean;
  sortOrder?: number;
}

export interface CreateTripStageInput {
  dayId: string;
  activityTitle: string;
  description?: string | null;
  timeSlot?: string | null;
  icon?: string | null;
  lat?: number | null;
  lng?: number | null;
  locationAddress?: string | null;
  placeId?: string | null;
  subSteps?: string[];
  imageUrl?: string | null;
  /** Assente = in coda alle tappe del giorno. */
  sortOrder?: number;
}

export interface UpdateTripStageInput {
  /** Sposta la tappa in un altro giorno della stessa istanza. */
  dayId?: string;
  sortOrder?: number;
  timeSlot?: string | null;
  icon?: string | null;
  activityTitle?: string;
  description?: string | null;
  lat?: number | null;
  lng?: number | null;
  locationAddress?: string | null;
  placeId?: string | null;
  subSteps?: string[];
  imageUrl?: string | null;
}

export interface CreateTripDocumentInput {
  stageId: string;
  /** Path relativo al workspace dell'istanza (`inbox/…` o `out/…`). */
  file: string;
  fileName: string;
  fileType: string;
}

// ---------------------------------------------------------------------------
// Proposte HITL del Pianificatore (ticket 178)
// ---------------------------------------------------------------------------

/**
 * Una **tappa proposta**: gli stessi campi della tappa, più il link a Google Maps
 * (ticket 213). Il link viaggia nel payload della proposta — la card lo mostra e lo si
 * può aprire — ma **non** è una colonna: si ricalcola da titolo, indirizzo, coordinate e
 * `place_id` (che invece si salva: colonna `place_id` di `trips_stages`).
 */
export interface TripsStageDraft {
  activityTitle: string;
  description?: string | null;
  timeSlot?: string | null;
  icon?: string | null;
  lat?: number | null;
  lng?: number | null;
  locationAddress?: string | null;
  /** `place_id` Google del posto: finisce in `trips_stages.place_id` alla conferma. */
  placeId?: string | null;
  subSteps?: string[];
  imageUrl?: string | null;
  /** Link a Google Maps (`core/places/links.ts`): `search/?api=1&query=…&query_place_id=…`. */
  mapsUrl?: string | null;
}

/**
 * Un passo del piano proposto dal Pianificatore (`trips.itinerary`).
 *
 * `label` è la riga leggibile che la card mostra («+ Tappa: «Pranzo da Nino» — Via Roma 1»):
 * il commit la ignora, la usa solo chi legge il piano. `key`/`dayKey` legano fra loro i
 * passi dello **stesso** piano: `create_day` con `key: "g1"` e le tappe che lo citano,
 * così una proposta di più giorni nasce e si riempie in un colpo solo.
 */
export type TripsOperation =
  | {
      op: "create_day";
      label: string;
      key?: string;
      title: string;
      subtitle?: string | null;
      zones?: string | null;
      dateStr?: string | null;
      dayName?: string | null;
      anchorAddress?: string | null;
      anchorLat?: number | null;
      anchorLng?: number | null;
      anchorApprox?: boolean;
    }
  | {
      op: "update_trip_day";
      label: string;
      dayId: string;
      title?: string;
      subtitle?: string | null;
      zones?: string | null;
      dateStr?: string | null;
      dayName?: string | null;
      anchorAddress?: string | null;
      anchorLat?: number | null;
      anchorLng?: number | null;
      anchorApprox?: boolean;
      sortOrder?: number;
    }
  | {
      op: "delete_trip_day";
      label: string;
      dayId: string;
      /** Solo per la card: il titolo del giorno che sparisce. */
      title?: string | null;
    }
  | ({
      op: "add_trip_stage";
      label: string;
      dayId?: string;
      dayKey?: string;
      sortOrder?: number;
    } & TripsStageDraft)
  | {
      op: "update_trip_stage";
      label: string;
      stageId: string;
      dayId?: string;
      sortOrder?: number;
      timeSlot?: string | null;
      icon?: string | null;
      activityTitle?: string;
      description?: string | null;
      lat?: number | null;
      lng?: number | null;
      locationAddress?: string | null;
      placeId?: string | null;
      subSteps?: string[];
      imageUrl?: string | null;
      mapsUrl?: string | null;
    }
  | {
      op: "delete_trip_stage";
      label: string;
      stageId: string;
      activityTitle?: string | null;
    }
  | {
      op: "move_trip_stage";
      label: string;
      stageId: string;
      targetDayId: string;
      sortOrder?: number;
    };

/** Il payload della proposta `trips.itinerary`: una riga leggibile e i passi da applicare. */
export interface TripsItineraryPayload {
  summary: string;
  operations: TripsOperation[];
}

/** L'esito del commit: gli id toccati, per la ricevuta della card. */
export interface TripsItineraryResult {
  summary: string;
  createdDayIds: string[];
  updatedDayIds: string[];
  deletedDayIds: string[];
  createdStageIds: string[];
  updatedStageIds: string[];
  deletedStageIds: string[];
  /** Tappe rimaste senza coordinate (geocodifica non riuscita o rimandata). */
  ungeocodedStageIds: string[];
}
