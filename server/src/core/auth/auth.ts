import { db } from "../db/client";
import * as schema from "../db/schema";
import { env } from "../env";
import { createAuth, type SessionUser } from "./createAuth";

export const auth = createAuth({
  db,
  schema,
  secret: env.betterAuthSecret,
  baseURL: env.betterAuthUrl,
  trustedOrigins: env.trustedOrigins,
  signupMode: env.signupMode,
  inviteCode: env.inviteCode,
});

export { createAuth, type SessionUser };
