import fs from "node:fs";
import path from "node:path";
import { and, asc, desc, eq } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import type { HitlTransaction } from "@core/hitl/handlerTypes";
import { AppError } from "@core/http/errors";
import type { PlacesClient } from "@core/places";
import { isInsideWorkspace, workspaceDirFor } from "@core/workspace/paths";
import type {
  CreateTripDayInput,
  CreateTripDocumentInput,
  CreateTripStageInput,
  TripDay,
  TripDocument,
  TripStage,
  UpdateTripDayInput,
  UpdateTripStageInput,
} from "../types";
import { resolvePlacesClient } from "./places";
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

/** Le coordinate risolte per una tappa (e il `place_id` Google, quando Places lo dà). */
export interface StageCoordinates {
  lat: number;
  lng: number;
  placeId?: string | null;
}

/**
 * Geocodifica di un indirizzo: `null` = niente coordinate (chiave Places assente, quota
 * finita, zero risultati). Non lancia mai: una tappa senza coordinate è meglio di un 500.
 */
export type GeocodeAddress = (
  query: string,
  bias?: { lat: number; lng: number } | null,
) => Promise<StageCoordinates | null>;

/** I campi del luogo di una tappa che servono per capire se c'è da geocodificare. */
export interface StagePlaceInput {
  locationAddress?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** Il giorno di destinazione (solo in creazione): serve per l'ancora come bias. */
  dayId?: string | null;
}

/** I campi dell'ancora di un giorno da geocodificare (UI: indirizzo a mano). */
export interface DayAnchorInput {
  anchorAddress?: string | null;
  anchorLat?: number | null;
  anchorLng?: number | null;
}

export interface TripsServiceDeps {
  db?: TripsDatabase;
  /** Cartella dati: i workspace stanno in `<dataDir>/workspaces/<instanceId>`. Default: `DATA_DIR`. */
  dataDir?: string;
  /** Orologio (test): default `new Date()`. */
  now?: () => Date;
  /** Servizio Places del Core: default quello condiviso per processo (`places.ts`). */
  places?: PlacesClient;
  /** Geocodifica iniettabile (test): default `places` + `searchText`. */
  geocode?: GeocodeAddress;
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
   * Le coordinate da salvare per una tappa quando l'utente non ne ha scelte: geocodifica
   * `locationAddress` con Places. `null` = non c'è niente da risolvere (nessun indirizzo,
   * coordinate già presenti, indirizzo invariato in una PATCH, o ricerca fallita): la
   * tappa si salva lo stesso, eventualmente «senza coordinate».
   */
  geocodeStage(
    instanceId: string,
    input: StagePlaceInput,
    /** Presente in una PATCH: serve a non rifare la ricerca se l'indirizzo non è cambiato. */
    stageId?: string,
  ): Promise<StageCoordinates | null>;
  /** Come geocodeStage, per l'ancora del giorno scritta a mano dalla UI (QA giro 3, D6). */
  geocodeDayAnchor(
    instanceId: string,
    input: DayAnchorInput,
    /** Presente in una PATCH: non rifà la ricerca se l'indirizzo non è cambiato. */
    dayId?: string,
  ): Promise<StageCoordinates | null>;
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
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
  };
}

function toStageDto(row: typeof tripsStages.$inferSelect): TripStage {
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
 * La geocodifica di default: **una** `searchText` con `maxResults: 1` sul client Places
 * condiviso (la quota vive dentro il client, quindi non se ne crea uno per richiesta).
 * Qualunque errore — `MISSING_API_KEY`, `DAILY_CAP_REACHED`, rete giù — vale `null`: la
 * tappa nasce comunque e la UI la mostra come «Senza coordinate».
 */
function defaultGeocode(places?: PlacesClient): GeocodeAddress {
  return async (query, bias) => {
    try {
      const results = await resolvePlacesClient(places).searchText({
        query,
        maxResults: 1,
        languageCode: "it",
        // Con l'ancora del giorno come preferenza: «Via Indipendenza 1» senza città
        // finiva in Puglia invece che a Bologna (QA giro 3, D3).
        ...(bias
          ? {
              locationBias: {
                circle: { lat: bias.lat, lng: bias.lng, radiusMeters: 60000 },
              },
            }
          : {}),
      });
      const location = results[0]?.location;
      if (!location) return null;
      const placeId = nullableText(results[0]?.placeId);
      return { lat: location.lat, lng: location.lng, ...(placeId ? { placeId } : {}) };
    } catch {
      return null;
    }
  };
}

export function createTripsService(deps: TripsServiceDeps = {}): TripsService {
  let database = deps.db ?? defaultDb;
  const dataDir = deps.dataDir;
  const now = deps.now ?? (() => new Date());
  const geocode = deps.geocode ?? defaultGeocode(deps.places);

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
        .map(toStageDto);
    },

    async geocodeStage(instanceId, input, stageId) {
      // Coordinate esplicite (un suggerimento scelto, o una PATCH che le manda): niente ricerca.
      const givenLat = nullableNumber(input.lat);
      const givenLng = nullableNumber(input.lng);
      if (givenLat !== null || givenLng !== null) return null;

      const address = nullableText(input.locationAddress);
      if (!address) return null;

      if (stageId) {
        const existing = database
          .select()
          .from(tripsStages)
          .where(and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.id, stageId)))
          .get();
        // Tappa inesistente (404 lo dà `updateStage`) o indirizzo invariato con coordinate
        // già buone: non si consuma quota per una PATCH che non tocca il luogo.
        if (!existing) return null;
        if (
          existing.locationAddress === address &&
          existing.lat !== null &&
          existing.lng !== null
        ) {
          return null;
        }
      }

      // Preferenza geografica: l'ancora del giorno della tappa (se c'è).
      const dayId = stageId
        ? database
            .select({ dayId: tripsStages.dayId })
            .from(tripsStages)
            .where(and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.id, stageId)))
            .get()?.dayId ?? null
        : nullableText(input.dayId);
      let bias: { lat: number; lng: number } | null = null;
      if (dayId) {
        const day = database
          .select({ anchorLat: tripsDays.anchorLat, anchorLng: tripsDays.anchorLng })
          .from(tripsDays)
          .where(and(eq(tripsDays.instanceId, instanceId), eq(tripsDays.id, dayId)))
          .get();
        const aLat = nullableNumber(day?.anchorLat);
        const aLng = nullableNumber(day?.anchorLng);
        if (aLat !== null && aLng !== null) bias = { lat: aLat, lng: aLng };
      }

      let resolved: StageCoordinates | null = null;
      try {
        resolved = await geocode(address, bias);
      } catch {
        return null;
      }
      if (!resolved) return null;
      const lat = nullableNumber(resolved.lat);
      const lng = nullableNumber(resolved.lng);
      if (lat === null || lng === null) return null;
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      const placeId = nullableText(resolved.placeId);
      return { lat, lng, ...(placeId ? { placeId } : {}) };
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
      let resolved: StageCoordinates | null = null;
      try {
        resolved = await geocode(address, null);
      } catch {
        return null;
      }
      if (!resolved) return null;
      const lat = nullableNumber(resolved.lat);
      const lng = nullableNumber(resolved.lng);
      if (lat === null || lng === null) return null;
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
      return { lat, lng };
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
      return toStageDto(row!);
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

      if (Object.keys(updates).length === 0) return toStageDto(existing);

      const row = database
        .update(tripsStages)
        .set(updates)
        .where(and(eq(tripsStages.instanceId, instanceId), eq(tripsStages.id, stageId)))
        .returning()
        .get();
      return row ? toStageDto(row) : null;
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
