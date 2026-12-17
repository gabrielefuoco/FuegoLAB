import { and, asc, eq } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import {
  instanceAgents,
  instanceMembers,
  instances,
} from "../db/schema";
import {
  defaultInstanceForApp,
  defaultInstanceId,
} from "./defaults";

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
 * Garantisce che l'utente abbia la sua istanza di default per l'app (se l'app ne
 * dichiara una). Idempotente: se il titolare ne ha già una, la restituisce senza
 * scrivere; altrimenti crea istanza, agenti del manifest e il titolare come `owner`.
 * Usata all'uso (chat/routine) e compatibile con la migration (stesso id deterministico).
 */
export function ensureDefaultInstance(
  db: ChatDb,
  params: { userId: string; appId: string; now?: Date },
): InstanceRow | null {
  const definition = defaultInstanceForApp(params.appId);
  if (!definition) return null;

  const existing = findOwnedInstance(db, params);
  if (existing) return existing;

  const id = defaultInstanceId(params.appId, params.userId);
  const now = params.now ?? new Date();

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

  return findInstanceById(db, id);
}
