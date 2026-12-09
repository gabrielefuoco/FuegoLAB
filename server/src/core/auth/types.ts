import type { SessionUser } from "./createAuth";
import type { TokenScope } from "./tokens";

export type AuthMethod = "session" | "token";

export type AppVariables = {
  user: SessionUser;
  requestId?: string;
  authMethod?: AuthMethod;
  tokenScopes?: TokenScope[];
};

export type AppEnv = {
  Variables: AppVariables;
};
