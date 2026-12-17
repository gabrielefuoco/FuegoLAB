import path from "node:path";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { Type } from "typebox";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb, type CoreDb } from "@core/db/client";
import {
  createInstanceResolver,
  requestInstanceId,
  type InstanceResolver,
} from "@core/instances";
import { defineBackendApp, type RegisteredBackendApp } from "@core/registry/defineBackendApp";
import { notesCapabilities } from "../capabilities";
import { notesEntries, notesSchema } from "./schema";

/**
 * Gate "quarta app" (ticket 133): un plugin completo — agente, tabella, migration e una
 * rotta — dichiarato **senza toccare `server/src/core/`**. Il registry lo scopre perché
 * `scripts/gen-plugin-registry.ts` legge `plugins/*`.
 *
 * Come gli altri plugin (ticket 134) espone **dichiarazione** + **factory**: il core chiama
 * `createNotesBackendApp({ db })` con lo scoped db del plugin, quindi qui si usa `options.db`
 * e mai il `db` globale (che resta solo come fallback per test e CLI).
 *
 * Questo file vive in `scripts/fixtures/fourth-app/` e viene materializzato in
 * `plugins/notes/` da `bun run gate:fourth-app`: la suite normale non lo importa.
 */
const SCRIBE_PROMPT = `Sei lo Scriba: tieni le note dell'utente in ordine.

Leggi le note con list_notes e proponi nuovi appunti solo quando servono davvero.
Rispondi in italiano, conciso.`;

/**
 * `db` è il confine del plugin: senza core (test, CLI) si ricade sul default lazily.
 */
export function createNotesBackendApp(
  options: { db?: CoreDb; resolveInstance?: InstanceResolver } = {},
): RegisteredBackendApp {
  const database = options.db ?? defaultDb;
  const resolveInstance =
    options.resolveInstance ?? createInstanceResolver(options.db ?? defaultDb);

  return defineBackendApp({
    id: "notes",
    capabilities: notesCapabilities,
    schema: notesSchema,
    migrationsDir: path.resolve(import.meta.dir, "drizzle"),
    agents: {
      scribe: {
        id: "scribe",
        name: "Scriba",
        systemPrompt: SCRIBE_PROMPT,
        thinkingLevel: "low",
        toolLabels: { list_notes: "Leggo le tue note..." },
        createTools: (ctx) => [
          {
            name: "list_notes",
            label: "Leggo le tue note...",
            description: "Elenca le note dell'utente, dalla più recente",
            parameters: Type.Object({}),
            async execute() {
              const rows = database
                .select()
                .from(notesEntries)
                .where(eq(notesEntries.instanceId, ctx.instanceId ?? ""))
                .all();
              return {
                content: [{ type: "text" as const, text: JSON.stringify(rows) }],
                details: {},
              };
            },
          },
        ],
      },
    },
    hitlHandlers: {},
    mountRoutes(router: Hono<AppEnv>) {
      // Il core monta questo sub-router sotto `/api`: la rotta finale è `GET /api/notes`.
      router.get("/notes", (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(
          c,
          user,
          "notes",
          resolveInstance,
        );
        const rows = database
          .select()
          .from(notesEntries)
          .where(eq(notesEntries.instanceId, instanceId))
          .all();
        return c.json(rows);
      });
    },
  });
}

export const notesBackendApp: RegisteredBackendApp = createNotesBackendApp();

export default notesBackendApp;
