import { and, asc, eq } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import {
  instanceAgents,
  instanceMembers,
  instances,
} from "../db/schema";
import { ensureDefaultRoutine } from "../routines/defaults";
import {
  defaultInstanceForApp,
  defaultInstanceId,
} from "./defaults";
import { roleOf } from "./membership";

export type InstanceRow = typeof instances.$inferSelect;
export type InstanceAgentRow = typeof instanceAgents.$inferSelect;
export type InstanceMemberRow = typeof instanceMembers.$inferSelect;

/** L'istanza di cui l'utente è **titolare** per quell'app, se esiste. */
export function findOwnedInstance(
  db: ChatDb,
  params: { userId: string; appId: string },
): InstanceRow | null {
  const row = db
    .select({ instance: instances })
    .from(instances)
    .innerJoin(
      instanceMembers,
      eq(instanceMembers.instanceId, instances.id),
    )
    .where(
      and(
        eq(instances.appId, params.appId),
        eq(instanceMembers.userId, params.userId),
        eq(instanceMembers.role, "owner"),
      ),
    )
    .orderBy(asc(instances.createdAt), asc(instances.id))
    .limit(1)
    .get();
  return row?.instance ?? null;
}

export function findInstanceById(
  db: ChatDb,
  instanceId: string,
): InstanceRow | null {
  return (
    db.select().from(instances).where(eq(instances.id, instanceId)).get() ??
    null
  );
}

export function listInstanceAgents(
  db: ChatDb,
  instanceId: string,
): InstanceAgentRow[] {
  return db
    .select()
    .from(instanceAgents)
    .where(eq(instanceAgents.instanceId, instanceId))
    .orderBy(asc(instanceAgents.sort), asc(instanceAgents.agentId))
    .all();
}

/**
 * Le istanze di cui l'utente è titolare o membro, eventualmente filtrate per app.
 * Ordinate per creazione: è l'ordine con cui le mostrano le rotte e la CLI.
 */
export function listInstancesForMember(
  db: ChatDb,
  params: { userId: string; appId?: string },
): InstanceRow[] {
  const filters = [eq(instanceMembers.userId, params.userId)];
  if (params.appId) filters.push(eq(instances.appId, params.appId));
  return db
    .select({ instance: instances })
    .from(instanceMembers)
    .innerJoin(instances, eq(instances.id, instanceMembers.instanceId))
    .where(and(...filters))
    .orderBy(asc(instances.createdAt), asc(instances.id))
    .all()
    .map((row) => row.instance);
}

/**
 * Garantisce che l'utente abbia la sua istanza di default per l'app (se l'app ne
 * dichiara una). Idempotente: l'id è deterministico (`inst-<appId>-<userId>`, lo stesso
 * della migration); se l'istanza esiste ma l'utente non è ancora membro (righe seminate
 * dai test) completa agenti e titolarità senza toccare il resto.
 * Usata all'uso (chat/rotte/routine) e compatibile con la migration.
 */
export function ensureDefaultInstance(
  db: ChatDb,
  params: { userId: string; appId: string; now?: Date },
): InstanceRow | null {
  const definition = defaultInstanceForApp(params.appId, db);
  if (!definition) return null;

  const id = defaultInstanceId(params.appId, params.userId);
  const now = params.now ?? new Date();
  /** Ticket 186: alla nascita dell'istanza nasce anche la sua routine di default. */
  const ensureRoutine = (): void => {
    ensureDefaultRoutine(db, {
      instanceId: id,
      appId: definition.appId,
      userId: params.userId,
      declaration: definition.routine ?? null,
      now,
    });
  };
  const existing = findInstanceById(db, id);
  if (existing && roleOf(db, id, params.userId)) {
    // Già esistente: l'ensure qui è il **backfill** per le istanze nate prima della routine.
    ensureRoutine();
    return existing;
  }

  db.transaction(
    (tx) => {
      tx.insert(instances)
        .values({
          id,
          appId: definition.appId,
          name: definition.name,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
      for (const agent of definition.agents) {
        tx.insert(instanceAgents)
          .values({
            instanceId: id,
            agentId: agent.agentId,
            name: null,
            sort: agent.sort,
          })
          .onConflictDoNothing()
          .run();
      }
      tx.insert(instanceMembers)
        .values({
          instanceId: id,
          userId: params.userId,
          role: "owner",
        })
        .onConflictDoNothing()
        .run();
    },
    { behavior: "immediate" },
  );

  ensureRoutine();
  return findInstanceById(db, id);
}
