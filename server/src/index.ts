import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { serveStatic } from "hono/serve-static";
import { env } from "./core/env";
import "./core/db/migrate";
import { sqlite } from "./core/db/client";
import { auth } from "./core/auth/auth";
import { requireAuth } from "./core/auth/middleware";
import { tokenRoutes } from "./core/auth/tokenRoutes";
import type { AppEnv } from "./core/auth/types";
import { chatRoutes } from "./core/chat/routes";
import { hitlRoutes } from "./core/hitl/routes";
import { createAttachmentRoutes } from "./core/attachments/routes";
import { createWorkspaceRoutes } from "./core/workspace/routes";
import { createSkillRoutes } from "./core/workspace/skillRoutes";
import { errorHandler, jsonError, notFoundHandler } from "./core/http/errors";
import { requestLogger } from "./core/http/logger";
import {
  enforceMessageLengthCap,
  rateLimitMessages,
} from "./core/http/rateLimit";
import { backendApps, getBackendApp } from "./core/registry";
import * as sessionHostModule from "./core/pi/sessionHost";

const app = new Hono<AppEnv>();

app.onError(errorHandler);
app.notFound(notFoundHandler);
app.use("*", requestLogger);

// Healthcheck pubblico per container e reverse proxy (fuori da requireAuth)
app.get("/api/health", (c) => c.json({ ok: true }));

// Better Auth endpoints (/api/auth/*)
app.all("/api/auth/*", (c) => auth.handler(c.req.raw));

// Sotto-router protetto per tutte le API applicative
const api = new Hono<AppEnv>();
api.use("*", requireAuth);
api.use("/chats/:chatId/messages", rateLimitMessages, enforceMessageLengthCap);
api.route("/", tokenRoutes);
api.route("/", chatRoutes);
api.route("/", hitlRoutes);
api.route("/", createAttachmentRoutes());
api.route("/", createWorkspaceRoutes());
api.route("/", createSkillRoutes());

for (const registeredApp of backendApps) {
  getBackendApp(registeredApp.id)?.mountRoutes(api);
}

// Qualsiasi rotta /api/* inesistente risponde 404 JSON (mai fallback SPA HTML)
api.all("*", (c) => jsonError(c, "NOT_FOUND", "Endpoint non trovato", 404));

app.route("/api", api);

// Static files + SPA fallback da PUBLIC_DIR (se esiste), senza mai intercettare /api/*
const publicDir = process.env.PUBLIC_DIR?.trim()
  ? path.resolve(process.env.PUBLIC_DIR.trim())
  : path.resolve(import.meta.dir, "..", "..", "public");

if (fs.existsSync(publicDir) && fs.statSync(publicDir).isDirectory()) {
  app.use(
    "/*",
    serveStatic({
      root: publicDir,
      join: (...paths) => path.join(...paths),
      isDir: (targetPath) => {
        try {
          return fs.statSync(targetPath).isDirectory();
        } catch {
          return false;
        }
      },
      getContent: async (targetPath) => {
        const resolved = path.resolve(targetPath);
        if (
          resolved !== publicDir &&
          !resolved.startsWith(publicDir + path.sep)
        ) {
          return null;
        }
        try {
          if (!fs.statSync(resolved).isFile()) return null;
        } catch {
          return null;
        }
        return Bun.file(resolved);
      },
    }),
  );

  const indexHtmlPath = path.join(publicDir, "index.html");
  app.get("*", async (c, next) => {
    if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
      return next();
    }
    if (!fs.existsSync(indexHtmlPath)) {
      return next();
    }
    const html = await Bun.file(indexHtmlPath).text();
    return c.html(html);
  });
}

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ ts: new Date().toISOString(), event: "shutdown", signal }));

  try {
    // TODO(ticket 018): chiamare direttamente piSessionHost.disposeAll() quando sessionHost.ts esporta piSessionHost
    const host = (
      sessionHostModule as {
        piSessionHost?: { disposeAll?: () => Promise<void> | void };
      }
    ).piSessionHost;
    if (host?.disposeAll) {
      await host.disposeAll();
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "shutdown_error",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  } finally {
    try {
      sqlite.close();
    } catch {
      // ignore already-closed DB
    }
    process.exit(0);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

export { app };

export default {
  port: env.port,
  fetch: app.fetch,
  idleTimeout: 120,
};
