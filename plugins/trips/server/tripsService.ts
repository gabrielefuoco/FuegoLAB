import fs from "node:fs";
import path from "node:path";
import { and, asc, desc, eq } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import type { HitlTransaction } from "@core/hitl/handlerTypes";
import { AppError } from "@core/http/errors";
import {
  defaultNominatimClient,
  findStoredPlaceByPlaceId,
  type NominatimClient,
  type NominatimPlace,
  type PlaceRecord,
} from "@core/places";
import { isInsideWorkspace, workspaceDirFor } from "@core/workspace/paths";
import type {
  CreateTripDayInput,
  CreateTripDocumentInput,
  CreateTripStageInput,
  TripDay,
  TripDocument,
  TripStage,
  TripStagePlace,
  UpdateTripDayInput,
  UpdateTripStageInput,
} from "../types";
import { formatHoursIt } from "./hours";
import { tripsDays, tripsDocuments, tripsStages } from "./schema";

/**
 * Servizio del plugin Viaggi (ticket 177): CRUD di giorni, tappe e documenti, **sempre
 * scoped sull'istanza**. Porta il CRUD di Viaggetto (`services/dbService.ts`) sul DB del
 * Core: qui non ci sono Supabase, RLS né bucket.
 *
 * Ogni query filtra `instance_id`: un id di un'altra istanza non esiste (404), non è
 * "vietato" (403). Il viaggio è l'istanza, quindi non c'è un `tripId`.
 *
 * I documenti sono un **riferimento a un file del workspace dell'istanza** (`inbox/` o
 * `out/`): il path è relativo, validato (niente traversal, niente path assoluti, niente
 * symlink che escono dal workspace) e il file deve esistere davvero.
 */
export type TripsDatabase = typeof defaultDb;

/**
 * Le coordinate di un'ancora risolte da Nominatim: **sempre** approssimative (`approx`),
 * cioè un pin stimato da OSM e non la scheda esatta di Google Maps.
 */
export interface AnchorCoordinates {
  lat: number;
  lng: number;
  approx: boolean;
}

/**
 * Geocodifica di un indirizzo (ticket 249): `null` = niente coordinate (zero risultati,
 * rete giù). Non lancia mai: un'ancora senza coordinate è meglio di un 500.
 */
export type GeocodeAddress = (query: string) => Promise<{ lat: number; lng: number } | null>;

/**
 * L'indirizzo come lo scrive una persona (`Via Roma 1, Tropea`) → i pezzi che Nominatim
 * vuole separati: via/civico da una parte, città (in lingua originale) dall'altra. Senza
 * la città la query normalizzata perderebbe il comune.
 */
export function splitNominatimAddress(raw: string): { address: string; city?: string } {
  const [first, ...rest] = raw.split(",");
  const address = (first ?? "").trim();
  const city = rest.join(",").trim();
  return city ? { address, city } : { address: raw.trim() };
}

/** Il geocoder Nominatim (keyless) su un client iniettato: usato dai tool e dai test. */
export function nominatimGeocode(client: NominatimClient): GeocodeAddress {
  return async (query) => {
    const place = await geocodeTripAddress(client, query);
    return place ? { lat: place.lat, lng: place.lon } : null;
  };
}

/**
 * Unico punto che spezza l'indirizzo (`via, città`) e chiama Nominatim: lo usano rotte,
 * tool del Pianificatore e servizio, così la normalizzazione resta una sola.
 */
export function geocodeTripAddress(
  client: NominatimClient,
  raw: string,
): Promise<NominatimPlace | null> {
  return client.geocode(splitNominatimAddress(raw));
}

/** I campi dell'ancora di un giorno da geocodificare (UI: indirizzo a mano). */
export interface DayAnchorInput {
  anchorAddress?: string | null;
  anchorLat?: number | null;
  anchorLng?: number | null;
}

/**
 * Lookup del **POI** nello store del Core (ticket 244/251) per `place_id`: `null` se il
 * posto non c'è. Iniettabile nei test (niente DB del Core); default lo store condiviso.
 */
export type PlaceLookup = (placeId: string) => PlaceRecord | null;

export interface TripsServiceDeps {
  db?: TripsDatabase;
  /** Cartella dati: i workspace stanno in `<dataDir>/workspaces/<instanceId>`. Default: `DATA_DIR`. */
  dataDir?: string;
  /** Orologio (test): default `new Date()`. */
  now?: () => Date;
  /** Geocodifica delle ancore iniettabile (test): default Nominatim condiviso (245). */
  geocode?: GeocodeAddress;
  /** Lookup dei POI iniettabile (test): default lo store condiviso del Core (251). */
  placeLookup?: PlaceLookup;
}

export interface ResolvedDocumentFile {
  /** Path assoluto del file dentro il workspace dell'istanza. */
  path: string;
  fileName: string;
  fileType: string;
}

export interface TripsService {
  listDays(instanceId: string): TripDay[];
  createDay(instanceId: string, input: CreateTripDayInput): TripDay;
  updateDay(instanceId: string, dayId: string, patch: UpdateTripDayInput): TripDay | null;
  deleteDay(instanceId: string, dayId: string): boolean;

  listStages(instanceId: string, dayId?: string): TripStage[];
  /**
   * Le coordinate dell'**ancora del giorno** scritta a mano dalla UI (QA giro 3, D6):
   * geocodifica `anchorAddress` con **Nominatim** (keyless) e torna coordinate `approx`.
   * `null` = niente da fare (nessun indirizzo, coordinate già presenti, indirizzo invariato
   * in una PATCH, o ricerca fallita): il giorno si salva lo stesso, senza pin.
   *
   * Le **tappe** non si geocodificano qui (ticket 243/249): o hanno coordinate esplicite
   * (dalla scheda `google_maps_place`) o restano senza pin.
   */
  geocodeDayAnchor(
    instanceId: string,
    input: DayAnchorInput,
    /** Presente in una PATCH: non rifà la ricerca se l'indirizzo non è cambiato. */
    dayId?: string,
  ): Promise<AnchorCoordinates | null>;
  createStage(instanceId: string, input: CreateTripStageInput): TripStage;
  updateStage(
    instanceId: string,
    stageId: string,
    patch: UpdateTripStageInput,
  ): TripStage | null;
  deleteStage(instanceId: string, stageId: string): boolean;

  listDocuments(instanceId: string, stageId?: string): TripDocument[];
  createDocument(instanceId: string, input: CreateTripDocumentInput): TripDocument;
  deleteDocument(instanceId: string, documentId: string): boolean;
  /** Il file di un documento dell'istanza, pronto da servire. `null` = non c'è (404). */
  resolveDocumentFile(instanceId: string, documentId: string): ResolvedDocumentFile | null;

  /**
   * Esegue `fn` con il servizio legato alla **transazione** `tx` (ticket 178): lo usano gli
   * handler HITL, che devono fare tutte le scritture del piano dentro un solo commit.
   * Come in `books`: `fn` è sincrona, perché dentro `db.transaction` non si sospende.
   */
  withTx<T>(tx: HitlTransaction, fn: () => T): T;
}

/**
 * Le uniche cartelle del workspace in cui può vivere un documento di viaggio: i file che
 * l'utente passa all'agente (`inbox/`) e quelli che l'agente consegna (`out/`). `notes/`,
 * `scripts/` e `skills/` sono roba di lavoro, non allegati del viaggio.
 */
export const DOCUMENT_DIRS = ["inbox", "out"] as const;

/**
 * Normalizza il riferimento a un file del workspace. Restituisce il path relativo con
 * separatore `/` oppure `null` se non è un documento ammissibile:
 *
 * - relativo (niente `/` iniziale, niente `C:`), separatore `/`;
 * - dentro `inbox/` o `out/` (almeno due segmenti);
 * - nessun segmento vuoto, `.` o `..` — così `inbox/../../etc/passwd` non passa;
 * - nessun backslash e nessun NUL (non si aggira il controllo su Windows).
 */
export function normalizeDocumentFile(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.includes("\0") || trimmed.includes("\\")) return null;
  if (trimmed.startsWith("/") || /^[a-zA-Z]:/.test(trimmed)) return null;
  const segments = trimmed.split("/");
  if (segments.length < 2) return null;
  for (const segment of segments) {
    if (segment.length === 0 || segment === "." || segment === "..") return null;
  }
  if (!(DOCUMENT_DIRS as readonly string[]).includes(segments[0]!)) return null;
  return segments.join("/");
}

function requireText(value: string | null | undefined, message: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed.length === 0) {
    throw new AppError("VALIDATION", message, 400);
  }
  return trimmed;
}

/** Testo nullable: `null`/vuoto/assente → `null`, altrimenti trim. */
function nullableText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function nullableNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeSubSteps(value: string[] | undefined): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((step) => (typeof step === "string" ? step.trim() : ""))
    .filter((step) => step.length > 0);
}

function parseSubSteps(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((step): step is string => typeof step === "string");
  } catch {
    return [];
  }
}

function toDayDto(row: typeof tripsDays.$inferSelect): TripDay {
  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    zones: row.zones,
    dateStr: row.dateStr,
    dayName: row.dayName,
    anchorAddress: row.anchorAddress,
    anchorLat: row.anchorLat,
    anchorLng: row.anchorLng,
    anchorApprox: row.anchorApprox,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Il record dello store → i campi del POI che il DTO della tappa espone (ticket 251). */
function toStagePlace(record: PlaceRecord): TripStagePlace {
  return {
    name: record.name ?? null,
    addressLocal: record.addressLocal,
    addressEn: record.addressEn ?? null,
    hours: formatHoursIt(record.hours),
    rating: record.rating ?? null,
    reviews: record.reviews ?? null,
    photos: record.photos ?? [],
    approx: Boolean(record.approx),
  };
}

function toStageDto(
  row: typeof tripsStages.$inferSelect,
  place: TripStagePlace | null = null,
): TripStage {
  return {
    id: row.id,
    dayId: row.dayId,
    sortOrder: row.sortOrder,
    timeSlot: row.timeSlot,
    icon: row.icon,
    activityTitle: row.activityTitle,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    locationAddress: row.locationAddress,
    placeId: row.placeId,
    subSteps: parseSubSteps(row.subStepsJson),
    imageUrl: row.imageUrl,
    place,
    createdAt: row.createdAt.toISOString(),
  };
}

function toDocumentDto(row: typeof tripsDocuments.$inferSelect): TripDocument {
  return {
    id: row.id,
    stageId: row.stageId,
    file: row.file,
    fileName: row.fileName,
    fileType: row.fileType,
    createdAt: row.createdAt.toISOString(),
  };
}

/** `true` se `target` è un file che, anche dopo gli eventuali symlink, sta in `workspaceDir`. */
function isRealFileInsideWorkspace(workspaceDir: string, target: string): boolean {
  try {
    if (!fs.statSync(target).isFile()) return false;
    const realRoot = fs.realpathSync(workspaceDir);
    const realTarget = fs.realpathSync(target);
    return isInsideWorkspace(realRoot, realTarget);
  } catch {
    return false;
  }
}

const INVALID_DOCUMENT_PATH =
  "Percorso del documento non valido: usa un file relativo dentro inbox/ o out/ dell'istanza";

/**
 * La geocodifica di default (ticket 245/249): **Nominatim**, nessuna chiave, un solo
 * endpoint OSM. Qualunque errore — zero risultati, rete giù — vale `null`: il giorno nasce
 * comunque e senza pin.
 */
function defaultGeocode(): GeocodeAddress {
  return async (query) => {
    try {
      const place = await geocodeTripAddress(defaultNominatimClient, query);
      return place ? { lat: place.lat, lng: place.lon } : null;
    } catch {
      return null;
    }
  };
}

export function createTripsService(deps: TripsServiceDeps = {}): TripsService {
  let database = deps.db ?? defaultDb;
  const dataDir = deps.dataDir;
  const now = deps.now ?? (() => new Date());
  const geocode = deps.geocode ?? defaultGeocode();
  const lookupPlace = deps.placeLookup ?? findStoredPlaceByPlaceId;

  /**
   * Il POI della tappa (ticket 251): `null` se la tappa non ha `placeId`, se lo store non
   * ha quel posto o se il lookup non risponde — la tappa resta valida lo stesso.
   */
  function stagePlaceOf(placeId: string | null): TripStagePlace | null {
    const key = placeId?.trim();
    if (!key) return null;
    try {
      const record = lookupPlace(key);
      return record ? toStagePlace(record) : null;
    } catch {
      return null;
    }
  }

  /** `<dataDir>/workspaces/<instanceId>`, o `null` se l'id non è un segmento valido. */
  function workspaceDirOf(instanceId: string): string | null {
    try {
      return workspaceDirFor(instanceId, dataDir);
    } catch {
      return null;
    }
  }

  function requireDay(instanceId: string, dayId: string): string {
    const row = database
      .select({ id: tripsDays.id })
      .from(tripsDays)
      .where(and(eq(tripsDays.instanceId, instanceId), eq(tripsDays.id, dayId)))
      .get();
    if (!row) throw new AppError("NOT_FOUND", "Giorno non trovato", 404);
    return row.id;
  }

  function requireStage(instanceId: string, stageId: string): string {
    const row = database
      .select({ id: tripsStages.id })
      .from(tripsStages)
      .where(and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.id, stageId)))
      .get();
    if (!row) throw new AppError("NOT_FOUND", "Tappa non trovata", 404);
    return row.id;
  }

  function nextDaySortOrder(instanceId: string): number {
    const row = database
      .select({ sortOrder: tripsDays.sortOrder })
      .from(tripsDays)
      .where(eq(tripsDays.instanceId, instanceId))
      .orderBy(desc(tripsDays.sortOrder))
      .limit(1)
      .get();
    return row ? row.sortOrder + 1 : 0;
  }

  function nextStageSortOrder(instanceId: string, dayId: string): number {
    const row = database
      .select({ sortOrder: tripsStages.sortOrder })
      .from(tripsStages)
      .where(and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.dayId, dayId)))
      .orderBy(desc(tripsStages.sortOrder))
      .limit(1)
      .get();
    return row ? row.sortOrder + 1 : 0;
  }

  /**
   * Valida e risolve il file di un documento **dentro il workspace dell'istanza**. Il file
   * deve esistere: un documento che punta al vuoto non è un documento.
   */
  function resolveExistingFile(instanceId: string, raw: string): string {
    const normalized = normalizeDocumentFile(raw);
    if (!normalized) {
      throw new AppError("VALIDATION", INVALID_DOCUMENT_PATH, 400);
    }
    const workspaceDir = workspaceDirOf(instanceId);
    if (!workspaceDir) {
      throw new AppError("VALIDATION", INVALID_DOCUMENT_PATH, 400);
    }
    const target = path.resolve(workspaceDir, normalized);
    if (!isInsideWorkspace(workspaceDir, target) || !isRealFileInsideWorkspace(workspaceDir, target)) {
      throw new AppError(
        "VALIDATION",
        "File non trovato nel workspace dell'istanza (deve stare in inbox/ o out/)",
        400,
      );
    }
    return normalized;
  }

  return {
    withTx(tx, fn) {
      const previous = database;
      database = tx as unknown as TripsDatabase;
      try {
        return fn();
      } finally {
        database = previous;
      }
    },

    // ------------------------------------------------------------------ giorni
    listDays(instanceId) {
      return database
        .select()
        .from(tripsDays)
        .where(eq(tripsDays.instanceId, instanceId))
        .orderBy(asc(tripsDays.sortOrder), asc(tripsDays.createdAt), asc(tripsDays.id))
        .all()
        .map(toDayDto);
    },

    createDay(instanceId, input) {
      const title = requireText(input.title, "Titolo del giorno mancante");
      const row = database
        .insert(tripsDays)
        .values({
          id: crypto.randomUUID(),
          instanceId,
          title,
          subtitle: nullableText(input.subtitle),
          zones: nullableText(input.zones),
          dateStr: nullableText(input.dateStr),
          dayName: nullableText(input.dayName),
          anchorAddress: nullableText(input.anchorAddress),
          anchorLat: nullableNumber(input.anchorLat),
          anchorLng: nullableNumber(input.anchorLng),
          anchorApprox: input.anchorApprox ?? false,
          sortOrder: input.sortOrder ?? nextDaySortOrder(instanceId),
          createdAt: now(),
        })
        .returning()
        .get();
      return toDayDto(row!);
    },

    updateDay(instanceId, dayId, patch) {
      const existing = database
        .select()
        .from(tripsDays)
        .where(and(eq(tripsDays.instanceId, instanceId), eq(tripsDays.id, dayId)))
        .get();
      if (!existing) return null;

      const updates: Partial<typeof tripsDays.$inferInsert> = {};
      if (patch.title !== undefined) {
        updates.title = requireText(patch.title, "Titolo del giorno mancante");
      }
      if (patch.subtitle !== undefined) updates.subtitle = nullableText(patch.subtitle);
      if (patch.zones !== undefined) updates.zones = nullableText(patch.zones);
      if (patch.dateStr !== undefined) updates.dateStr = nullableText(patch.dateStr);
      if (patch.dayName !== undefined) updates.dayName = nullableText(patch.dayName);
      if (patch.anchorAddress !== undefined) {
        updates.anchorAddress = nullableText(patch.anchorAddress);
      }
      if (patch.anchorLat !== undefined) {
        updates.anchorLat = nullableNumber(patch.anchorLat);
      }
      if (patch.anchorLng !== undefined) {
        updates.anchorLng = nullableNumber(patch.anchorLng);
      }
      if (patch.anchorApprox !== undefined) updates.anchorApprox = patch.anchorApprox;
      if (patch.sortOrder !== undefined) updates.sortOrder = patch.sortOrder;

      if (Object.keys(updates).length === 0) return toDayDto(existing);

      const row = database
        .update(tripsDays)
        .set(updates)
        .where(and(eq(tripsDays.instanceId, instanceId), eq(tripsDays.id, dayId)))
        .returning()
        .get();
      return row ? toDayDto(row) : null;
    },

    deleteDay(instanceId, dayId) {
      const deleted = database
        .delete(tripsDays)
        .where(and(eq(tripsDays.instanceId, instanceId), eq(tripsDays.id, dayId)))
        .returning({ id: tripsDays.id })
        .get();
      // Le tappe e i documenti del giorno se ne vanno per FK (`ON DELETE cascade`).
      return Boolean(deleted);
    },

    // ------------------------------------------------------------------ tappe
    listStages(instanceId, dayId) {
      const where = dayId
        ? and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.dayId, dayId))
        : eq(tripsStages.instanceId, instanceId);
      return database
        .select()
        .from(tripsStages)
        .where(where)
        .orderBy(asc(tripsStages.sortOrder), asc(tripsStages.createdAt), asc(tripsStages.id))
        .all()
        .map((row) => toStageDto(row, stagePlaceOf(row.placeId)));
    },

    async geocodeDayAnchor(instanceId, input, dayId) {
      const givenLat = nullableNumber(input.anchorLat);
      const givenLng = nullableNumber(input.anchorLng);
      if (givenLat !== null || givenLng !== null) return null;
      const address = nullableText(input.anchorAddress);
      if (!address) return null;
      if (dayId) {
        const existing = database
          .select()
          .from(tripsDays)
          .where(and(eq(tripsDays.instanceId, instanceId), eq(tripsDays.id, dayId)))
          .get();
        if (!existing) return null;
        if (
          existing.anchorAddress === address &&
          existing.anchorLat !== null &&
          existing.anchorLng !== null
        ) {
          return null;
        }
      }
      let resolved: { lat: number; lng: number } | null = null;
      try {
        resolved = await geocode(address);
      } catch {
        return null;
      }
      if (!resolved) return null;
      const lat = nullableNumber(resolved.lat);
      const lng = nullableNumber(resolved.lng);
      if (lat === null || lng === null) return null;
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      // Le coordinate dell'ancora vengono da Nominatim: pin approssimativo, sempre.
      return { lat, lng, approx: true };
    },

    createStage(instanceId, input) {
      // Il giorno deve essere di **questa** istanza: un id indovinato vale 404.
      const dayId = requireDay(instanceId, input.dayId);
      const activityTitle = requireText(
        input.activityTitle,
        "Titolo della tappa mancante",
      );
      const row = database
        .insert(tripsStages)
        .values({
          id: crypto.randomUUID(),
          instanceId,
          dayId,
          sortOrder: input.sortOrder ?? nextStageSortOrder(instanceId, dayId),
          timeSlot: nullableText(input.timeSlot),
          icon: nullableText(input.icon),
          activityTitle,
          description: nullableText(input.description),
          lat: nullableNumber(input.lat),
          lng: nullableNumber(input.lng),
          locationAddress: nullableText(input.locationAddress),
          placeId: nullableText(input.placeId),
          subStepsJson: JSON.stringify(normalizeSubSteps(input.subSteps)),
          imageUrl: nullableText(input.imageUrl),
          createdAt: now(),
        })
        .returning()
        .get();
      return toStageDto(row!, stagePlaceOf(row!.placeId));
    },

    updateStage(instanceId, stageId, patch) {
      const existing = database
        .select()
        .from(tripsStages)
        .where(and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.id, stageId)))
        .get();
      if (!existing) return null;

      const updates: Partial<typeof tripsStages.$inferInsert> = {};
      if (patch.dayId !== undefined && patch.dayId !== existing.dayId) {
        // Spostare una tappa in un giorno di un'altra istanza non è un modo di esportarla.
        updates.dayId = requireDay(instanceId, patch.dayId);
      }
      if (patch.sortOrder !== undefined) updates.sortOrder = patch.sortOrder;
      if (patch.timeSlot !== undefined) updates.timeSlot = nullableText(patch.timeSlot);
      if (patch.icon !== undefined) updates.icon = nullableText(patch.icon);
      if (patch.activityTitle !== undefined) {
        updates.activityTitle = requireText(
          patch.activityTitle,
          "Titolo della tappa mancante",
        );
      }
      if (patch.description !== undefined) {
        updates.description = nullableText(patch.description);
      }
      if (patch.lat !== undefined) updates.lat = nullableNumber(patch.lat);
      if (patch.lng !== undefined) updates.lng = nullableNumber(patch.lng);
      if (patch.locationAddress !== undefined) {
        updates.locationAddress = nullableText(patch.locationAddress);
      }
      if (patch.placeId !== undefined) updates.placeId = nullableText(patch.placeId);
      if (patch.subSteps !== undefined) {
        updates.subStepsJson = JSON.stringify(normalizeSubSteps(patch.subSteps));
      }
      if (patch.imageUrl !== undefined) updates.imageUrl = nullableText(patch.imageUrl);

      if (Object.keys(updates).length === 0) {
        return toStageDto(existing, stagePlaceOf(existing.placeId));
      }

      const row = database
        .update(tripsStages)
        .set(updates)
        .where(and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.id, stageId)))
        .returning()
        .get();
      return row ? toStageDto(row, stagePlaceOf(row.placeId)) : null;
    },

    deleteStage(instanceId, stageId) {
      const deleted = database
        .delete(tripsStages)
        .where(and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.id, stageId)))
        .returning({ id: tripsStages.id })
        .get();
      return Boolean(deleted);
    },

    // -------------------------------------------------------------- documenti
    listDocuments(instanceId, stageId) {
      const where = stageId
        ? and(
            eq(tripsDocuments.instanceId, instanceId),
            eq(tripsDocuments.stageId, stageId),
          )
        : eq(tripsDocuments.instanceId, instanceId);
      return database
        .select()
        .from(tripsDocuments)
        .where(where)
        .orderBy(desc(tripsDocuments.createdAt), asc(tripsDocuments.id))
        .all()
        .map(toDocumentDto);
    },

    createDocument(instanceId, input) {
      const stageId = requireStage(instanceId, input.stageId);
      const fileName = requireText(input.fileName, "Nome del file mancante");
      const fileType = requireText(input.fileType, "Tipo del file mancante");
      const file = resolveExistingFile(instanceId, input.file);
      const row = database
        .insert(tripsDocuments)
        .values({
          id: crypto.randomUUID(),
          instanceId,
          stageId,
          file,
          fileName,
          fileType,
          createdAt: now(),
        })
        .returning()
        .get();
      return toDocumentDto(row!);
    },

    deleteDocument(instanceId, documentId) {
      const deleted = database
        .delete(tripsDocuments)
        .where(
          and(
            eq(tripsDocuments.instanceId, instanceId),
            eq(tripsDocuments.id, documentId),
          ),
        )
        .returning({ id: tripsDocuments.id })
        .get();
      // Si toglie il riferimento, non il file: quello vive nel workspace dell'istanza (è
      // anche dell'utente e dell'agente) e cancellarlo sarebbe una perdita silenziosa.
      return Boolean(deleted);
    },

    resolveDocumentFile(instanceId, documentId) {
      const row = database
        .select()
        .from(tripsDocuments)
        .where(
          and(
            eq(tripsDocuments.instanceId, instanceId),
            eq(tripsDocuments.id, documentId),
          ),
        )
        .get();
      if (!row) return null;

      // Il path si rivalida **a ogni lettura**: ciò che è finito in tabella non si fida.
      const normalized = normalizeDocumentFile(row.file);
      if (!normalized) return null;
      const workspaceDir = workspaceDirOf(instanceId);
      if (!workspaceDir) return null;
      const target = path.resolve(workspaceDir, normalized);
      if (!isInsideWorkspace(workspaceDir, target)) return null;
      if (!isRealFileInsideWorkspace(workspaceDir, target)) return null;

      return { path: target, fileName: row.fileName, fileType: row.fileType };
    },
  };
}
