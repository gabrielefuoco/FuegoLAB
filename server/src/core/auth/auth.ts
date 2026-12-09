import { createHash, timingSafeEqual } from "node:crypto";
import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "../db/client";
import * as schema from "../db/schema";
import { env } from "../env";

function constantTimeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a, "utf8").digest();
  const hashB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "sqlite", schema }),
  secret: env.betterAuthSecret,
  baseURL: env.betterAuthUrl,
  trustedOrigins: env.trustedOrigins,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30, // 30 giorni
    updateAge: 60 * 60 * 24, // 1 giorno (sliding)
  },
  advanced: {
    useSecureCookies: env.betterAuthUrl.startsWith("https://"),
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
          if (env.signupMode === "closed") {
            throw new APIError("FORBIDDEN", {
              message: "Registrazioni disabilitate su questo server.",
            });
          }

          if (env.signupMode === "invite") {
            const expected = env.inviteCode;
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

export type SessionUser = typeof auth.$Infer.Session.user;
