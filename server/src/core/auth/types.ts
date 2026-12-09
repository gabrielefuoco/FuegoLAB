import type { SessionUser } from "./createAuth";

export type AppVariables = {
  user: SessionUser;
  requestId?: string;
};

export type AppEnv = {
  Variables: AppVariables;
};
