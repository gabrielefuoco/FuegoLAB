import type { SessionUser } from "./createAuth";
import type { TokenScope } from "./tokens";

export type AuthMethod = "session" | "token";

export type AppVariables = {
  user: SessionUser;
  requestId?: string;
  authMethod?: AuthMethod;
  tokenScopes?: TokenScope[];
  /** Id della riga `api_tokens` in uso (chiave di quota dell'automazione, ticket 151). */
  tokenId?: string;
};

export type AppEnv = {
  Variables: AppVariables;
};
