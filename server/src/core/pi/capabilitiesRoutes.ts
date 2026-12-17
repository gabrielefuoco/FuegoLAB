import { Hono } from "hono";
import type { AppEnv } from "../auth/types";
import type { ChatDb } from "../chat/messagesRepo";
import { countOpenWaits, listOpenWaits } from "../waits/store";
import { jsonError } from "../http/errors";
import type { BackendAppDefinition } from "../registry/types";
import { resolveUi } from "@fuegolab/shared/plugin";
import type { ProviderHost } from "../providers/types";
import { describeWritableAreas } from "./toolPolicy";

export interface CapabilitiesRoutesDeps {
  getApp: (appId: string) => BackendAppDefinition | undefined;
  sessionHost: Pick<ProviderHost, "inspectAgentPolicy">;
  /**
   * Le attese aperte (ticket 154) sono un dato dell'agente, non del plugin: la diagnostica
   * che elenca agenti le mostra qui. Opzionale: senza DB (test di sola policy) vale 0.
   */
  db?: ChatDb;
}

/**
 * La capability `ui` vive sulla **dichiarazione** del plugin (`defineBackendApp`), non
 * sull'app istanziata: qui la si legge quando c'è, senza rendere obbligatorio il tipo
 * forte (`BackendAppDefinition` basta a tutto il resto).
 */
function declaresUi(appDef: BackendAppDefinition | undefined): boolean {
  const capabilities = (appDef as { capabilities?: { ui?: unknown } } | undefined)
    ?.capabilities;
  return Boolean(resolveUi(capabilities as { ui?: unknown } as never));
}

/**
 * `GET /api/apps/:appId/agents/:agentId/capabilities` — la diagnostica del ticket 130.
 *
 * La superficie dei tool e i confini di scrittura non devono essere impliciti nel codice:
 * qui si leggono per agente, con la stessa policy che i tool applicano a ogni chiamata.
 * Dietro `requireAuth` (montata nel router protetto), come tutto il resto di `/api`.
 */
export function createCapabilitiesRoutes(
  deps: CapabilitiesRoutesDeps,
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get("/apps/:appId/agents/:agentId/capabilities", (c) => {
    const appDef = deps.getApp(c.req.param("appId"));
    const agent = appDef?.agents[c.req.param("agentId")];
    if (!appDef || !agent) {
      return jsonError(c, "NOT_FOUND", "Agente non trovato", 404);
    }

    const user = c.get("user");
    const openWaits = deps.db
      ? countOpenWaits(deps.db, {
          userId: user.id,
          appId: appDef.id,
          agentId: agent.id,
        })
      : 0;

    const policy = deps.sessionHost.inspectAgentPolicy(agent, {
      ui: declaresUi(appDef),
    });
    return c.json({
      appId: appDef.id,
      agentId: policy.agentId,
      workspaceEnabled: policy.workspaceEnabled,
      skillsMode: policy.skillsMode,
      sandboxBashEnabled: policy.sandboxBashEnabled,
      /** Ticket 216: l'agente può delegare a slave in background? Solo se lo dichiara. */
      slaveTools: policy.slaveTools,
      /**
       * Ticket 154: quante attese sono aperte per questo agente. `open_waits` in snake_case
       * come nel contratto del ticket, così uno script non deve indovinare il nome.
       */
      openWaits,
      open_waits: openWaits,
      waits: deps.db
        ? listOpenWaits(deps.db, {
            userId: user.id,
            appId: appDef.id,
            agentId: agent.id,
          }).map((wait) => ({
            id: wait.id,
            note: wait.note,
            chatId: wait.chatId,
            routineId: wait.routineId,
            openedAt: wait.openedAt.toISOString(),
          }))
        : [],
      tools: {
        core: [...policy.coreToolNames],
        web: [...policy.webToolNames],
        plugin: [...policy.pluginToolNames],
        allowed: [...policy.allowedToolNames],
      },
      writes: {
        writableDirs: [...policy.writableDirs],
        deniedWriteDirs: [...policy.deniedWriteDirs],
        maxWriteBytes: policy.maxWriteBytes,
        summary: describeWritableAreas(policy),
      },
      hitlToolNames: [...policy.hitlToolNames],
    });
  });

  return router;
}
