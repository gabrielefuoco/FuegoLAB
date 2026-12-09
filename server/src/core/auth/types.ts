import type { SessionUser } from "./auth";

export type AppVariables = {
  user: SessionUser;
  requestId?: string;
};

export type AppEnv = {
  Variables: AppVariables;
};
