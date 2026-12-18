import path from "node:path";
import {
  artifactKindFromPath,
  isArtifactStatus,
  type ArtifactCreatorKind,
  type ArtifactDto,
  type ArtifactKind,
  type ArtifactStatus,
} from "@fuegolab/shared/artifacts";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { artifacts, instanceMembers } from "../db/schema";
import { notify, type PresenceCheck } from "../notifications/notify";
import { deriveArtifactTitle } from "./document";

/**
 * Le operazioni che scrivono e leggono `artifacts` (ticket 182), in un posto solo.
 *
 * Un artefatto è un **documento** del workspace: la riga è la voce d'indice, il file è la
 * verità. L'identità è `(instanceId, path)` — stesso path = stesso artefatto — quindi
 * salvare due volte lo stesso documento è un **upsert**: titolo e proprietà si rileggono,
 * `updatedAt` cambia, `createdAt` e `createdBy` restano quelli della prima volta.
 *
 * Dalle proprietà (ticket 202) la riga tiene una **copia indicizzata** del frontmatter del
 * file: `title`, `date`, `tags`, `status`, `order` come colonne (per filtrare e ordinare in
 * SQL) più il frontmatter grezzo in JSON. Il file comanda: se cambia a mano senza
 * `save_artifact`, la riga resta com'era finché non lo si ri-registra.
 *
 * La notifica (`type: "artifact"`) nasce **solo alla prima creazione** e solo per chi non
 * sta già guardando: la presenza e le preferenze le applica `notify()`, qui non si decide
 * niente (si chiama e basta).
 */
export type ArtifactRow = typeof artifacts.$inferSelect;

/** I tag stanno in colonna come JSON: si rileggono tollerando una riga scritta a mano. */
function parseTagsColumn(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((tag): tag is string => typeof tag === "string");
  if (typeof value !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === "string")
      : [];
  } catch {
    return [];
  }
}

/** Il frontmatter grezzo in colonna: un oggetto JSON, o `{}` se la riga è storta. */
function parseFrontmatterColumn(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function serializeArtifact(row: ArtifactRow): ArtifactDto {
  return {
    id: row.id,
    instanceId: row.instanceId,
    appId: row.appId,
    path: row.path,
    kind: row.kind,
    title: row.title,
    createdByKind: row.createdByKind,
    createdBy: row.createdBy,
    chatId: row.chatId ?? null,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
    // La `date` nullable esiste per le righe nate prima della 0023 (e per un INSERT che non
    // la scrive): senza data del documento vale la data di salvataggio.
    date: new Date(row.date ?? row.createdAt).toISOString(),
    tags: parseTagsColumn(row.tags),
    status: isArtifactStatus(row.status) ? row.status : null,
    order: typeof row.sortOrder === "number" ? row.sortOrder : null,
    frontmatter: parseFrontmatterColumn(row.frontmatter),
  };
}

/** Ciò che serve per salvare: il `db` del core (o una transazione, che ha gli stessi builder). */
export type ArtifactWriteDb = Pick<ChatDb, "select" | "insert" | "update" | "delete">;

export interface SaveArtifactInput {
  instanceId: string;
  appId: string;
  /** Percorso relativo alla radice del workspace, già normalizzato con `/`. */
  path: string;
  kind: ArtifactKind;
  title: string;
  createdByKind: ArtifactCreatorKind;
  createdBy: string;
  /** Provenienza: la chat in cui l'ha salvato l'agente (o `null`). */
  chatId?: string | null;
  /** La data del documento (frontmatter `date`, o la data di salvataggio). Default: `now`. */
  date?: Date;
  /** I tag del frontmatter. Default: nessuno. */
  tags?: string[];
  status?: ArtifactStatus | null;
  /** L'`order` del frontmatter (per le serie). */
  order?: number | null;
  /** Il frontmatter grezzo: standard + proprietà dell'app. */
  frontmatter?: Record<string, unknown>;
  /** Id nuovo, solo per la prima creazione. Default: `crypto.randomUUID()`. */
  newId?: () => string;
  /** Orologio iniettabile (test). */
  now?: () => Date;
}

export interface SaveArtifactResult {
  artifact: ArtifactDto;
  /** `true` = prima creazione (è l'unico caso in cui nasce una notifica). */
  created: boolean;
}

/** La riga di un artefatto per id, o `null`. Nessun filtro di accesso: lo mette chi chiama. */
export function findArtifactById(db: ChatDb, id: string): ArtifactRow | null {
  return (
    db.select().from(artifacts).where(eq(artifacts.id, id)).get() ?? null
  );
}

/** La riga per `(istanza, path)` — l'identità dell'artefatto. */
export function findArtifactByPath(
  db: ArtifactWriteDb,
  instanceId: string,
  path: string,
): ArtifactRow | null {
  return (
    db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.instanceId, instanceId), eq(artifacts.path, path)))
      .get() ?? null
  );
}

/** Come si ordinano gli artefatti di un'istanza. `date` guarda la data del documento. */
export type ArtifactSortField = "date" | "order" | "updated";
export type ArtifactSortDirection = "asc" | "desc";

/**
 * I filtri della lista (ticket 202): proprietà standard, cartella e ordinamento, tutti in
 * SQL sulle colonne indicizzate. `tags` vuole **tutti** i tag elencati (AND).
 */
export interface ArtifactListQuery {
  limit?: number;
  status?: ArtifactStatus | null;
  /** Il documento deve avere **tutti** questi tag. */
  tags?: readonly string[];
  /** La cartella: `briefings` comprende `briefings/x.md` e `briefings/sub/x.md`. */
  folder?: string | null;
  sort?: ArtifactSortField;
  dir?: ArtifactSortDirection;
}

/**
 * Gli artefatti di un'istanza, filtrati e ordinati in SQL (ticket 202).
 *
 * Default: per data del documento, dal più recente (la libreria si legge dall'alto).
 * Con `sort: "order"` le serie si ordinano per `order` crescente, e chi non ha un `order`
 * va in fondo (per data, dal più recente): un documento senza numero non si infila fra 1 e 2.
 */
export function listArtifactsForInstance(
  db: ChatDb,
  instanceId: string,
  query: ArtifactListQuery = {},
): ArtifactRow[] {
  const limit = query.limit ?? 200;
  const conditions: SQL[] = [eq(artifacts.instanceId, instanceId)];

  if (query.status) conditions.push(eq(artifacts.status, query.status));
  for (const tag of query.tags ?? []) {
    if (!tag) continue;
    conditions.push(
      sql`exists (select 1 from json_each(${artifacts.tags}) where json_each.value = ${tag})`,
    );
  }
  const folder = (query.folder ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (folder) {
    // `briefings` prende `briefings/x.md` e `briefings/sub/x.md`, non `briefings-altro/x.md`.
    conditions.push(sql`(${artifacts.path} like ${`${folder}/%`})`);
  }

  const sort = query.sort ?? "date";
  const dir = query.dir ?? (sort === "order" ? "asc" : "desc");
  const orderBy =
    sort === "order"
      ? [
          sql`${artifacts.sortOrder} is null`,
          dir === "desc" ? desc(artifacts.sortOrder) : sql`${artifacts.sortOrder} asc`,
          desc(artifacts.date),
          desc(artifacts.id),
        ]
      : sort === "updated"
        ? [
            dir === "asc" ? sql`${artifacts.updatedAt} asc` : desc(artifacts.updatedAt),
            desc(artifacts.id),
          ]
        : [
            dir === "asc" ? sql`${artifacts.date} asc` : desc(artifacts.date),
            desc(artifacts.updatedAt),
            desc(artifacts.id),
          ];

  return db
    .select()
    .from(artifacts)
    .where(and(...conditions))
    .orderBy(...orderBy)
    .limit(limit)
    .all();
}

/**
 * Salva (o aggiorna) l'artefatto di un path: **upsert** su `(instanceId, path)`.
 *
 * Non tocca il disco: il file l'ha già scritto l'agente (o lo scrive la migrazione dei
 * vecchi artefatti). Chi chiama decide se e chi notificare (`notifyArtifactCreated`).
 */
export function saveArtifact(
  db: ChatDb,
  input: SaveArtifactInput,
): SaveArtifactResult {
  const now = (input.now ?? (() => new Date()))();
  const existing = findArtifactByPath(db, input.instanceId, input.path);
  const properties = {
    title: input.title,
    date: input.date ?? now,
    tags: JSON.stringify(input.tags ?? []),
    status: input.status ?? null,
    sortOrder: typeof input.order === "number" ? input.order : null,
    frontmatter: JSON.stringify(input.frontmatter ?? {}),
  };

  if (existing) {
    // Stesso path = stesso artefatto: si rileggono titolo, tipo, proprietà e provenienza; la
    // data di creazione e l'autore restano quelli della prima volta.
    const [updated] = db
      .update(artifacts)
      .set({
        kind: input.kind,
        ...properties,
        chatId: input.chatId ?? existing.chatId,
        appId: input.appId,
        updatedAt: now,
      })
      .where(eq(artifacts.id, existing.id))
      .returning()
      .all();
    return { artifact: serializeArtifact(updated ?? existing), created: false };
  }

  const row: typeof artifacts.$inferInsert = {
    id: (input.newId ?? (() => crypto.randomUUID()))(),
    instanceId: input.instanceId,
    appId: input.appId,
    path: input.path,
    kind: input.kind,
    ...properties,
    createdByKind: input.createdByKind,
    createdBy: input.createdBy,
    chatId: input.chatId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  const inserted = db.insert(artifacts).values(row).returning().all()[0]!;
  return { artifact: serializeArtifact(inserted), created: true };
}

function filenameFallbackTitle(relativePath: string): string {
  return path.basename(relativePath, path.extname(relativePath)) || "Artefatto";
}

/**
 * Aggiorna il percorso di un artefatto già registrato quando il file viene spostato o
 * rinominato (`move_file`). Mantiene la stessa riga (`id`), e aggiorna il titolo solo se
 * quello vecchio coincideva col fallback del nome file.
 */
export function moveArtifactPath(
  db: ChatDb,
  params: {
    instanceId: string;
    fromPath: string;
    toPath: string;
    absoluteToPath: string;
    now?: () => Date;
  },
): ArtifactDto | null {
  const now = (params.now ?? (() => new Date()))();
  return db.transaction(
    (tx) => {
      const existing = findArtifactByPath(tx, params.instanceId, params.fromPath);
      if (!existing) return null;
      if (params.fromPath === params.toPath) return serializeArtifact(existing);

      const conflict = findArtifactByPath(tx, params.instanceId, params.toPath);
      if (conflict && conflict.id !== existing.id) {
        tx.delete(artifacts).where(eq(artifacts.id, conflict.id)).run();
      }

      const nextKind = artifactKindFromPath(params.toPath) ?? existing.kind;
      const nextTitle =
        existing.title === filenameFallbackTitle(params.fromPath)
          ? deriveArtifactTitle(params.absoluteToPath, nextKind, params.toPath)
          : existing.title;

      const [updated] = tx
        .update(artifacts)
        .set({
          path: params.toPath,
          kind: nextKind,
          title: nextTitle,
          updatedAt: now,
        })
        .where(eq(artifacts.id, existing.id))
        .returning()
        .all();

      return serializeArtifact(updated ?? existing);
    },
    { behavior: "immediate" },
  );
}

/** Rimuove la riga d'indice dell'artefatto quando il file viene eliminato (`delete_file`). */
export function deleteArtifactByPath(
  db: ChatDb,
  params: { instanceId: string; path: string },
): ArtifactDto | null {
  const existing = findArtifactByPath(db, params.instanceId, params.path);
  if (!existing) return null;
  db.delete(artifacts).where(eq(artifacts.id, existing.id)).run();
  return serializeArtifact(existing);
}

/**
 * La notifica di un artefatto **appena creato**: una riga per ogni membro dell'istanza.
 *
 * Chi l'ha causata non si notifica (per l'agente `actorId` è `null`: l'artefatto l'ha
 * prodotto lui, la persona no). Presenza e preferenze le applica `notify()`: se il
 * destinatario sta guardando quell'artefatto — o ha spento il tipo «artifact» — non nasce
 * nessuna riga. Restituisce quante ne sono state scritte.
 */
export function notifyArtifactCreated(
  db: ChatDb,
  params: {
    artifact: ArtifactDto;
    /** Chi ha causato il salvataggio: un utente, o `null` per l'agente. */
    actorId?: string | null;
    now?: () => Date;
    newId?: () => string;
    presenceCheck?: PresenceCheck;
  },
): number {
  const { artifact } = params;
  const actorId = params.actorId ?? null;
  const members = db
    .select({ userId: instanceMembers.userId })
    .from(instanceMembers)
    .where(eq(instanceMembers.instanceId, artifact.instanceId))
    .all();

  let written = 0;
  for (const member of members) {
    if (actorId && member.userId === actorId) continue;
    const created = notify(
      db,
      {
        instanceId: artifact.instanceId,
        recipientId: member.userId,
        type: "artifact",
        title: `Nuovo artefatto: ${artifact.title}`,
        link: { kind: "artifact", appId: artifact.appId, artifactId: artifact.id },
        actorId,
      },
      {
        ...(params.now ? { now: params.now } : {}),
        ...(params.newId ? { newId: params.newId } : {}),
        ...(params.presenceCheck ? { presenceCheck: params.presenceCheck } : {}),
      },
    );
    if (created) written += 1;
  }
  return written;
}
