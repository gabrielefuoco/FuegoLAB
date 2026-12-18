import fs from "node:fs";
import { and, asc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import {
  chatSessions,
  instanceAgents,
  instanceMembers,
  instances,
  user as userTable,
} from "../db/schema";
import { defineRoute } from "../http/defineRoute";
import { jsonError } from "../http/errors";
import type { PluginDefaultRoutine } from "../registry/types";
import { ensureDefaultRoutine } from "../routines/defaults";
import { NotInstanceMemberError, roleOf, type InstanceRole } from "./membership";
import { findInstanceById, listInstanceAgents, type InstanceRow } from "./store";
import { notify } from "../notifications/notify";
import { sessionsDirFor } from "../pi/paths";
import { workspaceDirFor } from "../workspace/paths";

/**
 * API delle **istanze** e dei **membri** (ticket 172).
 *
 * | metodo   | percorso                                   | chi                         |
 * | -------- | ------------------------------------------ | --------------------------- |
 * | `GET`    | `/api/v1/instances?app=<id>`               | le proprie (titolare o membro) |
 * | `POST`   | `/api/v1/instances`                        | crea; titolare = chi crea   |
 * | `PATCH`  | `/api/v1/instances/:id`                    | solo il titolare (rinomina, passa il titolo) |
 * | `DELETE` | `/api/v1/instances/:id`                    | solo il titolare            |
 * | `GET`    | `/api/v1/instances/:id/members`            | ogni membro                 |
 * | `POST`   | `/api/v1/instances/:id/members`            | solo il titolare            |
 * | `DELETE` | `/api/v1/instances/:id/members/:userId`    | solo il titolare            |
 * | `POST`   | `/api/v1/instances/:id/agents`             | solo il titolare            |
 * | `DELETE` | `/api/v1/instances/:id/agents/:agentId`    | solo il titolare (minimo uno) |
 * | `GET`    | `/api/v1/users`                            | ogni utente registrato (id, name, email) |
 *
 * Regola d'isolamento: un **non-membro** riceve `404` su ogni rotta dell'istanza — non
 * deve nemmeno poter indovinare che l'id esiste. Un membro che tenta un'azione riservata
 * al titolare riceve `403`: l'istanza la conosce già.
 */

const MAX_NAME_CHARS = 120;

const InstanceParams = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128 }),
});

const MemberParams = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128 }),
  userId: Type.String({ minLength: 1, maxLength: 128 }),
});

const AgentParams = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 128 }),
  agentId: Type.String({ minLength: 1, maxLength: 64 }),
});

const ListQuery = Type.Object({
  app: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
});

const CreateBody = Type.Object({
  appId: Type.String({ minLength: 1, maxLength: 64 }),
  name: Type.String({ minLength: 1, maxLength: MAX_NAME_CHARS }),
  agentIds: Type.Optional(
    Type.Array(Type.String({ minLength: 1, maxLength: 64 }), { maxItems: 64 }),
  ),
});

const PatchBody = Type.Object({
  name: Type.Optional(Type.String({ minLength: 1, maxLength: MAX_NAME_CHARS })),
  ownerId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
});

const AddMemberBody = Type.Object({
  userId: Type.String({ minLength: 1, maxLength: 128 }),
});

const AddAgentBody = Type.Object({
  agentId: Type.String({ minLength: 1, maxLength: 64 }),
});

export interface InstanceAgentDto {
  agentId: string;
  name: string | null;
  sort: number;
}

export interface InstanceDto {
  id: string;
  appId: string;
  name: string;
  /** Ruolo di **chi chiede**: `owner` (titolare) o `member`. */
  role: InstanceRole;
  agents: InstanceAgentDto[];
  createdAt: string;
}

export interface InstanceMemberDto {
  userId: string;
  name: string;
  email: string;
  role: InstanceRole;
}

export interface UserSummaryDto {
  id: string;
  name: string;
  email: string;
}

export interface InstanceRoutesDeps {
  db?: typeof defaultDb;
  /** Per cancellare anche la cartella del workspace dell'istanza (QA giro 3, D4). */
  dataDir?: string;
  /** Solo per validare gli agenti di un'app quando si crea/modifica un'istanza. */
  getApp?: (appId: string) =>
    | { agents: Record<string, unknown>; defaultRoutine?: PluginDefaultRoutine }
    | undefined;
  now?: () => Date;
}

function agentsOf(db: ChatDb, instanceId: string): InstanceAgentDto[] {
  return listInstanceAgents(db, instanceId).map((row) => ({
    agentId: row.agentId,
    name: row.name,
    sort: row.sort,
  }));
}

function serializeInstance(
  db: ChatDb,
  instance: InstanceRow,
  role: InstanceRole,
): InstanceDto {
  return {
    id: instance.id,
    appId: instance.appId,
    name: instance.name,
    role,
    agents: agentsOf(db, instance.id),
    createdAt: instance.createdAt.toISOString(),
  };
}

export function createInstanceRoutes(
  deps: InstanceRoutesDeps = {},
): Hono<AppEnv> {
  const db = deps.db ?? defaultDb;
  const now = deps.now ?? (() => new Date());
  const getApp = deps.getApp ?? (() => undefined);
  const router = new Hono<AppEnv>();

  /**
   * La notifica di **aggiunta/rimozione** (ticket 191): una riga `type: "member"` per la
   * persona aggiunta o rimossa, mai per chi ha fatto il gesto (che qui non coincide mai,
   * ma la guardia resta). Aggiunta → link all'istanza; rimozione → link all'app, perché
   * quell'istanza non è più sua. Presenza e preferenze le applica `notify()`.
   */
  const notifyMembership = (
    instance: InstanceRow,
    recipientId: string,
    actorId: string,
    kind: "added" | "removed",
  ): void => {
    if (recipientId === actorId) return;
    notify(db, {
      instanceId: instance.id,
      recipientId,
      type: "member",
      title:
        kind === "added"
          ? `Ti ha aggiunto a ${instance.name}`
          : `Ti ha rimosso da ${instance.name}`,
      link:
        kind === "added"
          ? { kind: "instance", appId: instance.appId }
          : { kind: "app", appId: instance.appId },
      actorId,
    });
  };

  /** Istanza + ruolo del chiamante; `null` se non esiste o non è membro. */
  const loadForMember = (
    instanceId: string,
    userId: string,
  ): { instance: InstanceRow; role: InstanceRole } | null => {
    const instance = findInstanceById(db, instanceId);
    if (!instance) return null;
    const role = roleOf(db, instanceId, userId);
    if (!role) return null;
    return { instance, role };
  };

  const validateName = (raw: string): string | null => {
    const name = raw.trim();
    if (!name) return null;
    if (name.length > MAX_NAME_CHARS) return null;
    return name;
  };

  // GET /api/v1/instances?app=<id>
  defineRoute(router, {
    method: "get",
    path: "/v1/instances",
    query: ListQuery,
    handler: ({ user, query }) => {
      const filters = [eq(instanceMembers.userId, user.id)];
      if (query?.app) filters.push(eq(instances.appId, query.app));

      const rows = db
        .select({ instance: instances, role: instanceMembers.role })
        .from(instanceMembers)
        .innerJoin(instances, eq(instances.id, instanceMembers.instanceId))
        .where(and(...filters))
        .orderBy(asc(instances.createdAt), asc(instances.id))
        .all();

      return {
        instances: rows.map(({ instance, role }) =>
          serializeInstance(db, instance, role as InstanceRole),
        ),
      };
    },
  });

  // POST /api/v1/instances
  defineRoute(router, {
    method: "post",
    path: "/v1/instances",
    body: CreateBody,
    status: 201,
    handler: ({ c, user, body }) => {
      const appId = body.appId.trim();
      const appDef = getApp(appId);
      if (!appDef) {
        return jsonError(c, "NOT_FOUND", "App non trovata", 404);
      }
      const name = validateName(body.name);
      if (!name) {
        return jsonError(c, "VALIDATION", "Nome non valido", 400);
      }

      const appAgents = Object.keys(appDef.agents);
      if (appAgents.length === 0) {
        return jsonError(
          c,
          "VALIDATION",
          `L'app "${appId}" non dichiara agenti`,
          400,
        );
      }

      let agentIds: string[];
      if (body.agentIds !== undefined) {
        agentIds = [...new Set(body.agentIds.map((id) => id.trim()))].filter(
          Boolean,
        );
        if (agentIds.length === 0) {
          return jsonError(
            c,
            "VALIDATION",
            "Un'istanza deve avere almeno un agente",
            400,
          );
        }
        const unknown = agentIds.find((id) => !appAgents.includes(id));
        if (unknown) {
          return jsonError(
            c,
            "VALIDATION",
            `Agente "${unknown}" non disponibile nell'app "${appId}"`,
            400,
          );
        }
      } else {
        agentIds = appAgents;
      }

      const id = crypto.randomUUID();
      const at = now();
      db.transaction(
        (tx) => {
          tx.insert(instances)
            .values({ id, appId, name, createdAt: at })
            .run();
          agentIds.forEach((agentId, index) => {
            tx.insert(instanceAgents)
              .values({ instanceId: id, agentId, name: null, sort: index })
              .run();
          });
          tx.insert(instanceMembers)
            .values({ instanceId: id, userId: user.id, role: "owner" })
            .run();
        },
        { behavior: "immediate" },
      );

      const created = findInstanceById(db, id)!;
      // Ticket 186: alla nascita dell'istanza nasce la sua routine di default, se il plugin
      // la dichiara (id deterministico: un doppione non è possibile).
      ensureDefaultRoutine(db, {
        instanceId: id,
        appId,
        userId: user.id,
        declaration: appDef.defaultRoutine ?? null,
        now: at,
      });
      return serializeInstance(db, created, "owner");
    },
  });

  // PATCH /api/v1/instances/:id — rinomina e/o passa il titolo (solo il titolare)
  defineRoute(router, {
    method: "patch",
    path: "/v1/instances/:id",
    params: InstanceParams,
    body: PatchBody,
    handler: ({ c, user, params, body }) => {
      const found = loadForMember(params.id, user.id);
      if (!found) throw new NotInstanceMemberError(params.id, user.id);
      if (found.role !== "owner") {
        return jsonError(
          c,
          "FORBIDDEN",
          "Solo il titolare può modificare l'istanza",
          403,
        );
      }

      if (body.name === undefined && body.ownerId === undefined) {
        return jsonError(
          c,
          "VALIDATION",
          "Serve almeno un campo: `name` o `ownerId`",
          400,
        );
      }

      let name: string | null = null;
      if (body.name !== undefined) {
        name = validateName(body.name);
        if (!name) return jsonError(c, "VALIDATION", "Nome non valido", 400);
      }

      const ownerId = body.ownerId?.trim();
      if (ownerId !== undefined) {
        const target = db
          .select({ id: userTable.id })
          .from(userTable)
          .where(eq(userTable.id, ownerId))
          .get();
        if (!target) {
          return jsonError(c, "NOT_FOUND", "Utente non trovato", 404);
        }
      }

      let promotedNonMember = false;

      db.transaction(
        (tx) => {
          if (name !== null) {
            tx.update(instances)
              .set({ name })
              .where(eq(instances.id, params.id))
              .run();
          }
          if (ownerId !== undefined && ownerId !== user.id) {
            // Prima si retrocede il titolare attuale, poi si promuove il nuovo: l'indice
            // unico parziale (`uq_instance_members_owner`) non tollera due owner.
            tx.update(instanceMembers)
              .set({ role: "member" })
              .where(
                and(
                  eq(instanceMembers.instanceId, params.id),
                  eq(instanceMembers.userId, user.id),
                ),
              )
              .run();
            const targetRole = tx
              .select({ role: instanceMembers.role })
              .from(instanceMembers)
              .where(
                and(
                  eq(instanceMembers.instanceId, params.id),
                  eq(instanceMembers.userId, ownerId),
                ),
              )
              .get();
            if (targetRole) {
              tx.update(instanceMembers)
                .set({ role: "owner" })
                .where(
                  and(
                    eq(instanceMembers.instanceId, params.id),
                    eq(instanceMembers.userId, ownerId),
                  ),
                )
                .run();
            } else {
              promotedNonMember = true;
              tx.insert(instanceMembers)
                .values({ instanceId: params.id, userId: ownerId, role: "owner" })
                .run();
            }
          }
        },
        { behavior: "immediate" },
      );

      const updated = findInstanceById(db, params.id)!;
      if (promotedNonMember && ownerId) {
        notifyMembership(updated, ownerId, user.id, "added");
      }
      const role = roleOf(db, params.id, user.id) ?? "member";
      return serializeInstance(db, updated, role);
    },
  });

  // DELETE /api/v1/instances/:id — solo il titolare (cascade su membri, agenti, chat)
  defineRoute(router, {
    method: "delete",
    path: "/v1/instances/:id",
    params: InstanceParams,
    handler: ({ c, user, params }) => {
      const found = loadForMember(params.id, user.id);
      if (!found) throw new NotInstanceMemberError(params.id, user.id);
      if (found.role !== "owner") {
        return jsonError(
          c,
          "FORBIDDEN",
          "Solo il titolare può cancellare l'istanza",
          403,
        );
      }
      // Le chat dell'istanza (per i file di sessione): lette prima della cascade.
      const chats = db
        .select({
          id: chatSessions.id,
          userId: chatSessions.userId,
          appId: chatSessions.appId,
          agentId: chatSessions.agentId,
        })
        .from(chatSessions)
        .where(eq(chatSessions.instanceId, params.id))
        .all();

      db.delete(instances).where(eq(instances.id, params.id)).run();

      // Il cascade SQL non tocca il disco: la cartella del workspace dell'istanza (file,
      // skill, ok — dentro c'è il lavoro dell'istanza cancellata) e i JSONL delle sue chat
      // se ne vanno con lei (QA giro 3, D4).
      if (deps.dataDir) {
        try {
          fs.rmSync(workspaceDirFor(params.id, deps.dataDir), {
            recursive: true,
            force: true,
          });
        } catch {
          // Best-effort: l'istanza è già cancellata dal DB.
        }
        for (const chat of chats) {
          try {
            fs.rmSync(
              sessionsDirFor(chat.userId, chat.appId, chat.agentId, chat.id, deps.dataDir),
              { recursive: true, force: true },
            );
          } catch {
            // Best-effort.
          }
        }
      }
      return { ok: true };
    },
  });

  // GET /api/v1/instances/:id/members
  defineRoute(router, {
    method: "get",
    path: "/v1/instances/:id/members",
    params: InstanceParams,
    handler: ({ user, params }) => {
      const found = loadForMember(params.id, user.id);
      if (!found) throw new NotInstanceMemberError(params.id, user.id);
      const rows = db
        .select({
          userId: instanceMembers.userId,
          role: instanceMembers.role,
          name: userTable.name,
          email: userTable.email,
        })
        .from(instanceMembers)
        .innerJoin(userTable, eq(userTable.id, instanceMembers.userId))
        .where(eq(instanceMembers.instanceId, params.id))
        .orderBy(
          // Il titolare in cima, poi per nome.
          sql`case when ${instanceMembers.role} = 'owner' then 0 else 1 end`,
          asc(userTable.name),
          asc(userTable.email),
        )
        .all();

      return {
        members: rows.map<InstanceMemberDto>((row) => ({
          userId: row.userId,
          name: row.name,
          email: row.email,
          role: row.role as InstanceRole,
        })),
      };
    },
  });

  // POST /api/v1/instances/:id/members — solo il titolare; utente già registrato
  defineRoute(router, {
    method: "post",
    path: "/v1/instances/:id/members",
    params: InstanceParams,
    body: AddMemberBody,
    handler: ({ c, user, params, body }) => {
      const found = loadForMember(params.id, user.id);
      if (!found) throw new NotInstanceMemberError(params.id, user.id);
      if (found.role !== "owner") {
        return jsonError(
          c,
          "FORBIDDEN",
          "Solo il titolare può aggiungere membri",
          403,
        );
      }

      const userId = body.userId.trim();
      const target = db
        .select({ id: userTable.id, name: userTable.name, email: userTable.email })
        .from(userTable)
        .where(eq(userTable.id, userId))
        .get();
      if (!target) {
        return jsonError(
          c,
          "NOT_FOUND",
          "Utente non trovato: i membri si scelgono fra gli utenti già registrati",
          404,
        );
      }

      const existingRole = roleOf(db, params.id, userId);
      if (existingRole) {
        return c.json(
          {
            member: {
              userId: target.id,
              name: target.name,
              email: target.email,
              role: existingRole,
            } satisfies InstanceMemberDto,
          },
          200,
        );
      }

      db.insert(instanceMembers)
        .values({ instanceId: params.id, userId, role: "member" })
        .run();
      notifyMembership(found.instance, userId, user.id, "added");

      return c.json(
        {
          member: {
            userId: target.id,
            name: target.name,
            email: target.email,
            role: "member",
          } satisfies InstanceMemberDto,
        },
        201,
      );
    },
  });

  // DELETE /api/v1/instances/:id/members/:userId — solo il titolare; il titolare non si
  // auto-rimuove (prima passa il titolo o cancella l'istanza).
  defineRoute(router, {
    method: "delete",
    path: "/v1/instances/:id/members/:userId",
    params: MemberParams,
    handler: ({ c, user, params }) => {
      const found = loadForMember(params.id, user.id);
      if (!found) throw new NotInstanceMemberError(params.id, user.id);
      if (found.role !== "owner") {
        return jsonError(
          c,
          "FORBIDDEN",
          "Solo il titolare può rimuovere membri",
          403,
        );
      }

      const targetRole = roleOf(db, params.id, params.userId);
      if (!targetRole) {
        return jsonError(c, "NOT_FOUND", "Membro non trovato", 404);
      }
      if (targetRole === "owner") {
        return jsonError(
          c,
          "VALIDATION",
          "Il titolare non si rimuove da solo: prima passa il titolo o cancella l'istanza",
          400,
        );
      }

      db.delete(instanceMembers)
        .where(
          and(
            eq(instanceMembers.instanceId, params.id),
            eq(instanceMembers.userId, params.userId),
          ),
        )
        .run();
      notifyMembership(found.instance, params.userId, user.id, "removed");
      return { ok: true };
    },
  });

  // POST /api/v1/instances/:id/agents — aggiunge un agente dell'app all'istanza
  defineRoute(router, {
    method: "post",
    path: "/v1/instances/:id/agents",
    params: InstanceParams,
    body: AddAgentBody,
    handler: ({ c, user, params, body }) => {
      const found = loadForMember(params.id, user.id);
      if (!found) throw new NotInstanceMemberError(params.id, user.id);
      if (found.role !== "owner") {
        return jsonError(
          c,
          "FORBIDDEN",
          "Solo il titolare può aggiungere agenti",
          403,
        );
      }

      const agentId = body.agentId.trim();
      const appAgents = getApp(found.instance.appId)?.agents;
      if (appAgents && !Object.prototype.hasOwnProperty.call(appAgents, agentId)) {
        return jsonError(
          c,
          "VALIDATION",
          `Agente "${agentId}" non disponibile nell'app "${found.instance.appId}"`,
          400,
        );
      }

      const current = listInstanceAgents(db, params.id);
      if (current.some((row) => row.agentId === agentId)) {
        return c.json({ agents: agentsOf(db, params.id) }, 200);
      }
      const sort = current.reduce((max, row) => Math.max(max, row.sort), -1) + 1;
      db.insert(instanceAgents)
        .values({ instanceId: params.id, agentId, name: null, sort })
        .run();
      return c.json({ agents: agentsOf(db, params.id) }, 201);
    },
  });

  // DELETE /api/v1/instances/:id/agents/:agentId — minimo un agente
  defineRoute(router, {
    method: "delete",
    path: "/v1/instances/:id/agents/:agentId",
    params: AgentParams,
    handler: ({ c, user, params }) => {
      const found = loadForMember(params.id, user.id);
      if (!found) throw new NotInstanceMemberError(params.id, user.id);
      if (found.role !== "owner") {
        return jsonError(
          c,
          "FORBIDDEN",
          "Solo il titolare può togliere agenti",
          403,
        );
      }

      const current = listInstanceAgents(db, params.id);
      if (!current.some((row) => row.agentId === params.agentId)) {
        return jsonError(c, "NOT_FOUND", "Agente non presente nell'istanza", 404);
      }
      if (current.length <= 1) {
        return jsonError(
          c,
          "VALIDATION",
          "Un'istanza deve avere almeno un agente",
          400,
        );
      }

      db.delete(instanceAgents)
        .where(
          and(
            eq(instanceAgents.instanceId, params.id),
            eq(instanceAgents.agentId, params.agentId),
          ),
        )
        .run();
      return { agents: agentsOf(db, params.id) };
    },
  });

  // GET /api/v1/users — elenco utenti registrati, solo campi minimi (scelta dei membri)
  defineRoute(router, {
    method: "get",
    path: "/v1/users",
    query: Type.Object({
      /** Ricerca per nome o email (QA giro 3, D10: prima il parametro era ignorato). */
      q: Type.Optional(Type.String({ maxLength: 120 })),
    }),
    handler: ({ query }) => {
      const needle = query?.q?.trim().toLowerCase() ?? "";
      const rows = db
        .select({
          id: userTable.id,
          name: userTable.name,
          email: userTable.email,
        })
        .from(userTable)
        .orderBy(asc(userTable.name), asc(userTable.email))
        .all()
        .filter(
          (row) =>
            !needle ||
            row.name.toLowerCase().includes(needle) ||
            row.email.toLowerCase().includes(needle),
        );
      return { users: rows satisfies UserSummaryDto[] };
    },
  });

  return router;
}
