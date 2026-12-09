import { createHash, timingSafeEqual } from "node:crypto";
import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { MiddlewareHandler } from "hono";
import type { db as defaultDb } from "../db/client";
import * as coreSchema from "../db/schema";
import type { SignupMode } from "../env";
import { jsonError } from "../http/errors";
import type { AppEnv } from "./types";

export interface CreateAuthOptions {
  db: typeof defaultDb | any;
  schema?: Record<string, unknown>;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  signupMode: SignupMode;
  inviteCode?: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a, "utf8").digest();
  const hashB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

/**
 * Factory side-effect-free di Better Auth (usata da `auth.ts` in produzione e
 * dai test per verificare `signupGate`, cookie e sessioni su DB isolati).
 */
export function createAuth(options: CreateAuthOptions) {
  return betterAuth({
    database: drizzleAdapter(options.db, {
      provider: "sqlite",
      schema: options.schema ?? coreSchema,
    }),
    secret: options.secret,
    baseURL: options.baseURL,
    trustedOrigins: options.trustedOrigins,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 giorni
      updateAge: 60 * 60 * 24, // 1 giorno (sliding)
    },
    advanced: {
      useSecureCookies: options.baseURL.startsWith("https://"),
    },
    user: {
      additionalFields: {
        accentColor: {
          type: "string",
          required: false,
          defaultValue: "green",
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Gate d'invito in databaseHooks (scelta da ticket 006): intercetta ogni creazione
          // utente indipendentemente dalla rotta/plugin, riceve ctx.headers e lancia
          // APIError("FORBIDDEN") anziché `return false` (che produrrebbe 400 generico).
          before: async (user, ctx) => {
            if (options.signupMode === "closed") {
              throw new APIError("FORBIDDEN", {
                message: "Registrazioni disabilitate su questo server.",
              });
            }

            if (options.signupMode === "invite") {
              const expected = options.inviteCode;
              const provided = ctx?.headers?.get("x-invite-code")?.trim();
              if (
                !expected ||
                !provided ||
                !constantTimeEqual(provided, expected)
              ) {
                throw new APIError("FORBIDDEN", {
                  message: "Codice invito non valido.",
                });
              }
            }

            return { data: user };
          },
        },
      },
    },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
export type SessionUser = AuthInstance["$Infer"]["Session"]["user"];

export function createRequireAuth(
  authInstance: Pick<AuthInstance, "api">,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const session = await authInstance.api.getSession({
      headers: c.req.raw.headers,
    });

    if (!session) {
      return jsonError(c, "UNAUTHENTICATED", "Autenticazione richiesta", 401);
    }

    c.set("user", session.user);
    await next();
  };
}
