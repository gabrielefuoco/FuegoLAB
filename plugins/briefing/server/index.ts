import path from "node:path";
import type { Context } from "hono";
import { Hono } from "hono";
import { Type } from "typebox";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb } from "@core/db/client";
import { jsonError } from "@core/http/errors";
import {
  createInstanceResolver,
  requestInstanceId,
  type InstanceResolver,
} from "@core/instances";
import {
  defineBackendApp,
  type RegisteredBackendApp,
} from "@core/registry/defineBackendApp";
import type {
  BackendAgentDefinition,
  PluginDefaultRoutine,
} from "@core/registry/types";
import { briefingCapabilities } from "../capabilities";
import { CURATOR_SYSTEM_PROMPT, CURATOR_TOOL_NAMES } from "./prompt";
import { BRIEFING_SKILL_DIRNAME, briefingSkillFiles } from "./skill";
import { createBriefingTools, discoverFeed } from "./tools";
import {
  BriefingValidationError,
  briefingService as defaultBriefingService,
  createBriefingService,
  type BriefingDatabase,
} from "./briefingService";
import type { FetchLike } from "./fetchJob";
import { briefingSchema } from "./schema";
import type {
  CreateBriefingSourceInput,
  UpdateBriefingSourcePatch,
} from "./types";

/**
 * Plugin Briefing (ticket 184): le fonti dell'app, il job di fetch e la lettura degli
 * item nuovi. Il Curatore (agente unico, ticket 185) ha qui prompt, tool e skill.
 */

const SourceKindSchema = Type.Union([
  Type.Literal("rss"),
  Type.Literal("youtube"),
]);
const SourceTierSchema = Type.Union([
  Type.Literal("important"),
  Type.Literal("normal"),
]);

const CreateSourceSchema = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 200 }),
    url: Type.String({ minLength: 1, maxLength: 2048 }),
    kind: SourceKindSchema,
    tier: Type.Optional(SourceTierSchema),
    category: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    active: Type.Optional(Type.Boolean()),
    // Convenzione del Core: le POST accettano l'istanza anche nel corpo (QA giro 3, D9).
    instanceId: Type.Optional(Type.String({ maxLength: 200 })),
    instance: Type.Optional(Type.String({ maxLength: 200 })),
  },
  { additionalProperties: false },
);

const UpdateSourceSchema = Type.Object(
  {
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    url: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
    kind: Type.Optional(SourceKindSchema),
    tier: Type.Optional(SourceTierSchema),
    category: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    active: Type.Optional(Type.Boolean()),
    instanceId: Type.Optional(Type.String({ maxLength: 200 })),
    instance: Type.Optional(Type.String({ maxLength: 200 })),
  },
  { additionalProperties: false },
);

function validationErrorResponse(
  c: Context<AppEnv>,
  error: unknown,
): Response {
  if (error instanceof BriefingValidationError) {
    return jsonError(c, "VALIDATION", error.message, 400);
  }
  throw error;
}

const DiscoverSchema = Type.Object(
  {
    url: Type.String({ minLength: 1, maxLength: 2048 }),
  },
  { additionalProperties: false },
);

/** `undefined` se assente, `null` se non è una data ISO valida. */
function parseQueryDate(value: string | undefined): Date | undefined | null {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

async function readJsonBody(
  c: Context<AppEnv>,
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, body: await c.req.json() };
  } catch {
    return {
      ok: false,
      response: jsonError(c, "VALIDATION", "Corpo JSON non valido", 400),
    };
  }
}

/**
 * La routine dell'istanza Briefing (ticket 186): ogni mattina alle 06:00 (ora italiana) il
 * Curatore scrive il briefing di oggi. Il Core la crea alla nascita di ogni istanza
 * (`defaultRoutine` nel contratto backend); orario e istruzione restano modificabili dalla
 * UI delle routine.
 */
export const BRIEFING_DEFAULT_ROUTINE: Omit<PluginDefaultRoutine, "beforeRun"> = {
  agentId: "curator",
  name: "Briefing delle 06:00",
  instruction: "Scrivi il briefing di oggi",
  triggerKind: "schedule",
  cron: "0 6 * * *",
  timezone: "Europe/Rome",
};

export interface CreateBriefingBackendAppOptions {
  db?: BriefingDatabase;
  resolveInstance?: InstanceResolver;
  fetchImpl?: FetchLike;
  now?: () => Date;
}

export function createBriefingBackendApp(
  options: CreateBriefingBackendAppOptions = {},
): RegisteredBackendApp {
  const service =
    options.db || options.fetchImpl || options.now
      ? createBriefingService({
          db: options.db,
          fetchImpl: options.fetchImpl,
          now: options.now,
        })
      : defaultBriefingService;

  const resolveInstance =
    options.resolveInstance ??
    createInstanceResolver(options.db ?? defaultDb);

  const curatorAgent: BackendAgentDefinition & { toolNames: string[] } = {
    id: "curator",
    name: "Curatore",
    systemPrompt: CURATOR_SYSTEM_PROMPT,
    thinkingLevel: "low",
    // I tool del plugin (fonti e item). Il resto è del Core: `read`/`write`/`save_artifact`
    // col workspace, più `web_search`/`fetch_content` dalla policy (ticket 212).
    toolNames: [...CURATOR_TOOL_NAMES],
    // Il Curatore lavora nel workspace dell'istanza, senza shell: scrive i briefing in
    // `briefings/` e li salva come artefatti; le skill sono in sola lettura.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    policy: { writableDirs: ["notes", "scripts", "out", "briefings"] },
    toolLabels: {
      briefing_list_sources: "Guardo le fonti del briefing...",
      briefing_add_source: "Cerco il feed della fonte...",
      briefing_set_source: "Aggiorno la fonte...",
      briefing_get_items: "Raccolgo gli item nuovi...",
    },
    // La skill `briefing` (SKILL.md + references) viene seminata nel workspace dal Core
    // prima del loader: il prompt la nomina, il corpo si legge quando serve.
    skillSeeds: { [BRIEFING_SKILL_DIRNAME]: briefingSkillFiles() },
    createTools: (ctx) =>
      createBriefingTools(ctx, {
        service,
        fetchImpl: options.fetchImpl ?? fetch,
      }),
  };

  return defineBackendApp({
    id: "briefing",
    capabilities: briefingCapabilities,
    schema: briefingSchema,
    migrationsDir: path.resolve(import.meta.dir, "drizzle"),
    agents: { curator: curatorAgent },
    hitlHandlers: {},
    /**
     * Ticket 186: la routine delle 06:00 è dell'istanza. `beforeRun` è il **fetch** (184):
     * è un passo deterministico della routine, prima del messaggio al Curatore — il tool
     * `briefing_get_items` legge soltanto, non scarica (una strada sola, niente doppioni).
     */
    defaultRoutine: {
      ...BRIEFING_DEFAULT_ROUTINE,
      beforeRun: async ({ instanceId }) => {
        await service.fetch(instanceId);
      },
    },
    mountRoutes(api: Hono<AppEnv>) {
      // GET /api/briefing/sources
      api.get("/briefing/sources", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "briefing",
          resolveInstance,
        );
        return c.json(service.listSources(instanceId));
      });

      // POST /api/briefing/sources
      api.post("/briefing/sources", async (c) => {
        const user = c.get("user");
        const parsed = await readJsonBody(c);
        if (!parsed.ok) return parsed.response;
        const instanceId = requestInstanceId(
          c,
          user,
          "briefing",
          resolveInstance,
          parsed.body,
        );
        if (!Value.Check(CreateSourceSchema, parsed.body)) {
          return jsonError(c, "VALIDATION", "Dati fonte non validi", 400);
        }
        try {
          const source = service.createSource(
            instanceId,
            parsed.body as CreateBriefingSourceInput,
          );
          return c.json(source, 201);
        } catch (error) {
          return validationErrorResponse(c, error);
        }
      });

      // PATCH /api/briefing/sources/:id
      api.patch("/briefing/sources/:id", async (c) => {
        const user = c.get("user");
        const parsed = await readJsonBody(c);
        if (!parsed.ok) return parsed.response;
        const instanceId = requestInstanceId(
          c,
          user,
          "briefing",
          resolveInstance,
          parsed.body,
        );
        if (!Value.Check(UpdateSourceSchema, parsed.body)) {
          return jsonError(c, "VALIDATION", "Dati aggiornamento non validi", 400);
        }
        try {
          const updated = service.updateSource(
            instanceId,
            c.req.param("id"),
            parsed.body as UpdateBriefingSourcePatch,
          );
          if (!updated) {
            return jsonError(c, "NOT_FOUND", "Fonte non trovata", 404);
          }
          return c.json(updated);
        } catch (error) {
          return validationErrorResponse(c, error);
        }
      });

      // DELETE /api/briefing/sources/:id
      api.delete("/briefing/sources/:id", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "briefing",
          resolveInstance,
        );
        const removed = service.deleteSource(instanceId, c.req.param("id"));
        if (!removed) {
          return jsonError(c, "NOT_FOUND", "Fonte non trovata", 404);
        }
        return c.json({ ok: true });
      });

      // POST /api/briefing/discover — la discovery del feed del pulsante «Aggiungi fonte».
      // È **la stessa** del tool `briefing_add_source` (ticket 185): una funzione sola.
      api.post("/briefing/discover", async (c) => {
        const parsed = await readJsonBody(c);
        if (!parsed.ok) return parsed.response;
        if (!Value.Check(DiscoverSchema, parsed.body)) {
          return jsonError(c, "VALIDATION", "URL della fonte non valido", 400);
        }
        const { url } = parsed.body as { url: string };
        const result = await discoverFeed(
          { url },
          options.fetchImpl ?? fetch,
        );
        return c.json(result);
      });

      // POST /api/briefing/fetch — il job, non l'agente
      api.post("/briefing/fetch", async (c) => {
        const user = c.get("user");
        // Corpo opzionale: `{ "instanceId": "…" }` (convenzione del Core, QA giro 3, D9).
        let body: unknown;
        try {
          const raw = await c.req.text();
          if (raw.trim()) body = JSON.parse(raw) as unknown;
        } catch {
          return jsonError(c, "VALIDATION", "Corpo JSON non valido", 400);
        }
        const instanceId = requestInstanceId(
          c,
          user,
          "briefing",
          resolveInstance,
          body,
        );
        return c.json(await service.fetch(instanceId));
      });

      // GET /api/briefing/items?since=&publishedSince=&sourceId=&limit=
      api.get("/briefing/items", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "briefing",
          resolveInstance,
        );

        const since = parseQueryDate(c.req.query("since"));
        if (since === null) {
          return jsonError(c, "VALIDATION", "Parametro since non valido", 400);
        }
        const publishedSince = parseQueryDate(c.req.query("publishedSince"));
        if (publishedSince === null) {
          return jsonError(
            c,
            "VALIDATION",
            "Parametro publishedSince non valido",
            400,
          );
        }

        const limitRaw = c.req.query("limit");
        let limit: number | undefined;
        if (limitRaw !== undefined) {
          const parsed = Number(limitRaw);
          if (!Number.isFinite(parsed) || parsed <= 0) {
            return jsonError(c, "VALIDATION", "Parametro limit non valido", 400);
          }
          limit = Math.trunc(parsed);
        }

        const sourceId = c.req.query("sourceId")?.trim() || undefined;
        return c.json(
          service.listItems(instanceId, {
            ...(since ? { since } : {}),
            ...(publishedSince ? { publishedSince } : {}),
            ...(sourceId ? { sourceId } : {}),
            ...(limit !== undefined ? { limit } : {}),
          }),
        );
      });
    },
  });
}

export const briefingBackendApp: RegisteredBackendApp =
  createBriefingBackendApp();

export default briefingBackendApp;

export {
  briefingService,
  createBriefingService,
  BriefingValidationError,
  type BriefingDatabase,
  type BriefingService,
  type BriefingServiceDeps,
} from "./briefingService";
export {
  cleanHtmlText,
  decodeEntities,
  normalizeUrl,
  parseFeed,
  parseFeedDate,
  type ParseFeedOptions,
  type ParsedFeed,
  type ParsedFeedFormat,
  type ParsedFeedItem,
} from "./feedParser";
export {
  runFetchJob,
  type FetchJobOptions,
  type FetchLike,
} from "./fetchJob";
export { briefingCapabilities } from "../capabilities";
export {
  briefingItems,
  briefingSchema,
  briefingSources,
} from "./schema";
export type * from "./types";
