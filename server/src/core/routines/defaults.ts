import { and, eq } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { instanceMembers } from "../db/schema";
import type { PluginDefaultRoutine } from "../registry/types";
import { nextOccurrenceFor } from "./cron";
import { findRoutine, insertRoutine, type RoutineRow } from "./store";

/**
 * La **routine di default di un'istanza** (ticket 186): il plugin la dichiara
 * (`defaultRoutine` nel contratto backend), il Core la crea quando l'istanza nasce — e la
 * ri-ensure alla lettura, per le istanze nate prima che la routine esistesse.
 *
 * L'id è **deterministico** (`rt-default-<instanceId>`): l'ensure è idempotente senza
 * bisogno di una migration e senza il rischio di due routine uguali sulla stessa istanza.
 * La routine creata è una routine come le altre: l'orario e l'istruzione si cambiano dalla
 * UI, e l'ensure non li tocca (se la riga c'è, si restituisce quella).
 */

/** Id deterministico della routine di default di un'istanza. */
export function defaultRoutineId(instanceId: string): string {
  return `rt-default-${instanceId}`;
}

/**
 * Il titolare dell'istanza: la routine di default è sua (`routines.user_id` è NOT NULL e
 * l'ownership della riga resta l'unica cosa che la UI mostra come "di chi è").
 */
function instanceOwnerId(db: ChatDb, instanceId: string): string | null {
  return (
    db
      .select({ userId: instanceMembers.userId })
      .from(instanceMembers)
      .where(
        and(
          eq(instanceMembers.instanceId, instanceId),
          eq(instanceMembers.role, "owner"),
        ),
      )
      .get()?.userId ?? null
  );
}

export interface EnsureDefaultRoutineParams {
  instanceId: string;
  appId: string;
  /** La dichiarazione del plugin (`getApp(appId).defaultRoutine`); assente = niente. */
  declaration?: PluginDefaultRoutine | null;
  /** Fallback se l'istanza non ha un titolare (righe seminate a mano dai test). */
  userId?: string;
  now?: Date;
}

/**
 * Crea la routine di default dell'istanza se manca. **Idempotente**: con la riga già in
 * tabella non scrive nulla e torna quella (con l'orario che l'utente ha eventualmente
 * cambiato). Restituisce `null` se il plugin non dichiara una routine.
 */
export function ensureDefaultRoutine(
  db: ChatDb,
  params: EnsureDefaultRoutineParams,
): RoutineRow | null {
  const declaration = params.declaration;
  if (!declaration) return null;

  const id = defaultRoutineId(params.instanceId);
  const existing = findRoutine(db, id);
  if (existing) return existing;

  const userId = instanceOwnerId(db, params.instanceId) ?? params.userId ?? null;
  if (!userId) return null;

  const now = params.now ?? new Date();
  const next = nextOccurrenceFor(declaration.cron, declaration.timezone, now);
  if (!next.ok) return null;

  try {
    return insertRoutine(db, {
      id,
      userId,
      instanceId: params.instanceId,
      appId: params.appId,
      agentId: declaration.agentId,
      name: declaration.name,
      instruction: declaration.instruction,
      triggerKind: declaration.triggerKind,
      cron: declaration.cron,
      timezone: declaration.timezone,
      limitPolicy: "wait",
      nextRunAt: next.at,
      now,
    });
  } catch (error) {
    // Due ensure in parallelo sulla stessa istanza: la seconda trova la riga della prima.
    const raced = findRoutine(db, id);
    if (raced) return raced;
    throw error;
  }
}
