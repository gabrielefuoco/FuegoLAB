import type { Context } from "hono";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { AppError } from "../http/errors";
import { defaultInstanceForApp } from "./defaults";
import { assertMember } from "./membership";
import {
  ensureDefaultInstance,
  findInstanceById,
  listInstancesForMember,
} from "./store";

/**
 * Risoluzione dell'istanza per **tutte** le rotte che toccano dati (ticket 171, 172, 210).
 *
 * La convenzione è una sola, e vale per le rotte dei plugin, quelle macchina
 * (`/api/v1/agents/:appId/:agentId/messages`), quelle delle routine e la CLI:
 *
 * 1. **istanza esplicita**: `?instance=<id>` (o `?instanceId=<id>`) nell'URL; i corpi
 *    JSON delle POST accettano l'alias `instanceId` (o `instance`). Deve essere
 *    un'istanza dell'app di cui l'utente è titolare o membro: un non-membro riceve
 *    `404` (non deve nemmeno poter indovinare che l'id esiste), un'istanza di un'altra
 *    app lo stesso `404` (non si attraversano le app);
 * 2. **senza parametro**: l'**istanza di default** dell'app per il chiamante.
 *    - Se l'app dichiara un'istanza di default (`defaults.ts`), si usa quella,
 *      creandola se manca (`ensureDefaultInstance`, idempotente);
 *    - se l'app non ne dichiara una e il chiamante ne vede **una sola**, si usa quella;
 *    - se l'app non ne dichiara una e il chiamante ne vede **più d'una**, nessuna è la
 *      default: `400 VALIDATION` con un messaggio che dice di indicare `?instance=<id>`;
 *    - se non ne vede nessuna: `404` (non si inventa un contenitore).
 *
 * Il valore esplicito è sempre l'**id** dell'istanza: i nomi si risolvono a monte (la CLI
 * lista le proprie istanze con `GET /api/v1/instances` e traduce nome → id).
 */
export interface ResolveInstanceInput {
  appId: string;
  userId: string;
  /** Istanza richiesta esplicitamente dal client (`?instance=`), se presente. */
  requested?: string | null;
}

export type InstanceResolver = (input: ResolveInstanceInput) => string;

export function createInstanceResolver(db: ChatDb): InstanceResolver {
  return ({ appId, userId, requested }) => {
    const trimmed = requested?.trim();
    if (trimmed) {
      // Non-membro → 404: non deve nemmeno poter indovinare che l'istanza esiste.
      assertMember(db, trimmed, userId);
      // Un'istanza di un'altra app non vale qui: stesso 404, non si attraversano le app.
      const instance = findInstanceById(db, trimmed);
      if (!instance || instance.appId !== appId) {
        throw new AppError(
          "NOT_FOUND",
          `Istanza "${trimmed}" non trovata per l'app "${appId}".`,
          404,
        );
      }
      return trimmed;
    }

    if (defaultInstanceForApp(appId, db)) {
      const instance = ensureDefaultInstance(db, { userId, appId });
      if (!instance) {
        throw new AppError(
          "NOT_FOUND",
          `Nessuna istanza di default per l'app "${appId}" (passa ?instance=<id>).`,
          404,
        );
      }
      return instance.id;
    }

    const mine = listInstancesForMember(db, { userId, appId });
    if (mine.length === 1) return mine[0]!.id;
    if (mine.length > 1) {
      throw new AppError(
        "VALIDATION",
        `L'app "${appId}" ha più istanze (${mine
          .map((instance) => instance.name)
          .join(", ")}) e nessuna è quella di default: indica ?instance=<id>.`,
        400,
      );
    }
    throw new AppError(
      "NOT_FOUND",
      `Nessuna istanza per l'app "${appId}" (passa ?instance=<id>).`,
      404,
    );
  };
}

/**
 * L'istanza indicata dalla richiesta: prima `?instance=`/`?instanceId=`, poi — per le
 * rotte POST — `instanceId`/`instance` nel corpo JSON. `null` se non c'è.
 */
export function requestedInstance(
  c: Context<AppEnv>,
  body?: unknown,
): string | null {
  for (const raw of [c.req.query("instance"), c.req.query("instanceId")]) {
    if (raw?.trim()) return raw.trim();
  }
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    for (const key of ["instanceId", "instance"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  return null;
}

/** Legge l'istanza dalla richiesta (query o corpo) e la risolve. */
export function requestInstanceId(
  c: Context<AppEnv>,
  user: { id: string },
  appId: string,
  resolve: InstanceResolver,
  body?: unknown,
): string {
  return resolve({
    appId,
    userId: user.id,
    requested: requestedInstance(c, body),
  });
}
