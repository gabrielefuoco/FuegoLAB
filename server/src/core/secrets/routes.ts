import { Hono, type Context } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import { defineRoute } from "../http/defineRoute";
import { jsonError } from "../http/errors";
import { NotInstanceMemberError, roleOf } from "../instances/membership";
import { findInstanceById } from "../instances/store";
import type { PluginSecretDeclaration } from "../registry/types";
import type { InstanceSecretEntry, SecretsService } from "./service";

/**
 * Rotte dei **segreti delle istanze** (ticket 208).
 *
 * | metodo   | percorso                              | chi                        |
 * | -------- | ------------------------------------- | -------------------------- |
 * | `GET`    | `/api/v1/instances/:id/secrets`        | solo il titolare           |
 * | `PUT`    | `/api/v1/instances/:id/secrets/:key`   | solo il titolare           |
 * | `DELETE` | `/api/v1/instances/:id/secrets/:key`   | solo il titolare           |
 *
 * Regola d'isolamento (la stessa delle rotte delle istanze, ticket 172): un **non-membro**
 * riceve `404`; un **membro non titolare** riceve `403`. Il valore non esce mai dal server:
 * `GET` e le risposte di `PUT`/`DELETE` dicono solo `set` e la data dell'ultima scrittura.
 */

const InstanceParams = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128 }),
});

const SecretParams = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128 }),
  key: Type.String({ minLength: 1, maxLength: 64 }),
});

/** Un segreto può essere lungo (una sessione è un cookie di qualche KB), non infinito. */
const MAX_SECRET_VALUE_CHARS = 65_536;

const PutBody = Type.Object({
  value: Type.String({ minLength: 1, maxLength: MAX_SECRET_VALUE_CHARS }),
});

export interface SecretRoutesDeps {
  db?: typeof defaultDb;
  secrets: SecretsService;
  /** Segreti dichiarati dall'app dell'istanza (`defineBackendApp({ secrets })`). */
  getApp?: (appId: string) => { secrets?: readonly PluginSecretDeclaration[] } | undefined;
  now?: () => Date;
}

export function createSecretRoutes(deps: SecretRoutesDeps): Hono<AppEnv> {
  const db: ChatDb = deps.db ?? defaultDb;
  const secrets = deps.secrets;
  const getApp = deps.getApp ?? (() => undefined);
  const router = new Hono<AppEnv>();

  /**
   * Istanza + dichiarazioni del suo plugin, con la guardia del **titolare**: non-membro →
   * `404` (non deve nemmeno sapere che l'istanza esiste), membro non titolare → `403`.
   */
  const loadForOwner = (
    instanceId: string,
    userId: string,
    c: Context<AppEnv>,
  ): { appId: string; declarations: readonly PluginSecretDeclaration[] } | Response => {
    const instance = findInstanceById(db, instanceId);
    const role = instance ? roleOf(db, instanceId, userId) : null;
    if (!instance || !role) throw new NotInstanceMemberError(instanceId, userId);
    if (role !== "owner") {
      return jsonError(
        c,
        "FORBIDDEN",
        "Solo il titolare può vedere e scrivere i segreti dell'istanza",
        403,
      );
    }
    return {
      appId: instance.appId,
      declarations: getApp(instance.appId)?.secrets ?? [],
    };
  };

  // GET /api/v1/instances/:id/secrets — dichiarati con `set` e data, mai il valore
  defineRoute(router, {
    method: "get",
    path: "/v1/instances/:id/secrets",
    params: InstanceParams,
    handler: ({ c, user, params }) => {
      const found = loadForOwner(params.id, user.id, c);
      if (found instanceof Response) return found;
      return {
        secrets: secrets.list(params.id, found.declarations) satisfies InstanceSecretEntry[],
      };
    },
  });

  // PUT /api/v1/instances/:id/secrets/:key — scrive (o sovrascrive) il segreto
  defineRoute(router, {
    method: "put",
    path: "/v1/instances/:id/secrets/:key",
    params: SecretParams,
    body: PutBody,
    handler: ({ c, user, params, body }) => {
      const found = loadForOwner(params.id, user.id, c);
      if (found instanceof Response) return found;
      if (body.value.trim().length === 0) {
        return jsonError(
          c,
          "VALIDATION",
          "Valore vuoto: per azzerare un segreto usa DELETE",
          400,
        );
      }
      const entry = secrets.write({
        instanceId: params.id,
        pluginId: found.appId,
        declarations: found.declarations,
        key: params.key,
        value: body.value,
        updatedBy: user.id,
      });
      return { secret: entry };
    },
  });

  // DELETE /api/v1/instances/:id/secrets/:key — azzera il segreto
  defineRoute(router, {
    method: "delete",
    path: "/v1/instances/:id/secrets/:key",
    params: SecretParams,
    handler: ({ c, user, params }) => {
      const found = loadForOwner(params.id, user.id, c);
      if (found instanceof Response) return found;
      const entry = secrets.remove({
        instanceId: params.id,
        pluginId: found.appId,
        declarations: found.declarations,
        key: params.key,
      });
      return { secret: entry };
    },
  });

  return router;
}
