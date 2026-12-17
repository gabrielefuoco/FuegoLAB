import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db as defaultDb } from "@core/db/client";
import {
  mediaChannels,
  mediaCollectionItems,
  mediaCollections,
  mediaItems,
} from "./schema";

export type MediaDatabase = typeof defaultDb;

export type MediaKind = "music" | "video";

export interface MediaItem {
  id: string;
  instanceId: string;
  videoId: string;
  kind: MediaKind;
  title: string;
  artists: string[];
  album: string | null;
  durationMs: number | null;
  channelTitle: string | null;
  thumbnailUrl: string | null;
  firstSeenAt: string;
}

export interface MediaItemInput {
  videoId: string;
  kind: MediaKind;
  title: string;
  artists?: string[];
  album?: string | null;
  durationMs?: number | null;
  channelTitle?: string | null;
  thumbnailUrl?: string | null;
}

export interface MediaCollection {
  id: string;
  instanceId: string;
  name: string;
  description: string | null;
  remotePlaylistId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MediaCollectionInput {
  name: string;
  description?: string | null;
  remotePlaylistId?: string | null;
}

export interface MediaCollectionPatch {
  name?: string;
  description?: string | null;
  remotePlaylistId?: string | null;
}

export interface MediaCollectionItem {
  id: string;
  instanceId: string;
  collectionId: string;
  videoId: string;
  position: number;
  addedAt: string;
}

export interface MediaCollectionItemInput {
  videoId: string;
  position?: number;
}

export interface MediaChannel {
  id: string;
  instanceId: string;
  name: string;
  channelId: string;
  url: string | null;
  active: boolean;
  addedAt: string;
}

export interface MediaChannelInput {
  name: string;
  channelId: string;
  url?: string | null;
  active?: boolean;
}

export interface MediaChannelPatch {
  name?: string;
  channelId?: string;
  url?: string | null;
  active?: boolean;
}

export class MediaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaValidationError";
  }
}

export class MediaConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaConflictError";
  }
}

function safeJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

function requireText(value: string | undefined, field: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new MediaValidationError(`Campo "${field}" obbligatorio.`);
  return trimmed;
}

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toMediaItem(row: typeof mediaItems.$inferSelect): MediaItem {
  return {
    id: row.id,
    instanceId: row.instanceId,
    videoId: row.videoId,
    kind: row.kind,
    title: row.title,
    artists: safeJsonArray(row.artistsJson),
    album: row.album,
    durationMs: row.durationMs,
    channelTitle: row.channelTitle,
    thumbnailUrl: row.thumbnailUrl,
    firstSeenAt: row.firstSeenAt.toISOString(),
  };
}

function toMediaCollection(
  row: typeof mediaCollections.$inferSelect,
): MediaCollection {
  return {
    id: row.id,
    instanceId: row.instanceId,
    name: row.name,
    description: row.description,
    remotePlaylistId: row.remotePlaylistId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toMediaCollectionItem(
  row: typeof mediaCollectionItems.$inferSelect,
): MediaCollectionItem {
  return {
    id: row.id,
    instanceId: row.instanceId,
    collectionId: row.collectionId,
    videoId: row.videoId,
    position: row.position,
    addedAt: row.addedAt.toISOString(),
  };
}

function toMediaChannel(row: typeof mediaChannels.$inferSelect): MediaChannel {
  return {
    id: row.id,
    instanceId: row.instanceId,
    name: row.name,
    channelId: row.channelId,
    url: row.url,
    active: row.active,
    addedAt: row.addedAt.toISOString(),
  };
}

export interface MediaServiceDeps {
  db?: MediaDatabase;
}

export function createMediaService(deps: MediaServiceDeps = {}) {
  // `let`: la transazione HITL (ticket 198) passa da `withTx`, che la sostituisce per la
  // durata di una funzione **sincrona** e la ripristina sempre (come fa `booksService`).
  let database = deps.db ?? defaultDb;

  /**
   * Esegue `fn` sulla transazione `tx` invece che sul db del plugin.
   *
   * `HitlTransaction` non espone `transaction`, ma i metodi di query Drizzle sono identici
   * al db: basta il cast. `fn` è rigorosamente sincrona (nessun `await` può intrecciarsi
   * con altre richieste) e il `finally` ripristina sempre il database di prima.
   */
  function withTx<T>(tx: unknown, fn: () => T): T {
    const previous = database;
    database = tx as MediaDatabase;
    try {
      return fn();
    } finally {
      database = previous;
    }
  }

  // -------------------------------------------------------------------------
  // Catalogo (media_items)
  // -------------------------------------------------------------------------

  /**
   * Inserisce o aggiorna un elemento del catalogo per (instanceId, videoId).
   * `firstSeenAt` non cambia agli aggiornamenti: il catalogo cresce con ciò che si è
   * visto, senza potatura in v1.
   */
  function upsertItem(
    instanceId: string,
    input: MediaItemInput,
  ): MediaItem {
    const videoId = requireText(input.videoId, "videoId");
    const title = requireText(input.title, "title");
    if (input.kind !== "music" && input.kind !== "video") {
      throw new MediaValidationError('Campo "kind" deve essere music o video.');
    }

    const existing = database
      .select()
      .from(mediaItems)
      .where(
        and(
          eq(mediaItems.instanceId, instanceId),
          eq(mediaItems.videoId, videoId),
        ),
      )
      .get();

    if (existing) {
      const updated = database
        .update(mediaItems)
        .set({
          kind: input.kind,
          title,
          artistsJson: JSON.stringify(
            input.artists ?? safeJsonArray(existing.artistsJson),
          ),
          album:
            input.album !== undefined
              ? normalizeOptionalText(input.album)
              : existing.album,
          durationMs:
            input.durationMs !== undefined
              ? input.durationMs
              : existing.durationMs,
          channelTitle:
            input.channelTitle !== undefined
              ? normalizeOptionalText(input.channelTitle)
              : existing.channelTitle,
          thumbnailUrl:
            input.thumbnailUrl !== undefined
              ? normalizeOptionalText(input.thumbnailUrl)
              : existing.thumbnailUrl,
        })
        .where(
          and(
            eq(mediaItems.id, existing.id),
            eq(mediaItems.instanceId, instanceId),
          ),
        )
        .returning()
        .get();
      return toMediaItem(updated!);
    }

    const inserted = database
      .insert(mediaItems)
      .values({
        id: crypto.randomUUID(),
        instanceId,
        videoId,
        kind: input.kind,
        title,
        artistsJson: JSON.stringify(input.artists ?? []),
        album: normalizeOptionalText(input.album),
        durationMs: input.durationMs ?? null,
        channelTitle: normalizeOptionalText(input.channelTitle),
        thumbnailUrl: normalizeOptionalText(input.thumbnailUrl),
        firstSeenAt: new Date(),
      })
      .returning()
      .get();
    return toMediaItem(inserted);
  }

  function listItems(
    instanceId: string,
    filters?: { kind?: MediaKind; q?: string; limit?: number },
  ): MediaItem[] {
    const conditions = [eq(mediaItems.instanceId, instanceId)];
    if (filters?.kind) {
      conditions.push(eq(mediaItems.kind, filters.kind));
    }
    const limit = Math.min(Math.max(filters?.limit ?? 200, 1), 500);
    const rows = database
      .select()
      .from(mediaItems)
      .where(and(...conditions))
      .orderBy(desc(mediaItems.firstSeenAt), asc(mediaItems.title))
      .all();
    let mapped = rows.map(toMediaItem);
    const query = filters?.q?.trim().toLowerCase();
    if (query) {
      mapped = mapped.filter((item) => {
        const haystack = [
          item.title,
          item.album ?? "",
          item.channelTitle ?? "",
          ...item.artists,
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(query);
      });
    }
    return mapped.slice(0, limit);
  }

  function getItemByVideoId(
    instanceId: string,
    videoId: string,
  ): MediaItem | null {
    const row = database
      .select()
      .from(mediaItems)
      .where(
        and(
          eq(mediaItems.instanceId, instanceId),
          eq(mediaItems.videoId, videoId),
        ),
      )
      .get();
    return row ? toMediaItem(row) : null;
  }

  // -------------------------------------------------------------------------
  // Raccolte (media_collections / media_collection_items)
  // -------------------------------------------------------------------------

  function createCollection(
    instanceId: string,
    input: MediaCollectionInput,
  ): MediaCollection {
    const name = requireText(input.name, "name");
    const now = new Date();
    const inserted = database
      .insert(mediaCollections)
      .values({
        id: crypto.randomUUID(),
        instanceId,
        name,
        description: normalizeOptionalText(input.description),
        remotePlaylistId: normalizeOptionalText(input.remotePlaylistId),
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
    return toMediaCollection(inserted);
  }

  function listCollections(instanceId: string): MediaCollection[] {
    return database
      .select()
      .from(mediaCollections)
      .where(eq(mediaCollections.instanceId, instanceId))
      .orderBy(desc(mediaCollections.updatedAt), asc(mediaCollections.name))
      .all()
      .map(toMediaCollection);
  }

  function getCollection(
    instanceId: string,
    id: string,
  ): MediaCollection | null {
    const row = database
      .select()
      .from(mediaCollections)
      .where(
        and(
          eq(mediaCollections.id, id),
          eq(mediaCollections.instanceId, instanceId),
        ),
      )
      .get();
    return row ? toMediaCollection(row) : null;
  }

  function updateCollection(
    instanceId: string,
    id: string,
    patch: MediaCollectionPatch,
  ): MediaCollection | null {
    const existing = database
      .select()
      .from(mediaCollections)
      .where(
        and(
          eq(mediaCollections.id, id),
          eq(mediaCollections.instanceId, instanceId),
        ),
      )
      .get();
    if (!existing) return null;

    const nextName =
      patch.name !== undefined
        ? requireText(patch.name, "name")
        : existing.name;
    const updated = database
      .update(mediaCollections)
      .set({
        name: nextName,
        description:
          patch.description !== undefined
            ? normalizeOptionalText(patch.description)
            : existing.description,
        remotePlaylistId:
          patch.remotePlaylistId !== undefined
            ? normalizeOptionalText(patch.remotePlaylistId)
            : existing.remotePlaylistId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(mediaCollections.id, id),
          eq(mediaCollections.instanceId, instanceId),
        ),
      )
      .returning()
      .get();
    return updated ? toMediaCollection(updated) : null;
  }

  function deleteCollection(instanceId: string, id: string): boolean {
    const removed = database
      .delete(mediaCollections)
      .where(
        and(
          eq(mediaCollections.id, id),
          eq(mediaCollections.instanceId, instanceId),
        ),
      )
      .returning({ id: mediaCollections.id })
      .get();
    return Boolean(removed);
  }

  function listCollectionItems(
    instanceId: string,
    collectionId: string,
  ): MediaCollectionItem[] {
    return database
      .select()
      .from(mediaCollectionItems)
      .where(
        and(
          eq(mediaCollectionItems.instanceId, instanceId),
          eq(mediaCollectionItems.collectionId, collectionId),
        ),
      )
      .orderBy(
        asc(mediaCollectionItems.position),
        asc(mediaCollectionItems.addedAt),
      )
      .all()
      .map(toMediaCollectionItem);
  }

  /**
   * Aggiunge un `videoId` alla raccolta. Idempotente sull'unico (collectionId, videoId):
   * se l'elemento c'è già, restituisce quello esistente senza crearne un doppione.
   * Restituisce `null` se la raccolta non esiste nell'istanza.
   */
  function addCollectionItem(
    instanceId: string,
    collectionId: string,
    input: MediaCollectionItemInput,
  ): MediaCollectionItem | null {
    const collection = getCollection(instanceId, collectionId);
    if (!collection) return null;
    const videoId = requireText(input.videoId, "videoId");

    const existing = database
      .select()
      .from(mediaCollectionItems)
      .where(
        and(
          eq(mediaCollectionItems.instanceId, instanceId),
          eq(mediaCollectionItems.collectionId, collectionId),
          eq(mediaCollectionItems.videoId, videoId),
        ),
      )
      .get();
    if (existing) return toMediaCollectionItem(existing);

    let position = input.position;
    if (position === undefined) {
      const maxRow = database
        .select({
          maxPosition: sql<number | null>`max(${mediaCollectionItems.position})`,
        })
        .from(mediaCollectionItems)
        .where(
          and(
            eq(mediaCollectionItems.instanceId, instanceId),
            eq(mediaCollectionItems.collectionId, collectionId),
          ),
        )
        .get();
      position = (maxRow?.maxPosition ?? -1) + 1;
    }
    if (!Number.isFinite(position) || position < 0) {
      throw new MediaValidationError(
        'Campo "position" deve essere un numero non negativo.',
      );
    }

    const inserted = database
      .insert(mediaCollectionItems)
      .values({
        id: crypto.randomUUID(),
        instanceId,
        collectionId,
        videoId,
        position: Math.trunc(position),
        addedAt: new Date(),
      })
      .returning()
      .get();

    // Aggiorna la data dell'ultima modifica della raccolta.
    database
      .update(mediaCollections)
      .set({ updatedAt: new Date() })
      .where(
        and(
          eq(mediaCollections.id, collectionId),
          eq(mediaCollections.instanceId, instanceId),
        ),
      )
      .run();

    return toMediaCollectionItem(inserted);
  }

  function removeCollectionItem(
    instanceId: string,
    collectionId: string,
    videoId: string,
  ): boolean {
    const removed = database
      .delete(mediaCollectionItems)
      .where(
        and(
          eq(mediaCollectionItems.instanceId, instanceId),
          eq(mediaCollectionItems.collectionId, collectionId),
          eq(mediaCollectionItems.videoId, videoId),
        ),
      )
      .returning({ id: mediaCollectionItems.id })
      .get();
    return Boolean(removed);
  }

  // -------------------------------------------------------------------------
  // Canali (media_channels)
  // -------------------------------------------------------------------------

  function createChannel(
    instanceId: string,
    input: MediaChannelInput,
  ): MediaChannel {
    const name = requireText(input.name, "name");
    const channelId = requireText(input.channelId, "channelId");
    const existing = database
      .select({ id: mediaChannels.id })
      .from(mediaChannels)
      .where(
        and(
          eq(mediaChannels.instanceId, instanceId),
          eq(mediaChannels.channelId, channelId),
        ),
      )
      .get();
    if (existing) {
      throw new MediaConflictError(
        `Canale "${channelId}" già presente nell'istanza.`,
      );
    }
    const inserted = database
      .insert(mediaChannels)
      .values({
        id: crypto.randomUUID(),
        instanceId,
        name,
        channelId,
        url: normalizeOptionalText(input.url),
        active: input.active ?? true,
        addedAt: new Date(),
      })
      .returning()
      .get();
    return toMediaChannel(inserted);
  }

  function listChannels(instanceId: string): MediaChannel[] {
    return database
      .select()
      .from(mediaChannels)
      .where(eq(mediaChannels.instanceId, instanceId))
      .orderBy(desc(mediaChannels.addedAt), asc(mediaChannels.name))
      .all()
      .map(toMediaChannel);
  }

  function getChannel(instanceId: string, id: string): MediaChannel | null {
    const row = database
      .select()
      .from(mediaChannels)
      .where(
        and(
          eq(mediaChannels.id, id),
          eq(mediaChannels.instanceId, instanceId),
        ),
      )
      .get();
    return row ? toMediaChannel(row) : null;
  }

  function updateChannel(
    instanceId: string,
    id: string,
    patch: MediaChannelPatch,
  ): MediaChannel | null {
    const existing = database
      .select()
      .from(mediaChannels)
      .where(
        and(
          eq(mediaChannels.id, id),
          eq(mediaChannels.instanceId, instanceId),
        ),
      )
      .get();
    if (!existing) return null;

    const nextName =
      patch.name !== undefined ? requireText(patch.name, "name") : existing.name;
    const nextChannelId =
      patch.channelId !== undefined
        ? requireText(patch.channelId, "channelId")
        : existing.channelId;
    if (nextChannelId !== existing.channelId) {
      const colliding = database
        .select({ id: mediaChannels.id })
        .from(mediaChannels)
        .where(
          and(
            eq(mediaChannels.instanceId, instanceId),
            eq(mediaChannels.channelId, nextChannelId),
          ),
        )
        .get();
      if (colliding && colliding.id !== existing.id) {
        throw new MediaConflictError(
          `Canale "${nextChannelId}" già presente nell'istanza.`,
        );
      }
    }

    const updated = database
      .update(mediaChannels)
      .set({
        name: nextName,
        channelId: nextChannelId,
        url: patch.url !== undefined ? normalizeOptionalText(patch.url) : existing.url,
        active: patch.active !== undefined ? patch.active : existing.active,
      })
      .where(
        and(
          eq(mediaChannels.id, id),
          eq(mediaChannels.instanceId, instanceId),
        ),
      )
      .returning()
      .get();
    return updated ? toMediaChannel(updated) : null;
  }

  function deleteChannel(instanceId: string, id: string): boolean {
    const removed = database
      .delete(mediaChannels)
      .where(
        and(
          eq(mediaChannels.id, id),
          eq(mediaChannels.instanceId, instanceId),
        ),
      )
      .returning({ id: mediaChannels.id })
      .get();
    return Boolean(removed);
  }

  return {
    withTx,
    upsertItem,
    listItems,
    getItemByVideoId,
    createCollection,
    listCollections,
    getCollection,
    updateCollection,
    deleteCollection,
    listCollectionItems,
    addCollectionItem,
    removeCollectionItem,
    createChannel,
    listChannels,
    getChannel,
    updateChannel,
    deleteChannel,
  };
}

export type MediaService = ReturnType<typeof createMediaService>;

export const mediaService = createMediaService();
