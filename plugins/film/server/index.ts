import { Hono } from "hono";
import { Type } from "typebox";
import Value from "typebox/value";
import type { AppEnv } from "@core/auth/types";
import { db as defaultDb, type CoreDb } from "@core/db/client";
import { jsonError } from "@core/http/errors";
import {
  createInstanceResolver,
  requestInstanceId,
  roleOf,
  type InstanceResolver,
  type InstanceRole,
} from "@core/instances";
import {
  defineBackendApp,
  type RegisteredBackendApp,
} from "@core/registry/defineBackendApp";
import type {
  BackendAgentDefinition,
  PluginDefaultRoutine,
} from "@core/registry/types";
import type {
  PluginSecretDeleter,
  PluginSecretReader,
  PluginSecretWriter,
} from "@core/secrets/service";
import { filmCapabilities } from "../capabilities";
import {
  createFilmDetailService,
  type FilmDetailServiceOptions,
} from "./detail";
import { createFilmHitlHandlers } from "./hitlHandlers";
import { YACA_SYSTEM_PROMPT } from "./prompt";
import { FILM_TOOL_LABELS, createTools } from "./tools";
import {
  FILM_TOKEN_SECRET_KEY,
  YACA_PROFILE_EMOJI_MAX,
  YACA_PROFILE_NAME_MAX,
  YacaApiError,
  buildYacaTokenLabel,
  createYacaClient,
  type YacaClientOptions,
} from "./yacaClient";

const OnboardingBodySchema = Type.Object(
  {
    email: Type.String({ minLength: 1, maxLength: 320 }),
    password: Type.String({ minLength: 1, maxLength: 1024 }),
  },
  { additionalProperties: false },
);

const ActivateProfileBodySchema = Type.Object(
  {
    profileId: Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: false },
);

const CreateProfileBodySchema = Type.Object(
  {
    nome: Type.String({ minLength: 1, maxLength: 200 }),
    emoji: Type.Optional(Type.String({ maxLength: 32 })),
  },
  // Niente `tipo`: il cambio/impostazione del tipo resta esclusiva del frontend YACA.
  { additionalProperties: false },
);

const RenameProfileBodySchema = Type.Object(
  {
    nome: Type.String({ minLength: 1, maxLength: 200 }),
  },
  // Niente `tipo`: il cambio del tipo resta esclusiva del frontend YACA.
  { additionalProperties: false },
);

const WriteCureBodySchema = Type.Object(
  {
    operazioni: Type.Array(Type.Unknown()),
    expectedVersion: Type.Optional(Type.Integer({ minimum: 0 })),
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  },
  { additionalProperties: false },
);

const OptionalProfileBodySchema = Type.Object(
  {
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  },
  { additionalProperties: false },
);

const ExploreToggleBodySchema = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 256 }),
    attivo: Type.Boolean(),
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  },
  { additionalProperties: false },
);

const ExploreOrderBodySchema = Type.Object(
  {
    ids: Type.Array(Type.String({ minLength: 1, maxLength: 256 })),
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  },
  { additionalProperties: false },
);

const PreviewBodySchema = Type.Object(
  {
    id: Type.String({ minLength: 1, maxLength: 256 }),
    type: Type.Union([Type.Literal("movie"), Type.Literal("series")]),
    profileId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
  },
  { additionalProperties: false },
);

/**
 * Routine di default settimanale dell'istanza YACA (ticket 07): ogni domenica alle 20:00
 * (ora italiana) controlla `stato` e propone voti/ricompilazione solo se ci sono novità;
 * altrimenti risponde in una riga senza aprire card né fare rumore.
 * Restano modificabili e disattivabili dalla schermata Routine del Core.
 */
export const FILM_DEFAULT_ROUTINE: PluginDefaultRoutine = {
  agentId: "yaca",
  name: "Revisione settimanale",
  instruction:
    'Controlla `stato` del profilo attivo (e `semi` se serve). Se `segnaliDopo` ≥ 3 oppure ci sono titoli visti senza voto (`tipo: "watched"`), chiama `proponi_voti` e, solo se `segnaliDopo` ≥ 3, suggerisci all\'utente di ricompilare con `compila` dopo la conferma (non lanciare `compila` da sola). Se non c\'è niente di nuovo, rispondi in una riga che è tutto tranquillo senza proporre nulla.',
  triggerKind: "schedule",
  cron: "0 20 * * 0",
  timezone: "Europe/Rome",
};

export interface CreateFilmBackendAppOptions {
  db?: CoreDb;
  /** Risolve l'istanza di una rotta (`?instance=` o istanza di default dell'utente). */
  resolveInstance?: InstanceResolver;
  /** Legge il ruolo dell'utente nell'istanza sul db reale del Core (evita lo scoped db). */
  roleOf?: (instanceId: string, userId: string) => InstanceRole | null;
  /** Lettore dei segreti d'istanza passato dal Core. */
  getSecret?: PluginSecretReader;
  /** Scrittore dei segreti d'istanza passato dal Core (evita che il token esca al client). */
  setSecret?: PluginSecretWriter;
  /** Rimozione dei segreti d'istanza passata dal Core (idempotente). */
  deleteSecret?: PluginSecretDeleter;
  /** Configurazione opzionale del client YACA (baseUrl, timeout, fetchImpl nei test). */
  yaca?: Omit<YacaClientOptions, "getSecret">;
  /** Opzioni opzionali per la cache delle schede titolo (ticket 05). */
  detail?: Omit<FilmDetailServiceOptions, "yaca">;
}

export function createFilmBackendApp(
  options: CreateFilmBackendAppOptions = {},
): RegisteredBackendApp {
  const database = options.db ?? defaultDb;
  const resolveInstance =
    options.resolveInstance ?? createInstanceResolver(database);
  const getRole =
    options.roleOf ??
    ((instanceId: string, userId: string) => roleOf(database, instanceId, userId));
  const { setSecret, deleteSecret } = options;
  const yaca = createYacaClient({
    ...(options.yaca ?? {}),
    ...(options.getSecret ? { getSecret: options.getSecret } : {}),
  });
  const detail = createFilmDetailService({
    yaca,
    ...(options.detail ?? {}),
  });

  const yacaAgent: BackendAgentDefinition = {
    id: "yaca",
    name: "YACA",
    systemPrompt: YACA_SYSTEM_PROMPT,
    thinkingLevel: "low",
    // `workspace: true` + `skills: "readonly"` (senza sandbox/terminale) servono alla skill
    // OpenUI (`skills/widget`) e alla skill condivisa `artefatti` seminate dal Core.
    toolbox: { workspace: true, sandbox: false, skills: "readonly" },
    // I documenti di memoria per profilo (`gusti.md`, `scelte.md`, `contesti/*.md`) vivono
    // in `persone/<profilo>/` come artefatti; `inbox/` e `skills/` restano in sola lettura.
    policy: { writableDirs: ["notes", "scripts", "out", "persone"] },
    toolLabels: FILM_TOOL_LABELS,
    createTools: (ctx) => createTools(ctx, { yaca, detail }),
  };

  return defineBackendApp({
    id: "film",
    capabilities: filmCapabilities,
    defaultInstanceName: "Cinema",
    secrets: [{ key: FILM_TOKEN_SECRET_KEY, label: "Token API YACA" }],
    agents: { yaca: yacaAgent },
    defaultRoutine: FILM_DEFAULT_ROUTINE,
    hitlHandlers: createFilmHitlHandlers({ yaca }),

    mountRoutes(api: Hono<AppEnv>) {
      const readBody = async (c: Parameters<typeof jsonError>[0]) => {
        try {
          return await c.req.json();
        } catch {
          return undefined;
        }
      };

      const readOptionalObjectBody = async (
        c: Parameters<typeof jsonError>[0],
      ): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false }> => {
        const text = await c.req.text().catch(() => "");
        if (!text.trim()) return { ok: true, value: {} };
        try {
          const parsed = JSON.parse(text) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return { ok: true, value: parsed as Record<string, unknown> };
          }
          return { ok: false };
        } catch {
          return { ok: false };
        }
      };

      const respondYacaError = (
        c: Parameters<typeof jsonError>[0],
        err: unknown,
        fallbackMessage: string,
      ) => {
        if (err instanceof YacaApiError) {
          return c.json(
            {
              code: err.code,
              message: err.message,
            },
            err.status as 400 | 401 | 404 | 409 | 429 | 500 | 502 | 503,
          );
        }
        return jsonError(c, "INTERNAL", fallbackMessage, 500);
      };

      const readProfileIdQuery = (c: Parameters<typeof jsonError>[0]) => {
        const raw = c.req.query("profileId");
        return raw && raw.trim() ? raw.trim() : undefined;
      };

      // GET /api/film/status?instance=
      // Non espone mai il token: legge il segreto solo lato server per interrogare YACA.
      api.get("/film/status", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);

        const tokenRead = yaca.readToken(instanceId);
        if (!tokenRead.ok) {
          if (tokenRead.reason === "missing") {
            return c.json({
              connected: false,
              status: "disconnected" as const,
              profiles: [],
              activeProfileId: null,
              baseUrl: yaca.baseUrl,
            });
          }
          return c.json({
            connected: false,
            status: "error" as const,
            errorCode: tokenRead.code,
            error: tokenRead.message,
            profiles: [],
            activeProfileId: null,
            baseUrl: yaca.baseUrl,
          });
        }

        try {
          const { profiles, activeProfileId } = await yaca.listProfiles(tokenRead.token);
          return c.json({
            connected: true,
            status: "ok" as const,
            profiles,
            activeProfileId,
            baseUrl: yaca.baseUrl,
          });
        } catch (err) {
          const yacaErr =
            err instanceof YacaApiError
              ? err
              : new YacaApiError({
                  code: "errore_yaca",
                  message: "Impossibile verificare lo stato su YACA.",
                  status: 503,
                  kind: "unreachable",
                });
          return c.json({
            connected: false,
            status: "error" as const,
            errorCode: yacaErr.code,
            error: yacaErr.message,
            profiles: [],
            activeProfileId: null,
            baseUrl: yaca.baseUrl,
          });
        }
      });

      // POST /api/film/onboarding?instance= — solo titolare
      //
      // Password, `stremioAuthKey` e token YACA restano sempre lato server: il plugin
      // salva il token direttamente nello store cifrato del Core tramite `setSecret` e
      // restituisce al client solo lo stato e i profili (CONTEXT.md «Segreto»).
      api.post("/film/onboarding", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        if (getRole(instanceId, user.id) !== "owner") {
          return jsonError(
            c,
            "FORBIDDEN",
            "Solo il titolare può collegare l'account YACA dell'istanza",
            403,
          );
        }

        const body = await readBody(c);
        if (body === undefined || !Value.Check(OnboardingBodySchema, body)) {
          return jsonError(c, "VALIDATION", "Inserisci email e password Stremio.", 400);
        }

        const email = body.email.trim();
        const password = body.password;
        if (!email || !password) {
          return jsonError(c, "VALIDATION", "Inserisci email e password Stremio.", 400);
        }

        if (!setSecret) {
          return jsonError(
            c,
            "INTERNAL",
            "Impossibile salvare il token YACA: scrittore dei segreti non configurato.",
            500,
          );
        }

        try {
          const authKey = await yaca.loginStremio(email, password);
          const auth = await yaca.authenticateWithStremioKey(
            authKey,
            buildYacaTokenLabel(instanceId),
          );
          setSecret(instanceId, FILM_TOKEN_SECRET_KEY, auth.token, user.id);
          return c.json({
            connected: true,
            profiles: auth.profiles,
            activeProfileId: auth.activeProfileId,
          });
        } catch (err) {
          if (err instanceof YacaApiError) {
            return c.json(
              {
                code: err.code,
                message: err.message,
              },
              err.status as 400 | 401 | 404 | 429 | 502 | 503,
            );
          }
          if (err && typeof err === "object" && "status" in err && "code" in err && "message" in err) {
            const appErr = err as { code: string; message: string; status: number };
            return jsonError(
              c,
              appErr.code as Parameters<typeof jsonError>[1],
              appErr.message,
              appErr.status as Parameters<typeof jsonError>[3],
            );
          }
          return jsonError(
            c,
            "INTERNAL",
            "Impossibile completare il collegamento con YACA.",
            500,
          );
        }
      });

      // POST /api/film/disconnect?instance= — solo titolare
      //
      // Revoca il token remoto su YACA in best effort usando `getSecret` e poi cancella
      // sempre il segreto locale con `deleteSecret` (anche se YACA è irraggiungibile).
      api.post("/film/disconnect", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        if (getRole(instanceId, user.id) !== "owner") {
          return jsonError(
            c,
            "FORBIDDEN",
            "Solo il titolare può disconnettere l'account YACA dell'istanza",
            403,
          );
        }

        if (!deleteSecret) {
          return jsonError(
            c,
            "INTERNAL",
            "Impossibile rimuovere il token YACA: cancellazione segreti non configurata.",
            500,
          );
        }

        let revoked = false;
        let warning: string | undefined;

        const tokenRead = yaca.readToken(instanceId);
        if (!tokenRead.ok) {
          if (tokenRead.reason === "unavailable") {
            warning =
              "Impossibile leggere il token salvato per la revoca remota; rimuovo il segreto locale.";
          }
        } else {
          try {
            await yaca.revokeToken(tokenRead.token);
            revoked = true;
          } catch (err) {
            // Un 401 indica che il token era già revocato o non più valido su YACA.
            if (err instanceof YacaApiError && err.status === 401) {
              revoked = true;
            } else {
              warning =
                "YACA non è raggiungibile per revocare il token remoto: il segreto locale è stato comunque rimosso.";
            }
          }
        }

        deleteSecret(instanceId, FILM_TOKEN_SECRET_KEY);
        return c.json({
          revoked,
          ...(warning ? { warning } : {}),
        });
      });

      // --- Rotte Home viva in sola lettura (ticket 02) ---

      // GET /api/film/state?instance=&profileId=
      api.get("/film/state", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const state = await yaca.getStateForInstance(
            instanceId,
            readProfileIdQuery(c),
          );
          return c.json(state);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile leggere lo stato del profilo YACA.",
          );
        }
      });

      // GET /api/film/rows?instance=&profileId=
      api.get("/film/rows", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const rows = await yaca.getRowsForInstance(
            instanceId,
            readProfileIdQuery(c),
          );
          return c.json(rows);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile leggere le righe dell'istantanea viva.",
          );
        }
      });

      // GET /api/film/profili?instance=
      api.get("/film/profili", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const result = await yaca.listProfilesForInstance(instanceId);
          return c.json(result);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile leggere i profili dell'account YACA.",
          );
        }
      });

      // POST /api/film/profili?instance= — crea un profilo (solo nome ed emoji opzionale)
      api.post("/film/profili", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const body = await readBody(c);
        if (body === undefined || !Value.Check(CreateProfileBodySchema, body)) {
          return jsonError(
            c,
            "VALIDATION",
            "Corpo non valido: invia `nome` (e `emoji` opzionale). Il tipo si cambia solo su YACA.",
            400,
          );
        }
        const nome = body.nome.trim();
        if (!nome) {
          return jsonError(c, "VALIDATION", "Il nome del profilo è obbligatorio.", 400);
        }
        if (nome.length > YACA_PROFILE_NAME_MAX) {
          return jsonError(
            c,
            "VALIDATION",
            `Il nome del profilo non può superare ${YACA_PROFILE_NAME_MAX} caratteri.`,
            400,
          );
        }
        const rawEmoji = body.emoji?.trim();
        const emoji = rawEmoji ? rawEmoji.slice(0, YACA_PROFILE_EMOJI_MAX) : undefined;
        try {
          const created = await yaca.createProfileForInstance(instanceId, {
            nome,
            ...(emoji ? { emoji } : {}),
          });
          return c.json(created, 201);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile creare il profilo su YACA.",
          );
        }
      });

      // PATCH /api/film/profili/:id?instance= — rinomina un profilo (solo nome, niente tipo)
      api.patch("/film/profili/:id", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const profileId = c.req.param("id")?.trim();
        if (!profileId) {
          return jsonError(c, "VALIDATION", "Indica il profilo da rinominare.", 400);
        }
        const body = await readBody(c);
        if (body === undefined || !Value.Check(RenameProfileBodySchema, body)) {
          return jsonError(
            c,
            "VALIDATION",
            "Corpo non valido: invia solo `nome`. Il tipo si cambia solo su YACA.",
            400,
          );
        }
        const nome = body.nome.trim();
        if (!nome) {
          return jsonError(c, "VALIDATION", "Il nome del profilo è obbligatorio.", 400);
        }
        if (nome.length > YACA_PROFILE_NAME_MAX) {
          return jsonError(
            c,
            "VALIDATION",
            `Il nome del profilo non può superare ${YACA_PROFILE_NAME_MAX} caratteri.`,
            400,
          );
        }
        try {
          const updated = await yaca.renameProfileForInstance(instanceId, profileId, {
            nome,
          });
          return c.json(updated);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile rinominare il profilo su YACA.",
          );
        }
      });

      // DELETE /api/film/profili/:id?instance= — elimina un profilo (conferma gestita dal chiamante)
      api.delete("/film/profili/:id", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const profileId = c.req.param("id")?.trim();
        if (!profileId) {
          return jsonError(c, "VALIDATION", "Indica il profilo da eliminare.", 400);
        }
        try {
          const deleted = await yaca.deleteProfileForInstance(instanceId, profileId);
          return c.json(deleted);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile eliminare il profilo su YACA.",
          );
        }
      });

      // POST /api/film/profili/attiva?instance= — unica scrittura concessa nel ticket 02
      api.post("/film/profili/attiva", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const body = await readBody(c);
        if (body === undefined || !Value.Check(ActivateProfileBodySchema, body)) {
          return jsonError(c, "VALIDATION", "Indica il profilo da attivare.", 400);
        }
        const profileId = body.profileId.trim();
        if (!profileId) {
          return jsonError(c, "VALIDATION", "Indica il profilo da attivare.", 400);
        }
        try {
          const updated = await yaca.activateProfileForInstance(instanceId, profileId);
          return c.json(updated);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile cambiare il profilo attivo su YACA.",
          );
        }
      });

      // GET /api/film/install?instance=
      api.get("/film/install", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const info = await yaca.getInstallInfoForInstance(instanceId);
          return c.json(info);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile costruire l'URL del manifest Stremio.",
          );
        }
      });

      // --- Rotte proxy Home scrivibile e istantanee (ticket 09) ---
      // Nessuna logica di merge lato server: la composizione delle operazioni vive in shared/cureEditing.ts.

      // GET /api/film/cure?instance=&profileId=
      api.get("/film/cure", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const cure = await yaca.getCureForInstance(
            instanceId,
            readProfileIdQuery(c),
          );
          return c.json(cure);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile leggere la cura del profilo YACA.",
          );
        }
      });

      // PUT /api/film/cure?instance=&profileId=
      api.put("/film/cure", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const body = await readBody(c);
        if (body === undefined || !Value.Check(WriteCureBodySchema, body)) {
          return jsonError(
            c,
            "VALIDATION",
            "Corpo cura non valido: invia `operazioni` (array) e `expectedVersion` opzionale intero >= 0.",
            400,
          );
        }

        const forwardBody: Record<string, unknown> = {
          operazioni: body.operazioni,
        };
        if (body.expectedVersion !== undefined) {
          forwardBody.expectedVersion = body.expectedVersion;
        }
        const queryProfileId = readProfileIdQuery(c);
        const bodyProfileId = body.profileId?.trim() || undefined;
        if (!queryProfileId && bodyProfileId) {
          forwardBody.profileId = bodyProfileId;
        }

        try {
          const saved = await yaca.putCureForInstance(
            instanceId,
            forwardBody,
            queryProfileId,
          );
          return c.json(saved);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile salvare la cura del profilo YACA.",
          );
        }
      });

      // POST /api/film/compile?instance=&profileId=
      api.post("/film/compile", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const parsed = await readOptionalObjectBody(c);
        if (!parsed.ok || !Value.Check(OptionalProfileBodySchema, parsed.value)) {
          return jsonError(
            c,
            "VALIDATION",
            "Corpo compilazione non valido: lascia vuoto oppure indica `profileId`.",
            400,
          );
        }

        const queryProfileId = readProfileIdQuery(c);
        const bodyProfileId =
          typeof parsed.value.profileId === "string"
            ? parsed.value.profileId.trim() || undefined
            : undefined;
        const forwardBody: Record<string, unknown> = {};
        if (!queryProfileId && bodyProfileId) {
          forwardBody.profileId = bodyProfileId;
        }

        try {
          const compiled = await yaca.compileForInstance(
            instanceId,
            forwardBody,
            queryProfileId,
          );
          return c.json(compiled);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile compilare la home su YACA.",
          );
        }
      });

      // GET /api/film/istantanee?instance=&profileId=
      api.get("/film/istantanee", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const snapshots = await yaca.getSnapshotsForInstance(
            instanceId,
            readProfileIdQuery(c),
          );
          return c.json(snapshots);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile leggere la cronologia delle istantanee.",
          );
        }
      });

      // POST /api/film/istantanee/:id/attiva?instance=&profileId=
      api.post("/film/istantanee/:id/attiva", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const snapshotId = c.req.param("id")?.trim();
        if (!snapshotId) {
          return jsonError(
            c,
            "VALIDATION",
            "Indica l'id dell'istantanea da attivare.",
            400,
          );
        }

        const parsed = await readOptionalObjectBody(c);
        if (!parsed.ok || !Value.Check(OptionalProfileBodySchema, parsed.value)) {
          return jsonError(
            c,
            "VALIDATION",
            "Corpo attivazione non valido: lascia vuoto oppure indica `profileId`.",
            400,
          );
        }

        const queryProfileId = readProfileIdQuery(c);
        const bodyProfileId =
          typeof parsed.value.profileId === "string"
            ? parsed.value.profileId.trim() || undefined
            : undefined;
        const forwardBody: Record<string, unknown> = {};
        if (!queryProfileId && bodyProfileId) {
          forwardBody.profileId = bodyProfileId;
        }

        try {
          const activated = await yaca.activateSnapshotForInstance(
            instanceId,
            snapshotId,
            forwardBody,
            queryProfileId,
          );
          return c.json(activated);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile attivare l'istantanea selezionata.",
          );
        }
      });

      // --- Rotte Esplora e anteprima catalogo (ticket 11) ---

      // GET /api/film/esplora?instance=&profileId=
      api.get("/film/esplora", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const explore = await yaca.getExploreForInstance(
            instanceId,
            readProfileIdQuery(c),
          );
          return c.json(explore);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile leggere i cataloghi di Esplora da YACA.",
          );
        }
      });

      // POST /api/film/esplora/attiva?instance=&profileId=
      // YACA legge `{ id, attivo, profileId? }` dal body JSON.
      api.post("/film/esplora/attiva", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const body = await readBody(c);
        if (body === undefined || !Value.Check(ExploreToggleBodySchema, body)) {
          return jsonError(
            c,
            "VALIDATION",
            "Corpo non valido: invia `id` (stringa) e `attivo` (booleano).",
            400,
          );
        }
        const catalogId = body.id.trim();
        if (!catalogId) {
          return jsonError(
            c,
            "VALIDATION",
            "Il campo `id` non può essere vuoto.",
            400,
          );
        }
        const profileId = body.profileId?.trim() || readProfileIdQuery(c);
        try {
          const result = await yaca.toggleExploreCatalogForInstance(instanceId, {
            id: catalogId,
            attivo: body.attivo,
            profileId,
          });
          return c.json(result);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile aggiornare lo stato del catalogo su YACA.",
          );
        }
      });

      // POST /api/film/esplora/ordine?instance=&profileId=
      // YACA richiede la permutazione esatta `ids` degli attivi (e `profileId` nel body).
      api.post("/film/esplora/ordine", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const body = await readBody(c);
        if (body === undefined || !Value.Check(ExploreOrderBodySchema, body)) {
          return jsonError(
            c,
            "VALIDATION",
            "Corpo non valido: invia `ids` come array di stringhe non vuote.",
            400,
          );
        }
        const ids = body.ids.map((id) => id.trim());
        if (ids.some((id) => !id)) {
          return jsonError(
            c,
            "VALIDATION",
            "Ogni elemento di `ids` deve essere non vuoto.",
            400,
          );
        }
        const profileId = body.profileId?.trim() || readProfileIdQuery(c);
        try {
          const result = await yaca.reorderExploreCatalogsForInstance(instanceId, {
            ids,
            profileId,
          });
          return c.json(result);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile riordinare i cataloghi su YACA.",
          );
        }
      });

      // POST /api/film/anteprima?instance=&profileId=
      // Proxy verso `POST /api/configurazione/anteprima` con `type` esplicito (`movie`|`series`).
      api.post("/film/anteprima", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const body = await readBody(c);
        if (body === undefined || !Value.Check(PreviewBodySchema, body)) {
          return jsonError(
            c,
            "VALIDATION",
            "Corpo non valido: invia `id` (stringa) e `type` (`movie` o `series`).",
            400,
          );
        }
        const catalogId = body.id.trim();
        if (!catalogId) {
          return jsonError(
            c,
            "VALIDATION",
            "Il campo `id` non può essere vuoto.",
            400,
          );
        }
        const profileId = body.profileId?.trim() || readProfileIdQuery(c);
        try {
          const preview = await yaca.getPreviewForInstance(instanceId, {
            id: catalogId,
            type: body.type,
            profileId,
          });
          return c.json(preview);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile generare l'anteprima del catalogo su YACA.",
          );
        }
      });

      // GET /api/film/ricerca?q=<testo>&limit=<n>&instance=
      // Ricerca leggera titoli usata dalla card HITL `film.proposta` per aggiungere chip semi.
      api.get("/film/ricerca", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        const q = c.req.query("q")?.trim() ?? "";
        if (!q) {
          return jsonError(c, "VALIDATION", "Inserisci un titolo da cercare.", 400);
        }
        const rawLimit = Number(c.req.query("limit") ?? "6");
        const limit = Number.isFinite(rawLimit)
          ? Math.min(Math.max(Math.trunc(rawLimit), 1), 10)
          : 6;
        try {
          const qs = new URLSearchParams({
            tipo: "titolo",
            q: q.slice(0, 120),
            limit: String(limit),
          }).toString();
          const payload = (await yaca.requestForInstance(
            instanceId,
            `/api/ricerca?${qs}`,
            { method: "GET" },
          )) as { results?: unknown[] };
          const rawResults = Array.isArray(payload?.results) ? payload.results : [];
          const results = rawResults
            .slice(0, limit)
            .map((raw) => {
              const item =
                raw && typeof raw === "object"
                  ? (raw as Record<string, unknown>)
                  : {};
              const rawId =
                typeof item.tmdbId === "number" && Number.isSafeInteger(item.tmdbId)
                  ? item.tmdbId
                  : typeof item.id === "number" && Number.isSafeInteger(item.id)
                    ? item.id
                    : typeof item.id === "string" && /^\d+$/.test(item.id)
                      ? Number(item.id)
                      : null;
              if (rawId === null || rawId <= 0) return null;
              const titolo =
                typeof item.titolo === "string" && item.titolo.trim()
                  ? item.titolo.trim()
                  : typeof item.title === "string" && item.title.trim()
                    ? item.title.trim()
                    : typeof item.name === "string" && item.name.trim()
                      ? item.name.trim()
                      : `TMDB ${rawId}`;
              const rawAnno = item.anno ?? item.year ?? item.releaseInfo;
              const anno =
                typeof rawAnno === "string" && rawAnno.trim()
                  ? rawAnno.trim().slice(0, 4)
                  : typeof rawAnno === "number" && Number.isFinite(rawAnno)
                    ? String(rawAnno)
                    : null;
              const poster =
                typeof item.poster === "string" && item.poster.trim()
                  ? item.poster.trim()
                  : null;
              return { tmdbId: rawId, titolo, anno, poster };
            })
            .filter((item): item is NonNullable<typeof item> => item !== null);
          return c.json({ results });
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile cercare titoli su YACA.",
          );
        }
      });

      // --- Sorgenti widget OpenUI (ticket 05) ---

      // GET /api/film/scheda?tmdbId=<id>&medium=movie|series&instance=
      api.get("/film/scheda", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const scheda = await detail.getDetailForInstance(
            instanceId,
            c.req.query("tmdbId"),
            c.req.query("medium"),
          );
          return c.json(scheda);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile leggere la scheda del titolo su YACA.",
          );
        }
      });

      // GET /api/film/riga?rowId=<rowId>&instance=&profileId=
      api.get("/film/riga", async (c) => {
        const user = c.get("user");
        const instanceId = requestInstanceId(c, user, "film", resolveInstance);
        try {
          const riga = await detail.getRowWidgetForInstance(
            instanceId,
            c.req.query("rowId"),
            readProfileIdQuery(c),
          );
          return c.json(riga);
        } catch (err) {
          return respondYacaError(
            c,
            err,
            "Impossibile leggere i poster della riga su YACA.",
          );
        }
      });
    },
  });
}

/** Dichiarazione statica usata dal registry generato (`scripts/gen-plugin-registry.ts`). */
export const filmBackendApp: RegisteredBackendApp = createFilmBackendApp();

export {
  DEFAULT_STREMIO_LOGIN_URL,
  DEFAULT_YACA_BASE_URL,
  DEFAULT_YACA_COMPILE_TIMEOUT_MS,
  DEFAULT_YACA_TIMEOUT_MS,
  FILM_MAX_ROWS,
  FILM_PREVIEW_MAX_CARDS,
  FILM_TOKEN_SECRET_KEY,
  YACA_EXPLORE_GROUP_ORDER,
  YACA_PROFILE_EMOJI_MAX,
  YACA_PROFILE_NAME_MAX,
  YacaApiError,
  buildYacaTokenLabel,
  createYacaClient,
  resolveYacaBaseUrl,
  type TokenReadResult,
  type YacaActivateProfileResult,
  type YacaAuthResponse,
  type YacaClient,
  type YacaClientOptions,
  type YacaDeleteProfileResult,
  type YacaErrorKind,
  type YacaExploreEntry,
  type YacaExploreFonte,
  type YacaExploreGroupKey,
  type YacaExploreOrderResult,
  type YacaExploreResult,
  type YacaExploreTipo,
  type YacaExploreToggleResult,
  type YacaHydratedRow,
  type YacaInstallResult,
  type YacaPreviewCard,
  type YacaPreviewDiagnosis,
  type YacaPreviewResult,
  type YacaProfile,
  type YacaProfileMutationResult,
  type YacaProfileTipo,
  type YacaProfilesResult,
  type YacaRowsResult,
  type YacaStateCompileInfo,
  type YacaStateResult,
  type YacaStateRowSummary,
  type YacaVersioni,
} from "./yacaClient";

export {
  DEFAULT_DETAIL_CACHE_TTL_MS,
  buildStremioMetaUrl,
  createFilmDetailService,
  normalizeStremioMeta,
  parseMedium,
  parseTmdbId,
  type FilmDetail,
  type FilmDetailService,
  type FilmDetailServiceOptions,
  type FilmMedium,
  type FilmRowTitle,
  type FilmRowWidget,
  type FilmTrailer,
} from "./detail";
export {
  AGENT_ROW_ID_REGEX,
  FILM_DELETE_PROFILE_ACTION_TYPE,
  FILM_PROPOSAL_ACTION_TYPE,
  FILM_PROPOSAL_MAX_SEEDS,
  FILM_PROPOSAL_TYPES,
  FILM_VOTES_ACTION_TYPE,
  FILM_VOTES_MAX_ITEMS,
  FILM_VOTE_CHOICES,
  PROFILE_DELETE_LOSSES,
  createFilmHitlHandlers,
  filmDeleteProfileDedupeKey,
  filmProposalDedupeKey,
  filmVotesDedupeKey,
  type FilmDeleteProfilePayload,
  type FilmDeleteProfileResult,
  type FilmHitlHandlersOptions,
  type FilmProposalCompileSummary,
  type FilmProposalPayload,
  type FilmProposalResult,
  type FilmProposalSeed,
  type FilmProposalType,
  type FilmVoteChoice,
  type FilmVoteItem,
  type FilmVoteOutcome,
  type FilmVoteOutcomeStatus,
  type FilmVotesPayload,
  type FilmVotesResult,
} from "./hitlHandlers";
export { FILM_TOOL_LABELS, createTools, type FilmToolsDeps } from "./tools";
export { YACA_SYSTEM_PROMPT } from "./prompt";
export default filmBackendApp;
