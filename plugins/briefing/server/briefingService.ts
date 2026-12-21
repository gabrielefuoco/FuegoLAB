import { and, asc, desc, eq, gte, ne } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import { normalizeUrl } from "./feedParser";
import { runFetchJob, type FetchLike } from "./fetchJob";
import { briefingItems, briefingSources } from "./schema";
import type {
  BriefingItemDto,
  BriefingItemView,
  BriefingSourceDto,
  BriefingSourceKind,
  BriefingSourceTier,
  CreateBriefingSourceInput,
  FetchReport,
  ListBriefingItemsOptions,
  UpdateBriefingSourcePatch,
} from "./types";

/**
 * Service del plugin Briefing (ticket 184): CRUD delle fonti per istanza, lettura degli
 * item nuovi e lancio del job di fetch. Ogni query filtra `instanceId` (lo scope è
 * l'istanza, non l'utente) e il `db` ricevuto dal core è lo scoped db del plugin.
 */

export type BriefingDatabase = typeof defaultDb;

export type BriefingSourceRow = typeof briefingSources.$inferSelect;
export type BriefingItemRow = typeof briefingItems.$inferSelect;

const SOURCE_KINDS: readonly BriefingSourceKind[] = ["rss", "youtube"];
const SOURCE_TIERS: readonly BriefingSourceTier[] = ["important", "normal"];
const DEFAULT_ITEMS_LIMIT = 200;
const MAX_ITEMS_LIMIT = 500;

/** Errore di validazione del dominio (la rotta lo traduce in 400 VALIDATION). */
export class BriefingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BriefingValidationError";
  }
}

function isSourceKind(value: unknown): value is BriefingSourceKind {
  return typeof value === "string" && SOURCE_KINDS.includes(value as BriefingSourceKind);
}

function isSourceTier(value: unknown): value is BriefingSourceTier {
  return typeof value === "string" && SOURCE_TIERS.includes(value as BriefingSourceTier);
}

function normalizeSourceName(value: string): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) throw new BriefingValidationError("Il nome della fonte è obbligatorio");
  if (name.length > 200) {
    throw new BriefingValidationError("Il nome della fonte è troppo lungo (max 200)");
  }
  return name;
}

function normalizeSourceUrl(value: string): string {
  const url = normalizeUrl(value);
  if (!url) {
    throw new BriefingValidationError("URL della fonte non valido (serve http o https)");
  }
  return url;
}

function normalizeCategory(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toSourceDto(row: BriefingSourceRow): BriefingSourceDto {
  return {
    id: row.id,
    instanceId: row.instanceId,
    name: row.name,
    url: row.url,
    kind: row.kind,
    tier: row.tier,
    category: row.category,
    active: row.active,
    addedAt: row.addedAt.toISOString(),
    lastFetchAt: row.lastFetchAt ? row.lastFetchAt.toISOString() : null,
    etag: row.etag,
    lastModified: row.lastModified,
    lastError: row.lastError ?? null,
    lastErrorAt: row.lastErrorAt ? row.lastErrorAt.toISOString() : null,
  };
}

function toItemDto(row: BriefingItemRow): BriefingItemDto {
  return {
    id: row.id,
    instanceId: row.instanceId,
    sourceId: row.sourceId,
    guid: row.guid,
    url: row.url,
    title: row.title,
    summary: row.summary,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    fetchedAt: row.fetchedAt.toISOString(),
  };
}

export interface BriefingServiceDeps {
  db?: BriefingDatabase;
  fetchImpl?: FetchLike;
  now?: () => Date;
  /** Passati a `runFetchJob`: attese di retry su 429/5xx e pausa fra le fonti YouTube. */
  retryDelaysMs?: readonly number[];
  youtubePaceMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export function createBriefingService(deps: BriefingServiceDeps = {}) {
  const database = deps.db ?? defaultDb;
  const fetchImpl = deps.fetchImpl;
  const now = deps.now ?? (() => new Date());
  const retry = {
    ...(deps.retryDelaysMs !== undefined ? { retryDelaysMs: deps.retryDelaysMs } : {}),
    ...(deps.youtubePaceMs !== undefined ? { youtubePaceMs: deps.youtubePaceMs } : {}),
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
  };

  function findSourceRow(
    instanceId: string,
    sourceId: string,
  ): BriefingSourceRow | null {
    return (
      database
        .select()
        .from(briefingSources)
        .where(
          and(
            eq(briefingSources.id, sourceId),
            eq(briefingSources.instanceId, instanceId),
          ),
        )
        .get() ?? null
    );
  }

  return {
    listSources(instanceId: string): BriefingSourceDto[] {
      return database
        .select()
        .from(briefingSources)
        .where(eq(briefingSources.instanceId, instanceId))
        .orderBy(asc(briefingSources.addedAt), asc(briefingSources.name), asc(briefingSources.id))
        .all()
        .map(toSourceDto);
    },

    getSource(instanceId: string, sourceId: string): BriefingSourceDto | null {
      const row = findSourceRow(instanceId, sourceId);
      return row ? toSourceDto(row) : null;
    },

    createSource(
      instanceId: string,
      input: CreateBriefingSourceInput,
    ): BriefingSourceDto {
      const name = normalizeSourceName(input.name);
      const url = normalizeSourceUrl(input.url);
      if (!isSourceKind(input.kind)) {
        throw new BriefingValidationError('kind non valido (attesi: "rss" o "youtube")');
      }
      const tier = input.tier ?? "normal";
      if (!isSourceTier(tier)) {
        throw new BriefingValidationError(
          'tier non valido (attesi: "important" o "normal")',
        );
      }
      if (input.active !== undefined && typeof input.active !== "boolean") {
        throw new BriefingValidationError("active deve essere un booleano");
      }

      const duplicate = database
        .select({ id: briefingSources.id })
        .from(briefingSources)
        .where(
          and(
            eq(briefingSources.instanceId, instanceId),
            eq(briefingSources.url, url),
          ),
        )
        .get();
      if (duplicate) {
        throw new BriefingValidationError(
          "Esiste già una fonte con questo URL nell'istanza",
        );
      }

      const inserted = database
        .insert(briefingSources)
        .values({
          id: crypto.randomUUID(),
          instanceId,
          name,
          url,
          kind: input.kind,
          tier,
          category: normalizeCategory(input.category),
          active: input.active ?? true,
          addedAt: now(),
          lastFetchAt: null,
          etag: null,
          lastModified: null,
          lastError: null,
          lastErrorAt: null,
        })
        .returning()
        .get();
      return toSourceDto(inserted);
    },

    updateSource(
      instanceId: string,
      sourceId: string,
      patch: UpdateBriefingSourcePatch,
    ): BriefingSourceDto | null {
      const existing = findSourceRow(instanceId, sourceId);
      if (!existing) return null;

      const changes: Partial<typeof briefingSources.$inferInsert> = {};
      if (patch.name !== undefined) changes.name = normalizeSourceName(patch.name);
      if (patch.url !== undefined) {
        const url = normalizeSourceUrl(patch.url);
        if (url !== existing.url) {
          const duplicate = database
            .select({ id: briefingSources.id })
            .from(briefingSources)
            .where(
              and(
                eq(briefingSources.instanceId, instanceId),
                eq(briefingSources.url, url),
                ne(briefingSources.id, sourceId),
              ),
            )
            .get();
          if (duplicate) {
            throw new BriefingValidationError(
              "Esiste già un'altra fonte con questo URL nell'istanza",
            );
          }
          changes.url = url;
        }
      }
      if (patch.kind !== undefined) {
        if (!isSourceKind(patch.kind)) {
          throw new BriefingValidationError('kind non valido (attesi: "rss" o "youtube")');
        }
        changes.kind = patch.kind;
      }
      if (patch.tier !== undefined) {
        if (!isSourceTier(patch.tier)) {
          throw new BriefingValidationError(
            'tier non valido (attesi: "important" o "normal")',
          );
        }
        changes.tier = patch.tier;
      }
      if (patch.category !== undefined) {
        changes.category = normalizeCategory(patch.category);
      }
      if (patch.active !== undefined) {
        if (typeof patch.active !== "boolean") {
          throw new BriefingValidationError("active deve essere un booleano");
        }
        changes.active = patch.active;
      }

      if (Object.keys(changes).length === 0) return toSourceDto(existing);

      const updated = database
        .update(briefingSources)
        .set(changes)
        .where(
          and(
            eq(briefingSources.id, sourceId),
            eq(briefingSources.instanceId, instanceId),
          ),
        )
        .returning()
        .get();
      return updated ? toSourceDto(updated) : null;
    },

    deleteSource(instanceId: string, sourceId: string): boolean {
      const deleted = database
        .delete(briefingSources)
        .where(
          and(
            eq(briefingSources.id, sourceId),
            eq(briefingSources.instanceId, instanceId),
          ),
        )
        .returning({ id: briefingSources.id })
        .get();
      return Boolean(deleted);
    },

    /**
     * Item dell'istanza, dal più recente (publishedAt, poi fetchedAt). Con `since` si
     * leggono solo gli item scaricati da quella data in poi: sono i «nuovi».
     */
    listItems(
      instanceId: string,
      options: ListBriefingItemsOptions = {},
    ): BriefingItemView[] {
      const conditions = [eq(briefingItems.instanceId, instanceId)];
      if (options.sourceId) {
        conditions.push(eq(briefingItems.sourceId, options.sourceId));
      }
      if (options.since) {
        conditions.push(gte(briefingItems.fetchedAt, options.since));
      }
      if (options.publishedSince) {
        conditions.push(gte(briefingItems.publishedAt, options.publishedSince));
      }

      const requestedLimit = options.limit ?? DEFAULT_ITEMS_LIMIT;
      const limit = Number.isFinite(requestedLimit)
        ? Math.min(Math.max(Math.trunc(requestedLimit), 1), MAX_ITEMS_LIMIT)
        : DEFAULT_ITEMS_LIMIT;

      const rows = database
        .select({
          item: briefingItems,
          sourceName: briefingSources.name,
          sourceKind: briefingSources.kind,
          sourceTier: briefingSources.tier,
          sourceCategory: briefingSources.category,
        })
        .from(briefingItems)
        .innerJoin(
          briefingSources,
          eq(briefingItems.sourceId, briefingSources.id),
        )
        .where(and(...conditions))
        .orderBy(
          desc(briefingItems.publishedAt),
          desc(briefingItems.fetchedAt),
          desc(briefingItems.id),
        )
        .limit(limit)
        .all();

      return rows.map((row) => ({
        ...toItemDto(row.item),
        sourceName: row.sourceName,
        sourceKind: row.sourceKind,
        sourceTier: row.sourceTier,
        sourceCategory: row.sourceCategory,
      }));
    },

    async fetch(
      instanceId: string,
      options: { lookbackHours?: number; maxWindowHours?: number } = {},
    ): Promise<FetchReport> {
      return runFetchJob({
        database,
        instanceId,
        ...(fetchImpl ? { fetchImpl } : {}),
        now: now(),
        ...retry,
        ...(options.lookbackHours !== undefined
          ? { lookbackHours: options.lookbackHours }
          : {}),
        ...(options.maxWindowHours !== undefined
          ? { maxWindowHours: options.maxWindowHours }
          : {}),
      });
    },
  };
}

export type BriefingService = ReturnType<typeof createBriefingService>;

/** Istanza lazy sul db di default: tocca il DB solo quando una query parte davvero. */
export const briefingService = createBriefingService();
