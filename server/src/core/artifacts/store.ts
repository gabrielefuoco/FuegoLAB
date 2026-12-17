import type { ArtifactCreatorKind, ArtifactDto, ArtifactKind } from "@fuegolab/shared/artifacts";
import { and, desc, eq } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { artifacts, instanceMembers } from "../db/schema";
import { notify, type PresenceCheck } from "../notifications/notify";

/**
 * Le operazioni che scrivono e leggono `artifacts` (ticket 182), in un posto solo.
 *
 * Un artefatto è un **documento** del workspace: la riga è la voce d'indice, il file è la
 * verità. L'identità è `(instanceId, path)` — stesso path = stesso artefatto — quindi
 * salvare due volte lo stesso documento è un **upsert**: titolo e proprietà si rileggono,
 * `updatedAt` cambia, `createdAt` e `createdBy` restano quelli della prima volta.
 *
 * La notifica (`type: "artifact"`) nasce **solo alla prima creazione** e solo per chi non
 * sta già guardando: la presenza e le preferenze le applica `notify()`, qui non si decide
 * niente (si chiama e basta).
 */
export type ArtifactRow = typeof artifacts.$inferSelect;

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
  };
}

/** Ciò che serve per salvare: il `db` del core (o una transazione, che ha gli stessi builder). */
export type ArtifactWriteDb = Pick<ChatDb, "select" | "insert" | "update">;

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

/** Gli artefatti di un'istanza, dal più recente aggiornamento. */
export function listArtifactsForInstance(
  db: ChatDb,
  instanceId: string,
  limit = 200,
): ArtifactRow[] {
  return db
    .select()
    .from(artifacts)
    .where(eq(artifacts.instanceId, instanceId))
    .orderBy(desc(artifacts.updatedAt), desc(artifacts.id))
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

  if (existing) {
    // Stesso path = stesso artefatto: si rileggono titolo, tipo e provenienza; la data di
    // creazione e l'autore restano quelli della prima volta.
    const [updated] = db
      .update(artifacts)
      .set({
        kind: input.kind,
        title: input.title,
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
    title: input.title,
    createdByKind: input.createdByKind,
    createdBy: input.createdBy,
    chatId: input.chatId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  const inserted = db.insert(artifacts).values(row).returning().all()[0]!;
  return { artifact: serializeArtifact(inserted), created: true };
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
