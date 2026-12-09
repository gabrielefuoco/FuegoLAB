import type { Database } from "bun:sqlite";
import { Hono } from "hono";
import { Type } from "typebox";
import type { SessionUser } from "../auth/createAuth";
import type { AppEnv } from "../auth/types";
import { HitlConflictError } from "../hitl";
import { errorHandler } from "../http/errors";
import type { BackendAppDefinition } from "../registry/types";

export const FAKE_APP_ID = "fake-app";
export const FAKE_ACTION_TYPE = "fake.item.create";

export const FakeActionPayloadSchema = Type.Object(
  {
    itemId: Type.Optional(Type.String()),
    title: Type.String({ minLength: 1 }),
    shouldFail: Type.Optional(Type.Boolean()),
    assetKey: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export interface FakeDomainItem {
  id: string;
  userId: string;
  title: string;
  assetPath: string | null;
}

export interface FakeAppState {
  resolvedAssets: string[];
  cleanedAssets: string[];
  confirmCalls: number;
  listItems: (userId?: string) => FakeDomainItem[];
}

/**
 * Crea un'app finta registrabile nel registry con un `actionType` di prova
 * per isolare e testare il motore HITL (compreso il rollback transazionale SQLite)
 * senza dipendere dal dominio `books`.
 */
export function createFakeTestApp(sqlite?: Database): {
  appDef: BackendAppDefinition;
  state: FakeAppState;
} {
  if (sqlite) {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS fake_domain_items (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        asset_path TEXT
      );
    `);
  }

  const memoryItems: FakeDomainItem[] = [];
  const state: FakeAppState = {
    resolvedAssets: [],
    cleanedAssets: [],
    confirmCalls: 0,
    listItems(userId?: string) {
      if (sqlite) {
        const rows = userId
          ? (sqlite
              .query(
                "SELECT id, user_id as userId, title, asset_path as assetPath FROM fake_domain_items WHERE user_id = ?",
              )
              .all(userId) as FakeDomainItem[])
          : (sqlite
              .query(
                "SELECT id, user_id as userId, title, asset_path as assetPath FROM fake_domain_items",
              )
              .all() as FakeDomainItem[]);
        return rows;
      }
      return userId
        ? memoryItems.filter((i) => i.userId === userId)
        : [...memoryItems];
    },
  };

  const appDef: BackendAppDefinition = {
    id: FAKE_APP_ID,
    agents: {
      tester: {
        id: "tester",
        name: "Tester",
        systemPrompt: "Agente finto per test.",
        thinkingLevel: "off",
        toolLabels: {
          ping_tool: "Ping...",
        },
        createTools: () => [
          {
            name: "ping_tool",
            label: "Ping",
            description: "Tool di prova",
            parameters: Type.Object({ x: Type.String() }),
            execute: async (_id, params: { x: string }) => ({
              content: [{ type: "text", text: `pong:${params.x}` }],
              details: {},
            }),
          },
        ],
      },
    },
    hitlHandlers: {
      [FAKE_ACTION_TYPE]: {
        payloadSchema: FakeActionPayloadSchema,
        async resolveAssets(payload) {
          const p = payload as { assetKey?: string };
          if (!p.assetKey) return null;
          const assetPath = `/tmp/fake-assets/${p.assetKey}`;
          state.resolvedAssets.push(assetPath);
          return { path: assetPath };
        },
        async confirm({ userId, action, editedPayload, assets }) {
          state.confirmCalls += 1;
          const p = editedPayload as {
            itemId?: string;
            title: string;
            shouldFail?: boolean;
          };
          if (p.shouldFail) {
            throw new HitlConflictError("Fallimento simulato in confirm", {
              reason: "shouldFail=true",
            });
          }
          const asset = assets as { path: string } | null;
          const id = p.itemId ?? `item-${action.id}`;
          const item: FakeDomainItem = {
            id,
            userId,
            title: p.title,
            assetPath: asset?.path ?? null,
          };
          if (sqlite) {
            sqlite
              .query(
                "INSERT INTO fake_domain_items (id, user_id, title, asset_path) VALUES (?, ?, ?, ?)",
              )
              .run(item.id, item.userId, item.title, item.assetPath);
          } else {
            memoryItems.push(item);
          }
          return { result: item };
        },
        cleanup(assets) {
          const asset = assets as { path: string } | null;
          if (asset?.path) {
            state.cleanedAssets.push(asset.path);
          }
        },
      },
    },
    mountRoutes(api: Hono<AppEnv>) {
      api.get("/fake-items", (c) => {
        const user = c.get("user");
        return c.json(state.listItems(user.id));
      });
    },
  };

  return { appDef, state };
}

export function createTestRegistry(apps: BackendAppDefinition[]) {
  const map = new Map(apps.map((a) => [a.id, a]));
  return {
    apps,
    getApp: (appId: string) => map.get(appId),
  };
}

export function makeFakeSessionUser(
  id: string,
  name = "Test User",
): SessionUser {
  const now = new Date();
  return {
    id,
    name,
    email: `${id}@example.com`,
    emailVerified: true,
    image: null,
    accentColor: "green",
    createdAt: now,
    updatedAt: now,
  } as SessionUser;
}

/**
 * Monta un'app Hono con middleware di autenticazione via header `x-test-user`
 * (per test multi-utente rapidi) e `errorHandler` del Core.
 */
export function createHeaderAuthHono(
  usersById: Record<string, SessionUser>,
): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use("/api/*", async (c, next) => {
    const uid = c.req.header("x-test-user");
    const u = uid ? usersById[uid] : undefined;
    if (!u) {
      return c.json(
        { code: "UNAUTHENTICATED", message: "Autenticazione richiesta" },
        401,
      );
    }
    c.set("user", u);
    await next();
  });
  return app;
}
