import { and, eq } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { instanceMembers } from "../db/schema";
import { AppError } from "../http/errors";

export type InstanceRole = "owner" | "member";

export interface InstanceMembership {
  instanceId: string;
  userId: string;
  role: InstanceRole;
}

/**
 * Ruolo dell'utente nell'istanza, oppure `null` se non è membro.
 * Unico punto che legge `instance_members` per le guardie delle rotte (ticket 172).
 */
export function roleOf(
  db: ChatDb,
  instanceId: string,
  userId: string,
): InstanceRole | null {
  const row = db
    .select({ role: instanceMembers.role })
    .from(instanceMembers)
    .where(
      and(
        eq(instanceMembers.instanceId, instanceId),
        eq(instanceMembers.userId, userId),
      ),
    )
    .get();
  return (row?.role as InstanceRole | undefined) ?? null;
}

/**
 * Un non-membro non deve nemmeno poter indovinare che l'istanza esiste: l'errore è un
 * `NOT_FOUND` (404), non un `FORBIDDEN` (403).
 */
export class NotInstanceMemberError extends AppError {
  constructor(instanceId: string, userId: string) {
    super(
      "NOT_FOUND",
      `Istanza "${instanceId}" non trovata per l'utente "${userId}".`,
      404,
    );
    this.name = "NotInstanceMemberError";
  }
}

/** Guardia di appartenenza: restituisce il ruolo, o lancia `NotInstanceMemberError`. */
export function assertMember(
  db: ChatDb,
  instanceId: string,
  userId: string,
): InstanceMembership {
  const role = roleOf(db, instanceId, userId);
  if (!role) throw new NotInstanceMemberError(instanceId, userId);
  return { instanceId, userId, role };
}
