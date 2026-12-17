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
  sortOrder: number;
  createdAt: string;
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
  /** I sotto-passi della tappa (in Viaggetto: `sub_steps`, json). */
  subSteps: string[];
  imageUrl: string | null;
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
