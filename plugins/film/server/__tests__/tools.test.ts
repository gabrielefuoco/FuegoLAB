import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import Value from "typebox/value";
import * as coreSchema from "@core/db/schema";
import { confirmAction, rejectAction } from "@core/hitl/service";
import {
  ToolPolicyViolationError,
  describeWritableAreas,
  guardWorkspaceWrite,
  resolveAgentToolPolicy,
} from "@core/pi/toolPolicy";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  SecretDecryptionError,
  SecretNotConfiguredError,
  SecretNotSetError,
} from "@core/secrets/errors";
import type { PluginSecretReader } from "@core/secrets/service";
import {
  FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE,
  FILM_DELETE_PROFILE_ACTION_TYPE,
  FILM_PROPOSAL_ACTION_TYPE,
  FILM_TOOL_LABELS,
  FILM_VOTES_ACTION_TYPE,
  PROFILE_DELETE_LOSSES,
  YACA_SYSTEM_PROMPT,
  createFilmBackendApp,
  createTools,
  createYacaClient,
} from "../index";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

interface RecordedCall {
  url: string;
  path: string;
  method: string;
  auth: string | null;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    userId: "user-1",
    instanceId: "inst-film-1",
    chatInstanceId: "inst-film-1",
    authorId: "user-1",
    appId: "film",
    agentId: "yaca",
    chatId: "chat-1",
    turnId: "turn-1",
    emitHitlProposed: () => {},
    ...overrides,
  };
}

function createHarness(options: {
  handler?: (call: RecordedCall) => Response | Promise<Response>;
  getSecret?: PluginSecretReader;
  timeoutMs?: number;
  ctx?: Partial<ToolContext>;
}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      auth: new Headers(init?.headers).get("Authorization"),
      body,
    };
    calls.push(call);
    if (options.handler) return options.handler(call);
    return jsonResponse({});
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: options.timeoutMs ?? 200,
    fetchImpl,
    getSecret: options.getSecret ?? (() => "tok-segreto-lettore"),
  });

  const tools = createTools(makeCtx(options.ctx), {
    yaca,
    compileRetryDelaysMs: [0, 0],
  });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return {
      raw: result,
      text,
      data: JSON.parse(text) as Record<string, unknown>,
    };
  };

  return { tools, byName, calls, run };
}

function assertReadOnlyCalls(calls: RecordedCall[]) {
  for (const call of calls) {
    const parsed = new URL(call.url);
    if (call.method === "GET") {
      expect(
        /^\/api\/(agent\/v1\/(state|seeds|rows|cure|neighbors)|ricerca)$/.test(
          parsed.pathname,
        ),
      ).toBe(true);
    } else if (call.method === "POST") {
      expect(["/api/agent/v1/explain", "/api/configurazione/anteprima"]).toContain(
        parsed.pathname,
      );
    } else {
      throw new Error(`Metodo di scrittura vietato: ${call.method} ${parsed.pathname}`);
    }
  }
}

const READ_TOOLS = [
  "stato",
  "semi",
  "righe",
  "cura",
  "spiega",
  "vicini",
  "cerca",
  "anteprima",
  "dettaglio_titolo",
  "analizza_home",
] as const;

const WRITE_TOOLS = [
  "modifica_cura",
  "scrivi_cura",
  "compila",
  "istantanee",
  "torna_istantanea",
  "segna_gusto",
  "togli_gusto",
  "ignora_seme",
  "togli_ignora_seme",
  "override_medium_seme",
] as const;

const PROFILE_TOOLS = [
  "profili",
  "crea_profilo",
  "rinomina_profilo",
  "cambia_tipo_profilo",
  "attiva_profilo",
  "elimina_profilo",
] as const;

const CATALOG_LIBRARY_TOOLS = [
  "cataloghi",
  "attiva_catalogo",
  "ordina_cataloghi",
  "catalogo_manuale",
  "crea_catalogo_manuale",
  "aggiorna_catalogo_manuale",
  "elimina_catalogo_manuale",
  "libreria",
  "aggiungi_watchlist",
  "togli_watchlist",
  "override_item_libreria",
  "rimuovi_item_libreria",
  "rimuovi_visti",
] as const;

const STREMIO_SUBPROFILE_TOOLS = [
  "profili_stremio",
  "addon_profilo_stremio",
  "collega_profilo_stremio",
  "duplica_profilo",
] as const;

const EXPECTED_TOOLS = [
  ...READ_TOOLS,
  ...WRITE_TOOLS,
  ...PROFILE_TOOLS,
  "proponi_voti",
  "proponi_modifica",
  ...CATALOG_LIBRARY_TOOLS,
  "addon_stremio",
  "aggiorna_yaca",
  "libreria_stremio",
  "correggi_item_stremio",
  "rimuovi_item_stremio",
  "ripara_libreria_stremio",
  "snapshot_libreria_stremio",
  "ripristina_libreria_stremio",
  "gestisci_addon_stremio",
  "snapshot_addon_stremio",
  "ripristina_addon_stremio",
  ...STREMIO_SUBPROFILE_TOOLS,
] as const;

describe("plugin film — registrazione agente e prompt (ticket 03–04, 08, 12–13)", () => {
  test("registra i tool di lettura, scrittura, profili e handler HITL sull'agente yaca", () => {
    const app = createFilmBackendApp({
      getSecret: () => "tok-test",
    });
    const agent = app.agents.yaca;
    expect(agent).toBeDefined();
    expect(agent?.toolbox).toEqual({
      workspace: true,
      sandbox: false,
      skills: "readonly",
    });
    expect(Object.keys(app.hitlHandlers)).toContain(FILM_DELETE_PROFILE_ACTION_TYPE);
    expect(Object.keys(app.hitlHandlers)).toContain(FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE);
    expect(Object.keys(app.hitlHandlers)).toContain(FILM_VOTES_ACTION_TYPE);
    expect(Object.keys(app.hitlHandlers)).toContain(FILM_PROPOSAL_ACTION_TYPE);

    const tools = agent!.createTools(makeCtx());
    expect(tools.map((t) => t.name)).toEqual([...EXPECTED_TOOLS]);
    for (const tool of tools) {
      expect(agent?.toolLabels?.[tool.name]).toBe(FILM_TOOL_LABELS[tool.name]);
      expect(tool.label).toBeTruthy();
      expect(tool.description.length).toBeGreaterThan(20);
    }
  });

  test("prompt nomina tutti i tool, la procedura di cura, i limiti, i segnali, il rollback e la card obbligatoria per elimina_profilo", () => {
    for (const name of EXPECTED_TOOLS) {
      expect(YACA_SYSTEM_PROMPT).toContain(name);
    }
    expect(YACA_SYSTEM_PROMPT).toMatch(/profilo attivo/i);
    expect(YACA_SYSTEM_PROMPT).not.toMatch(/sola lettura/i);
    expect(YACA_SYSTEM_PROMPT).not.toMatch(/non hai tool di scrittura/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/24 righe/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/32 caratteri/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/20 semi/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/60 operazioni/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/loved.*4.*liked.*3.*watched.*2.*library.*1.*negative.*0/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/curiosità/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/richiesta esplicita/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/card.*conferma|conferma.*card/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/cambia_tipo_profilo/);
    expect(YACA_SYSTEM_PROMPT).toMatch(/istantanee.*eliminat/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/fatto di libreria.*non un segnale/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/strato manuale del profilo/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/GET \/api\/profilo\/libreria\/visti/);
    expect(YACA_SYSTEM_PROMPT).toMatch(/conferma:\s*true/);
    expect(YACA_SYSTEM_PROMPT).not.toMatch(/Non hai tool per cataloghi/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/iniziativa spontanea/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/non annunciare come già fatto/i);
  });
});

describe("plugin film — tool di lettura verso YACA (ticket 03)", () => {
  test("stato chiama GET /api/agent/v1/state con Bearer e inoltra profileId opzionale", async () => {
    const statePayload = {
      versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
      profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
      semi: { totale: 10, loved: 2, liked: 3, watched: 4, libreria: 1 },
      righe: [
        { rowId: "r_1", nome: "Sci-fi", ordine: 1, origine: "agente", semi: 2, stato: "accesa" },
      ],
      cura: { versione: 2, operazioni: 1, aggiornataIl: "2026-12-23T10:00:00.000Z" },
      compilata: { il: "2026-12-23T10:05:00.000Z", durataMs: 1200, esito: "ok" },
      segnaliDopo: 1,
    };

    const h = createHarness({ handler: () => jsonResponse(statePayload) });
    const r1 = await h.run("stato");
    expect(r1.data).toMatchObject(statePayload);
    expect(r1.data.documenti).toEqual({
      slug: "generale",
      gusti: { path: "persone/generale/gusti.md", esiste: false },
      scelte: { path: "persone/generale/scelte.md", esiste: false },
    });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/state");
    expect(h.calls[0]?.auth).toBe("Bearer tok-segreto-lettore");

    await h.run("stato", { profileId: "p_ani" });
    expect(h.calls.some((c) => c.path === "/api/agent/v1/state?profileId=p_ani")).toBe(true);
    assertReadOnlyCalls(h.calls);
  });

  test("semi chiama GET /api/agent/v1/seeds e tronca liste lunghe dichiarandolo", async () => {
    const manySeeds = Array.from({ length: 65 }, (_, i) => ({
      tmdbId: 100 + i,
      medium: "movie",
      chiave: `movie:${100 + i}`,
      titolo: `Titolo ${i + 1}`,
      tipo: "loved",
      sorgente: "agent",
      peso: 4,
      at: "2026-12-20T18:00:00.000Z",
    }));

    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          semi: manySeeds,
        }),
    });

    const res = await h.run("semi");
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/seeds");
    expect(res.data.totale).toBe(65);
    expect(res.data.troncato).toBe(true);
    expect((res.data.semi as unknown[]).length).toBe(50);
    // `medium` e `chiave` non vengono più scartati: sono l'identità tipizzata del seme.
    expect((res.data.semi as Array<Record<string, unknown>>)[0]).toMatchObject({
      tmdbId: 100,
      medium: "movie",
      chiave: "movie:100",
    });

    const limited = await h.run("semi", { limit: 3, profileId: "p_1" });
    expect(h.calls[1]?.path).toBe("/api/agent/v1/seeds?profileId=p_1");
    expect(limited.data.troncato).toBe(true);
    expect((limited.data.semi as unknown[]).length).toBe(3);
    assertReadOnlyCalls(h.calls);
  });

  test("righe chiama GET /api/agent/v1/rows e riporta totaleTitoli e troncamento titoli", async () => {
    const titles = Array.from({ length: 22 }, (_, i) => ({
      key: `movie:${i + 1}`,
      tmdbId: i + 1,
      medium: "movie",
      punteggio: 0.5,
      anime: false,
    }));

    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_9" },
          righe: [
            {
              rowId: "r_scifi",
              catalog_id: "yaca_r_scifi_movie",
              nome: "Sci-fi",
              ordine: 1,
              origine: "agente",
              stato: "accesa",
              medium: "movie",
              semi: [603, 27205],
              semiChiavi: ["movie:603", "movie:27205"],
              titoli: titles,
            },
          ],
        }),
    });

    const res = await h.run("righe");
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/rows");
    expect(res.data.totaleRighe).toBe(1);
    expect(res.data.troncato).toBe(false);
    const row = (res.data.righe as Array<Record<string, unknown>>)[0]!;
    expect(row.nome).toBe("Sci-fi");
    expect(row.semiChiavi).toEqual(["movie:603", "movie:27205"]);
    expect(row.totaleTitoli).toBe(22);
    expect(row.titoliTroncati).toBe(true);
    expect((row.titoli as unknown[]).length).toBe(15);

    const summaryOnly = await h.run("righe", { maxTitoliPerRiga: 0 });
    const rowSummary = (summaryOnly.data.righe as Array<Record<string, unknown>>)[0]!;
    expect(rowSummary.totaleTitoli).toBe(22);
    expect(rowSummary.titoliTroncati).toBe(true);
    expect(rowSummary.titoli).toEqual([]);
    assertReadOnlyCalls(h.calls);
  });

  test("cura chiama GET /api/agent/v1/cure e restituisce versione e operazioni", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
          profileId: "p_gen",
          versione: 3,
          aggiornataIl: "2026-12-23T12:00:00.000Z",
          operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Preferiti" }],
        }),
    });

    const res = await h.run("cura", { profileId: "p_gen" });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/cure?profileId=p_gen");
    expect(res.data.versione).toBe(3);
    expect(res.data.totaleOperazioni).toBe(1);
    expect(res.data.troncato).toBe(false);
    expect(res.data.operazioni).toEqual([
      { op: "riga.rinomina", rowId: "r_1", nome: "Preferiti" },
    ]);
    assertReadOnlyCalls(h.calls);
  });

  test("spiega chiama POST /api/agent/v1/explain con rowId o semi e rifiuta assenza di entrambi", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_2" },
          punteggio: 0.042,
          contributi: [
            {
              tmdbId: 603,
              titolo: "Matrix",
              peso: 1,
              attivazione: 0.05,
              contributo: 0.025,
            },
          ],
        }),
    });

    const bad = await h.run("spiega", { tmdbId: 603 });
    expect(bad.data.status).toBe("error");
    expect(bad.data.code).toBe("richiesta_non_valida");
    expect(h.calls).toHaveLength(0);

    const byRow = await h.run("spiega", {
      tmdbId: 603,
      medium: "movie",
      rowId: "r_scifi",
      profileId: "p_gen",
    });
    expect(byRow.data.punteggio).toBe(0.042);
    expect(h.calls[0]?.method).toBe("POST");
    expect(h.calls[0]?.path).toBe("/api/agent/v1/explain");
    expect(h.calls[0]?.body).toEqual({
      candidato: { tmdbId: 603, medium: "movie" },
      rowId: "r_scifi",
      profileId: "p_gen",
    });
    expect(byRow.data.contributi).toEqual([
      { tmdbId: 603, titolo: "Matrix", peso: 1, attivazione: 0.05, contributo: 0.025 },
    ]);

    await h.run("spiega", { tmdbId: 27205, semi: [603, 1399] });
    expect(h.calls[1]?.body).toEqual({
      candidato: { tmdbId: 27205 },
      semi: [603, 1399],
    });
    assertReadOnlyCalls(h.calls);
  });

  test("vicini chiama GET /api/agent/v1/neighbors con tmdbId, k <= 100 e medium opzionale", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1" },
          titoli: [
            { tmdbId: 604, titolo: "Matrix Reloaded", medium: "movie", punteggio: 0.87 },
          ],
        }),
    });

    const res = await h.run("vicini", {
      tmdbId: 603,
      k: 120,
      medium: "movie",
      profileId: "p_1",
    });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe(
      "/api/agent/v1/neighbors?tmdbId=603&k=100&medium=movie&profileId=p_1",
    );
    expect(res.data.totale).toBe(1);
    expect(res.data.troncato).toBe(false);
    expect(res.data.titoli).toEqual([
      { tmdbId: 604, titolo: "Matrix Reloaded", medium: "movie", punteggio: 0.87 },
    ]);
    assertReadOnlyCalls(h.calls);
  });

  test("cerca chiama GET /api/ricerca con tipo, q e limit", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          results: [
            {
              tmdbId: 157336,
              titolo: "Interstellar",
              type: "movie",
              anno: "2014",
              overview: "Descrizione molto lunga che non serve ripetere integralmente...",
            },
          ],
          motivi: ["locale"],
        }),
    });

    const res = await h.run("cerca", { tipo: "titolo", q: "Interstellar", limit: 5 });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/ricerca?tipo=titolo&q=Interstellar&limit=5");
    expect(res.data.totale).toBe(1);
    expect(res.data.troncato).toBe(false);
    expect(res.data.motivi).toEqual(["locale"]);
    expect(res.data.results).toEqual([
      {
        chiave: "movie:157336",
        tmdbId: 157336,
        medium: "movie",
        titolo: "Interstellar",
        anno: "2014",
      },
    ]);
    expect(res.data.tentativi).toBe(1);
    assertReadOnlyCalls(h.calls);
  });

  test("anteprima chiama POST /api/configurazione/anteprima, limita a 20 card e riporta diagnosi/motivi", async () => {
    const cards25 = Array.from({ length: 25 }, (_, i) => ({
      id: `tt${1000 + i}`,
      titolo: `Film ${i + 1}`,
      title: `Film ${i + 1}`,
      anno: "1995",
      year: "1995",
      poster: `https://cdn.example.com/${i + 1}.jpg`,
      voto: 7.5,
      durata: 110,
      badgeIta: true,
      type: "movie",
    }));

    const h = createHarness({
      handler: (call) => {
        const body = call.body as Record<string, unknown>;
        if (body.prompt) {
          return jsonResponse({
            name: "simili interstellar anno 1990-1999 senza horror",
            type: "movie",
            testo: body.prompt,
            intenti: [{ tipo: "simile_a", valori: ["interstellar"] }],
            queries: [{ strategy: "similar", similar_to: 157336 }],
            motivi: ["anno:1990-1999"],
            cards: cards25,
            total: 25,
          });
        }
        return jsonResponse({
          name: "Preset Thriller",
          type: "movie",
          cards: cards25.slice(0, 2),
          diagnosi: { candidati: 25, entrati: 2, tagliati: { horror: 5 } },
          total: 2,
        });
      },
    });

    const missing = await h.run("anteprima", {});
    expect(missing.data.status).toBe("error");
    expect(missing.data.code).toBe("richiesta_non_valida");
    expect(h.calls).toHaveLength(0);

    const byPrompt = await h.run("anteprima", {
      prompt: "simili interstellar anno 1990-1999 senza horror",
      type: "movie",
      profileId: "p_gen",
    });
    expect(h.calls[0]?.method).toBe("POST");
    expect(h.calls[0]?.path).toBe("/api/configurazione/anteprima");
    expect(h.calls[0]?.body).toEqual({
      prompt: "simili interstellar anno 1990-1999 senza horror",
      type: "movie",
      profileId: "p_gen",
    });
    expect(byPrompt.data.troncato).toBe(true);
    expect(byPrompt.data.total).toBe(25);
    expect((byPrompt.data.cards as unknown[]).length).toBe(20);
    expect(byPrompt.data.intenti).toEqual([{ tipo: "simile_a", valori: ["interstellar"] }]);
    expect(byPrompt.data.motivi).toEqual(["anno:1990-1999"]);
    expect((byPrompt.data.cards as Array<Record<string, unknown>>)[0]).toEqual({
      id: "tt1000",
      titolo: "Film 1",
      anno: "1995",
      poster: "https://cdn.example.com/1.jpg",
      type: "movie",
      voto: 7.5,
      durata: 110,
      badgeIta: true,
    });

    const byId = await h.run("anteprima", { id: "yaca_preset_thriller" });
    expect(h.calls[1]?.body).toEqual({ id: "yaca_preset_thriller" });
    expect(byId.data.diagnosi).toEqual({
      candidati: 25,
      entrati: 2,
      tagliati: { horror: 5 },
    });
    assertReadOnlyCalls(h.calls);
  });
});

describe("plugin film — errori YACA leggibili e mai eccezioni (ticket 03)", () => {
  test.each([
    [400, "richiesta_non_valida", "Parametro errato", 400],
    [401, "non_autenticato", "Token revocato", 401],
    [404, "non_trovato", "Profilo inesistente", 404],
    [500, "non_disponibile", "Errore interno", 503],
    [503, "motore_giu", "Motore non raggiungibile", 503],
  ] as const)(
    "HTTP %d torna status=error con codice %s senza lanciare né esporre il token",
    async (httpStatus, code, message, expectedStatus) => {
      const h = createHarness({
        handler: () => jsonResponse({ error: { code, message } }, httpStatus),
      });

      const res = await h.run("stato");
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe(code);
      expect(res.data.httpStatus).toBe(expectedStatus);
      expect(res.data.message).toBe(message);
      expect(res.text).not.toContain("tok-segreto-lettore");
    },
  );

  test("timeout del client torna status=error code=timeout", async () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      timeoutMs: 25,
      getSecret: () => "tok-timeout",
      fetchImpl: ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })) as unknown as typeof fetch,
    });
    const tool = createTools(makeCtx(), { yaca }).find((t) => t.name === "vicini")!;
    const out = await tool.execute("call-t", { tmdbId: 603 }, undefined, undefined, {} as any);
    const data = JSON.parse((out.content[0] as { text: string }).text) as Record<string, unknown>;
    expect(data.status).toBe("error");
    expect(data.code).toBe("timeout");
    expect(data.httpStatus).toBe(503);
  });

  test("segreto mancante, SECRETS_KEY assente, decifratura fallita e instanceId assente", async () => {
    const cases: Array<[PluginSecretReader, string]> = [
      [
        (instanceId, key) => {
          throw new SecretNotSetError(instanceId, key);
        },
        "secret_missing",
      ],
      [
        () => {
          throw new SecretNotConfiguredError();
        },
        "secrets_not_configured",
      ],
      [
        (instanceId, key) => {
          throw new SecretDecryptionError(instanceId, key);
        },
        "secret_decryption_failed",
      ],
    ];

    for (const [getSecret, expectedCode] of cases) {
      const h = createHarness({ getSecret });
      const res = await h.run("righe");
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe(expectedCode);
      expect(h.calls).toHaveLength(0);
    }

    const noInst = createHarness({ ctx: { instanceId: undefined } });
    const res = await noInst.run("stato");
    expect(res.data.status).toBe("error");
    expect(res.data.code).toBe("istanza_mancante");
    expect(noInst.calls).toHaveLength(0);
  });
});

describe("plugin film — tool di scrittura verso YACA (ticket 04)", () => {
  test("schema scrivi_cura accetta tutte e 11 le operazioni e rifiuta campi/op non ammessi", () => {
    const h = createHarness({});
    const tool = h.byName.get("scrivi_cura")!;

    const allEleven = {
      expectedVersion: 2,
      operazioni: [
        { op: "riga.rinomina", rowId: "yaca_scifi_movie", nome: "Fantascienza" },
        { op: "riga.stato", rowId: "yaca_horror_movie", acceso: false },
        { op: "riga.ordina", ids: ["r_natale1", "yaca_scifi_movie"] },
        { op: "riga.aggiungi", rowId: "r_natale1", nome: "Film di Natale", semi: [603, 1399] },
        { op: "riga.togli", rowId: "r_vecchia" },
        { op: "riga.semi", rowId: "r_natale1", aggiungi: [27205], togli: [1399] },
        { op: "riga.semiMotore", rowId: "yaca_scifi_movie", aggiungi: ["movie:27205"], togli: ["tv:1399"] },
        { op: "riga.sposta", seme: 603, da: "r_natale1", a: "yaca_scifi_movie" },
        { op: "riga.unisci", righe: ["yaca_a", "yaca_b"], nome: "Unite" },
        { op: "riga.separa", rowId: "yaca_scifi_movie", nome: "Nuova", semi: [603] },
        { op: "cura.svuota" },
      ],
    };
    expect(Value.Check(tool.parameters, allEleven)).toBe(true);

    // riga.semiMotore rifiuta numeri nudi
    expect(
      Value.Check(tool.parameters, {
        operazioni: [{ op: "riga.semiMotore", rowId: "yaca_scifi_movie", aggiungi: [603] }],
      }),
    ).toBe(false);

    // Operazione sconosciuta
    expect(
      Value.Check(tool.parameters, { operazioni: [{ op: "riga.duplica", rowId: "r_1" }] }),
    ).toBe(false);
    // Campo extra non ammesso
    expect(
      Value.Check(tool.parameters, {
        operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Ok", extra: true }],
      }),
    ).toBe(false);
    // Nome oltre 32 caratteri
    expect(
      Value.Check(tool.parameters, {
        operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "a".repeat(33) }],
      }),
    ).toBe(false);
    // Oltre 20 semi per riga
    expect(
      Value.Check(tool.parameters, {
        operazioni: [
          {
            op: "riga.aggiungi",
            nome: "Troppi semi",
            semi: Array.from({ length: 21 }, (_, i) => i + 1),
          },
        ],
      }),
    ).toBe(false);
    // 31 operazioni ammesse nel contratto v4 (limite 60)
    expect(
      Value.Check(tool.parameters, {
        operazioni: Array.from({ length: 31 }, (_, i) => ({
          op: "riga.togli",
          rowId: `r_${i}`,
        })),
      }),
    ).toBe(true);
    // Oltre 60 operazioni
    expect(
      Value.Check(tool.parameters, {
        operazioni: Array.from({ length: 61 }, (_, i) => ({
          op: "riga.togli",
          rowId: `r_${i}`,
        })),
      }),
    ).toBe(false);
  });

  test("scrivi_cura esegue PUT /cure poi POST /compile automatico e riporta entrambi", async () => {
    const titles20 = Array.from({ length: 20 }, (_, i) => ({
      key: `movie:${i + 1}`,
      tmdbId: i + 1,
      medium: "movie",
      punteggio: 0.4,
      anime: false,
    }));

    const h = createHarness({
      handler: (call) => {
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_old" },
            profileId: "p_gen",
            versione: 4,
            aggiornataIl: "2026-12-23T20:00:00.000Z",
            operazioni: [
              { op: "riga.aggiungi", rowId: "r_natale", nome: "Film di Natale", semi: [603] },
            ],
          });
        }
        if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_new" },
            id: "ist_new",
            creataIl: "2026-12-23T20:00:02.000Z",
            durataMs: 1850,
            righe: [
              {
                rowId: "r_natale",
                catalog_id: "yaca_r_natale_movie",
                nome: "Film di Natale",
                ordine: 1,
                origine: "agente",
                stato: "accesa",
                medium: "movie",
                semi: [603],
                titoli: titles20,
              },
            ],
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const ops = [{ op: "riga.aggiungi", nome: "Film di Natale", semi: [603] }];
    const res = await h.run("scrivi_cura", {
      operazioni: ops,
      expectedVersion: 3,
      profileId: "p_gen",
      completo: true,
    });

    expect(h.calls).toHaveLength(2);
    expect(h.calls[0]).toMatchObject({
      method: "PUT",
      path: "/api/agent/v1/cure",
      auth: "Bearer tok-segreto-lettore",
      body: { operazioni: ops, expectedVersion: 3, profileId: "p_gen" },
    });
    expect(h.calls[1]).toMatchObject({
      method: "POST",
      path: "/api/agent/v1/compile",
      auth: "Bearer tok-segreto-lettore",
      body: { profileId: "p_gen" },
    });

    expect(res.data.status).toBe("ok");
    expect(res.data.versioni).toEqual({ artefatto: "a1", ricetta: "r1", istantanea: "ist_new" });
    expect((res.data.cura as Record<string, unknown>).versione).toBe(4);
    const comp = res.data.compilazione as Record<string, unknown>;
    expect(comp.esito).toBe("ok");
    expect(comp.id).toBe("ist_new");
    expect(comp.durataMs).toBe(1850);
    expect(comp.totaleRighe).toBe(1);
    const row = (comp.righe as Array<Record<string, unknown>>)[0]!;
    expect(row.nome).toBe("Film di Natale");
    expect(row.totaleTitoli).toBe(20);
    expect(row.titoliTroncati).toBe(true);
    expect((row.titoli as unknown[]).length).toBe(15);
  });

  test.each([
    [409, "compilazione_in_corso", "Compilazione già in corso", 409],
    [503, "motore_giu", "Motore Python irraggiungibile", 503],
  ] as const)(
    "scrivi_cura con PUT OK e compile %d (%s) riporta risultato parziale dichiarato",
    async (httpStatus, code, message, expectedStatus) => {
      const h = createHarness({
        handler: (call) => {
          if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
            return jsonResponse({
              righe: [{ rowId: "r_1", nome: "Vecchio", ordine: 1 }],
            });
          }
          if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
            return jsonResponse({
              versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_prev" },
              profileId: "p_gen",
              versione: 5,
              aggiornataIl: "2026-12-23T20:10:00.000Z",
              operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Nuovo nome" }],
            });
          }
          if (call.method === "POST" && call.path === "/api/agent/v1/compile") {
            return jsonResponse({ error: { code, message } }, httpStatus);
          }
          return jsonResponse({}, 404);
        },
      });

      const res = await h.run("scrivi_cura", {
        operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Nuovo nome" }],
      });

      const expectedCompileCalls = code === "compilazione_in_corso" ? 3 : 1;
      expect(h.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
      expect(h.calls.filter((c) => c.path === "/api/agent/v1/compile")).toHaveLength(
        expectedCompileCalls,
      );
      expect(res.data.status).toBe("partial");
      expect(String(res.data.message)).toMatch(/cura salvata, compilazione fallita.*home precedente resta/i);
      expect((res.data.cura as Record<string, unknown>).versione).toBe(5);
      expect(res.data.compilazione).toMatchObject({
        esito: "errore",
        status: "error",
        code,
        httpStatus: expectedStatus,
        message,
      });
      expect(res.text).not.toContain("tok-segreto-lettore");
    },
  );

  test.each([
    [400, "richiesta_non_valida", "Il campo nome supera 32 caratteri."],
    [409, "conflitto_versione", "La cura è stata aggiornata da un'altra sessione."],
  ] as const)(
    "scrivi_cura con PUT %d (%s) NON chiama POST /compile",
    async (httpStatus, code, message) => {
      const h = createHarness({
        handler: (call) => {
          if (call.method === "GET" && call.path === "/api/agent/v1/rows") {
            return jsonResponse({ righe: [{ rowId: "r_1", nome: "Vecchio", ordine: 1 }] });
          }
          return jsonResponse({ error: { code, message } }, httpStatus);
        },
      });

      const res = await h.run("scrivi_cura", {
        operazioni: [{ op: "riga.rinomina", rowId: "r_1", nome: "Test" }],
        expectedVersion: 1,
      });

      expect(h.calls.filter((c) => c.method === "PUT")).toHaveLength(1);
      expect(h.calls.some((c) => c.path === "/api/agent/v1/compile")).toBe(false);
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe(code);
      expect(res.data.httpStatus).toBe(httpStatus);
      expect(res.data.message).toBe(message);
      if (code === "conflitto_versione") {
        expect(String(res.data.hint)).toMatch(/cura/i);
      }
    },
  );

  test("compila chiama POST /api/agent/v1/compile senza toccare la cura", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a2", ricetta: "r2", istantanea: "ist_10" },
          id: "ist_10",
          creataIl: "2026-12-23T21:00:00.000Z",
          durataMs: 2400,
          righe: [
            {
              rowId: "r_1",
              catalog_id: "yaca_r_1_movie",
              nome: "Noir",
              ordine: 1,
              origine: "agente",
              stato: "accesa",
              medium: "movie",
              semi: [278],
              titoli: [{ key: "movie:807", tmdbId: 807, medium: "movie", punteggio: 0.9, anime: false }],
            },
          ],
        }),
    });

    const res = await h.run("compila");
    const compileCalls = h.calls.filter((c) => c.path === "/api/agent/v1/compile");
    expect(compileCalls[0]).toMatchObject({
      method: "POST",
      path: "/api/agent/v1/compile",
      auth: "Bearer tok-segreto-lettore",
      body: undefined,
    });
    expect(res.data.istantaneaId).toBe("ist_10");
    expect(res.data.durataMs).toBe(2400);
    expect(res.data.totaleRighe).toBe(1);

    await h.run("compila", { profileId: "p_ani" });
    const compileCallsAfter = h.calls.filter((c) => c.path === "/api/agent/v1/compile");
    expect(compileCallsAfter[1]?.body).toEqual({ profileId: "p_ani" });
  });

  test("istantanee chiama GET /api/agent/v1/istantanee e preserva sommario e flag viva", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a2", ricetta: "r2", istantanea: "ist_10" },
          profileId: "p_gen",
          istantanee: [
            {
              id: "ist_10",
              creataIl: "2026-12-23T21:00:00.000Z",
              durataMs: 2400,
              esito: "ok",
              viva: true,
              righe: [{ rowId: "r_1", nome: "Noir", ordine: 1, origine: "agente", stato: "accesa", medium: "movie", semi: 1, titoli: 40 }],
            },
            {
              id: "ist_9",
              creataIl: "2026-12-23T19:00:00.000Z",
              durataMs: 120,
              esito: "errore",
              viva: false,
              errore: { code: "motore_giu", message: "Motore giù" },
              righe: [],
            },
          ],
        }),
    });

    const res = await h.run("istantanee", { profileId: "p_gen" });
    expect(h.calls[0]).toMatchObject({
      method: "GET",
      path: "/api/agent/v1/istantanee?profileId=p_gen",
      auth: "Bearer tok-segreto-lettore",
    });
    expect(res.data.totale).toBe(2);
    expect(res.data.troncato).toBe(false);
    expect((res.data.istantanee as Array<Record<string, unknown>>)[0]?.viva).toBe(true);
    expect((res.data.istantanee as Array<Record<string, unknown>>)[1]?.esito).toBe("errore");
  });

  test("torna_istantanea chiama POST /api/agent/v1/istantanee/:id/attiva e rifiuta id vuoto", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_old/1" },
          id: "ist_old/1",
          creataIl: "2026-12-23T12:00:00.000Z",
          durataMs: 1900,
          righe: [],
        }),
    });

    const bad = await h.run("torna_istantanea", { id: "   " });
    expect(bad.data.status).toBe("error");
    expect(bad.data.code).toBe("richiesta_non_valida");
    expect(h.calls).toHaveLength(0);

    const res = await h.run("torna_istantanea", { id: "ist_old/1", profileId: "p_gen" });
    expect(h.calls[0]).toMatchObject({
      method: "POST",
      path: "/api/agent/v1/istantanee/ist_old%2F1/attiva",
      auth: "Bearer tok-segreto-lettore",
      body: { profileId: "p_gen" },
    });
    expect(res.data.istantaneaId).toBe("ist_old/1");
    expect(res.data.totaleRighe).toBe(0);
  });

  test("segna_gusto e togli_gusto chiamano POST e DELETE /api/agent/v1/signals e vietano library", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "POST") {
          return jsonResponse({
            profileId: "p_gen",
            tmdbId: 603,
            tipo: "loved",
            source: "agent",
            at: "2026-12-20T18:30:00.000Z",
          });
        }
        return jsonResponse({
          profileId: "p_gen",
          tmdbId: 603,
          tipo: "loved",
          rimosso: true,
        });
      },
    });

    const addTool = h.byName.get("segna_gusto")!;
    expect(Value.Check(addTool.parameters, { tmdbId: 603, tipo: "library" })).toBe(false);

    const added = await h.run("segna_gusto", {
      tmdbId: 603,
      tipo: "loved",
      medium: "movie",
      at: "2026-12-20T18:30:00.000Z",
      profileId: "p_gen",
    });
    const writeCalls = h.calls.filter((c) => c.path.startsWith("/api/agent/v1/signals"));
    expect(writeCalls[0]).toMatchObject({
      method: "POST",
      path: "/api/agent/v1/signals",
      auth: "Bearer tok-segreto-lettore",
      body: {
        tmdbId: "movie:603",
        tipo: "loved",
        at: "2026-12-20T18:30:00.000Z",
        profileId: "p_gen",
      },
    });
    expect(added.data.source).toBe("agent");

    const removed = await h.run("togli_gusto", {
      tmdbId: 603,
      tipo: "loved",
      medium: "movie",
      profileId: "p_gen",
    });
    const deleteCalls = h.calls.filter((c) => c.method === "DELETE");
    expect(deleteCalls[0]).toMatchObject({
      method: "DELETE",
      path: "/api/agent/v1/signals?tmdbId=movie%3A603&tipo=loved&profileId=p_gen",
      auth: "Bearer tok-segreto-lettore",
    });
    expect(removed.data.rimosso).toBe(true);
  });

  /**
   * Regressione del collaudo utente film-v2: senza `at` YACA salva il segnale dell'agente
   * con data nulla, `GET /state` tiene `segnaliDopo` a 0 e la routine notturna non
   * ricompila la home. Il tool data il fatto «adesso» quando l'utente non ha detto quando.
   */
  /**
   * Contratto medium-esplicito di YACA: `tmdbId` può essere la chiave tipizzata (`tv:1420`)
   * oppure il campo `medium` esplicito. Il plugin manda sempre la chiave quando il medium
   * è noto (dal chiamante o dalla verifica di unicità), così YACA registra il titolo giusto.
   */
  test("segna_gusto e togli_gusto mandano a YACA la chiave tipizzata o il medium, senza indovinare", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "POST" && call.path === "/api/agent/v1/signals") {
          const body = call.body as { tmdbId: number | string };
          return jsonResponse({
            profileId: "p_gen",
            tmdbId: body.tmdbId,
            tipo: "loved",
            source: "agent",
            at: "2026-12-20T18:30:00.000Z",
          });
        }
        if (call.method === "DELETE") {
          return jsonResponse({ profileId: "p_gen", tmdbId: "tv:1420", tipo: "loved", rimosso: true });
        }
        if (call.path === "/api/profilo") {
          return jsonResponse({ userId: "u1", configVersion: "v1", hostUrl: "https://yaca.test" });
        }
        // 603 esiste solo come film: la verifica di unicità risolve `movie`.
        if (call.path.includes("/meta/movie/tmdb:movie:603.json")) {
          return jsonResponse({ meta: { name: "Matrix", releaseInfo: "1999" } });
        }
        return jsonResponse({}, 404);
      },
    });

    // 1) Chiave tipizzata: nessuna verifica sulle schede, si manda la chiave tal quale.
    const byKey = await h.run("segna_gusto", {
      tmdbId: "tv:1420",
      tipo: "loved",
      at: "2026-12-20T18:30:00.000Z",
    });
    expect(byKey.data.source).toBe("agent");
    const firstPost = h.calls.find(
      (c) => c.method === "POST" && c.path === "/api/agent/v1/signals",
    );
    expect(firstPost?.body).toMatchObject({ tmdbId: "tv:1420", tipo: "loved" });
    expect(h.calls.some((c) => c.path.includes("/meta/"))).toBe(false);

    // 2) Medium esplicito: diventa la chiave tipizzata nel corpo verso YACA.
    await h.run("segna_gusto", { tmdbId: 1420, tipo: "liked", medium: "series" });
    const secondPost = h.calls.filter(
      (c) => c.method === "POST" && c.path === "/api/agent/v1/signals",
    )[1];
    expect(secondPost?.body).toMatchObject({ tmdbId: "tv:1420", tipo: "liked" });

    // 3) Chiave e medium in disaccordo: rifiuto locale, nessuna chiamata di scrittura.
    const before = h.calls.filter((c) => c.method === "POST").length;
    const conflict = await h.run("segna_gusto", {
      tmdbId: "tv:1420",
      tipo: "loved",
      medium: "movie",
    });
    expect(conflict.data.status).toBe("error");
    expect(conflict.data.code).toBe("richiesta_non_valida");
    expect(String(conflict.data.message)).toMatch(/non concorda/i);
    expect(h.calls.filter((c) => c.method === "POST")).toHaveLength(before);

    // 4) tmdbId nudo con un solo medium nell'indice: la verifica lo risolve e si manda la chiave.
    await h.run("segna_gusto", { tmdbId: 603, tipo: "watched" });
    const thirdPost = h.calls.filter(
      (c) => c.method === "POST" && c.path === "/api/agent/v1/signals",
    )[2];
    expect(thirdPost?.body).toMatchObject({ tmdbId: "movie:603", tipo: "watched" });

    // 5) togli_gusto con la chiave tipizzata: la DELETE porta la chiave, non il numero nudo.
    await h.run("togli_gusto", { tmdbId: "tv:1420", tipo: "loved", profileId: "p_gen" });
    const del = h.calls.find((c) => c.method === "DELETE");
    expect(del?.path).toBe("/api/agent/v1/signals?tmdbId=tv%3A1420&tipo=loved&profileId=p_gen");
  });

  test("segna_gusto senza `at` data il segnale adesso (così YACA lo conta in segnaliDopo)", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          profileId: "p_gen",
          tmdbId: 603,
          tipo: "watched",
          source: "agent",
          at: new Date().toISOString(),
        }),
    });

    const before = Date.now();
    const res = await h.run("segna_gusto", {
      tmdbId: 603,
      tipo: "watched",
      medium: "movie",
    });
    const after = Date.now();
    expect(res.data.source).toBe("agent");

    const writeCall = h.calls.find(
      (c) => c.method === "POST" && c.path === "/api/agent/v1/signals",
    );
    const at = (writeCall?.body as { at?: unknown })?.at;
    expect(typeof at).toBe("string");
    const stamp = Date.parse(String(at));
    expect(Number.isFinite(stamp)).toBe(true);
    expect(stamp).toBeGreaterThanOrEqual(before - 1000);
    expect(stamp).toBeLessThanOrEqual(after + 1000);
  });

  test("errori 401/404/409/503, timeout e segreto mancante sui tool di scrittura sono sempre leggibili", async () => {
    for (const [httpStatus, code, message, expectedStatus] of [
      [401, "non_autenticato", "Token scaduto", 401],
      [404, "non_trovato", "Istantanea inesistente", 404],
      [409, "compilazione_in_corso", "Lock attivo", 409],
      [503, "motore_giu", "Motore offline", 503],
    ] as const) {
      const h = createHarness({
        handler: () => jsonResponse({ error: { code, message } }, httpStatus),
      });
      const res = await h.run("compila");
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe(code);
      expect(res.data.httpStatus).toBe(expectedStatus);
      expect(res.data.message).toBe(message);
      expect(res.text).not.toContain("tok-segreto-lettore");
    }

    const yacaTimeout = createYacaClient({
      baseUrl: "https://yaca.test",
      timeoutMs: 25,
      getSecret: () => "tok-timeout-write",
      fetchImpl: ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });
        })) as unknown as typeof fetch,
    });
    const compileTool = createTools(makeCtx(), { yaca: yacaTimeout }).find(
      (t) => t.name === "compila",
    )!;
    const timeoutOut = await compileTool.execute("call-t", {}, undefined, undefined, {} as any);
    const timeoutData = JSON.parse(
      (timeoutOut.content[0] as { text: string }).text,
    ) as Record<string, unknown>;
    expect(timeoutData.status).toBe("error");
    expect(timeoutData.code).toBe("timeout");
    expect(timeoutData.httpStatus).toBe(503);

    const hNoSecret = createHarness({
      getSecret: (instanceId, key) => {
        throw new SecretNotSetError(instanceId, key);
      },
    });
    const noSecretRes = await hNoSecret.run("segna_gusto", { tmdbId: 603, tipo: "liked" });
    expect(noSecretRes.data.status).toBe("error");
    expect(noSecretRes.data.code).toBe("secret_missing");
    expect(hNoSecret.calls).toHaveLength(0);
  });
});

function createHitlDb() {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const db = drizzle(sqlite, { schema: coreSchema });
  migrate(db, { migrationsFolder: CORE_MIGRATIONS_DIR });

  const now = new Date();
  db.insert(coreSchema.user)
    .values({
      id: "user-1",
      name: "Utente",
      email: "user-1@example.com",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(coreSchema.instances)
    .values({
      id: "inst-film-1",
      appId: "film",
      name: "Cinema",
      createdAt: now,
    })
    .run();
  db.insert(coreSchema.instanceMembers)
    .values({
      instanceId: "inst-film-1",
      userId: "user-1",
      role: "owner",
    })
    .run();
  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-1",
      userId: "user-1",
      appId: "film",
      agentId: "yaca",
      instanceId: "inst-film-1",
      title: "Profili",
      piSessionPath: "/tmp/chat-1.jsonl",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return { db, sqlite };
}

describe("plugin film — tool profili-persona e HITL (ticket 12)", () => {
  test("profili, crea_profilo (con tipo opzionale), rinomina_profilo e attiva_profilo sono diretti", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/profilo/profili") {
          return jsonResponse({
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              { id: "p_ani", nome: "Anime", tipo: "anime", attivo: false },
            ],
            attivo: "p_gen",
          });
        }
        if (call.method === "POST" && call.path === "/api/profilo/profili") {
          const reqBody = (call.body ?? {}) as Record<string, unknown>;
          return jsonResponse({
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              { id: "p_ani", nome: "Anime", tipo: "anime", attivo: false },
              {
                id: "p_new",
                nome: reqBody.nome,
                emoji: reqBody.emoji,
                tipo: reqBody.tipo ?? "generale",
                attivo: false,
              },
            ],
            attivo: "p_gen",
            profilo: {
              id: "p_new",
              nome: reqBody.nome,
              emoji: reqBody.emoji,
              tipo: reqBody.tipo ?? "generale",
            },
            configVersion: "v2",
            manifestChanged: true,
          });
        }
        if (call.method === "PATCH" && call.path === "/api/profilo/profili/p_new") {
          return jsonResponse({
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              { id: "p_ani", nome: "Anime", tipo: "anime", attivo: false },
              { id: "p_new", nome: "Weekend", emoji: "🍿", tipo: "generale", attivo: false },
            ],
            attivo: "p_gen",
            profilo: { id: "p_new", nome: "Weekend", emoji: "🍿", tipo: "generale" },
            configVersion: "v3",
            manifestChanged: false,
          });
        }
        if (call.method === "POST" && call.path === "/api/profilo/profili/p_new/attiva") {
          return jsonResponse({
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: false },
              { id: "p_ani", nome: "Anime", tipo: "anime", attivo: false },
              { id: "p_new", nome: "Weekend", emoji: "🍿", tipo: "generale", attivo: true },
            ],
            attivo: "p_new",
            configVersion: "v4",
            manifestChanged: true,
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const listRes = await h.run("profili");
    expect(listRes.data.activeProfileId).toBe("p_gen");
    expect(listRes.data.profiles).toHaveLength(2);

    const createRes = await h.run("crea_profilo", { nome: "Coppia", emoji: "🍿" });
    expect(createRes.data.status).toBe("ok");
    expect(createRes.data.nota).toMatch(/senza istantanea/i);

    const createTypedRes = await h.run("crea_profilo", {
      nome: "Piccoli",
      tipo: "bambini",
    });
    expect(createTypedRes.data.status).toBe("ok");
    expect((createTypedRes.data.profilo as { tipo: string }).tipo).toBe("bambini");

    const invalidTypeRes = await h.run("crea_profilo", {
      nome: "Errato",
      tipo: "horror",
    });
    expect(invalidTypeRes.data.status).toBe("error");
    expect(invalidTypeRes.data.code).toBe("richiesta_non_valida");
    expect(String(invalidTypeRes.data.message)).toMatch(/non valido/i);

    const renameRes = await h.run("rinomina_profilo", {
      profileId: "p_new",
      nome: "Weekend",
    });
    expect(renameRes.data.status).toBe("ok");
    expect((renameRes.data.profilo as { name: string }).name).toBe("Weekend");

    const activateRes = await h.run("attiva_profilo", { profileId: "p_new" });
    expect(activateRes.data.status).toBe("ok");
    expect(activateRes.data.activeProfileId).toBe("p_new");

    expect(
      h.calls.map((c) => ({ method: c.method, path: c.path, body: c.body })),
    ).toEqual([
      { method: "GET", path: "/api/profilo/profili", body: undefined },
      { method: "POST", path: "/api/profilo/profili", body: { nome: "Coppia", emoji: "🍿" } },
      { method: "POST", path: "/api/profilo/profili", body: { nome: "Piccoli", tipo: "bambini" } },
      { method: "PATCH", path: "/api/profilo/profili/p_new", body: { nome: "Weekend" } },
      { method: "POST", path: "/api/profilo/profili/p_new/attiva", body: undefined },
    ]);
  });

  test("cambia_tipo_profilo propone card confirm, rifiuta errori, applica PATCH alla conferma e niente all'annulla", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const calls: RecordedCall[] = [];
      let patchError: { status: number; code: string; message: string } | null = null;
      const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const parsed = new URL(url);
        const call: RecordedCall = {
          url,
          path: `${parsed.pathname}${parsed.search}`,
          method: init?.method ?? "GET",
          auth: new Headers(init?.headers).get("Authorization"),
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        };
        calls.push(call);
        if (call.method === "GET" && call.path === "/api/profilo/profili") {
          return jsonResponse({
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              { id: "p_ani", nome: "Anime", tipo: "anime", emoji: "🍥", attivo: false },
            ],
            attivo: "p_gen",
          });
        }
        if (call.method === "PATCH" && call.path === "/api/profilo/profili/p_ani") {
          if (patchError) {
            return jsonResponse(
              { error: { code: patchError.code, message: patchError.message } },
              patchError.status,
            );
          }
          return jsonResponse({
            profilo: { id: "p_ani", nome: "Anime", emoji: "🍥", tipo: "bambini" },
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              { id: "p_ani", nome: "Anime", emoji: "🍥", tipo: "bambini", attivo: false },
            ],
            attivo: "p_gen",
            configVersion: "v9",
            manifestChanged: true,
          });
        }
        return jsonResponse({}, 404);
      }) as unknown as typeof fetch;

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-tipo",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-tipo",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });
      const getApp = (id: string) => (id === "film" ? app : undefined);
      const emitted: Array<{ id: string; actionType: string; payload: unknown }> = [];
      const makeTool = (turnId: string) =>
        createTools(
          makeCtx({
            turnId,
            emitHitlProposed: (action) =>
              emitted.push({
                id: action.id,
                actionType: action.actionType,
                payload: action.payload,
              }),
          }),
          { yaca, database: db },
        ).find((t) => t.name === "cambia_tipo_profilo")!;

      const parse = (res: { content: Array<{ type: string; text?: string }> }) =>
        JSON.parse((res.content[0] as { text: string }).text) as Record<string, unknown>;

      // Errori senza aprire card: tipo non valido, profilo inesistente, stesso tipo
      const badType = parse(
        await makeTool("t1").execute("c1", { profileId: "p_ani", tipo: "sci-fi" } as any, undefined, undefined, {} as any),
      );
      expect(badType.status).toBe("error");
      expect(badType.code).toBe("richiesta_non_valida");

      const missing = parse(
        await makeTool("t1").execute("c2", { profileId: "p_ghost", tipo: "bambini" }, undefined, undefined, {} as any),
      );
      expect(missing.status).toBe("error");
      expect(missing.code).toBe("non_trovato");

      const unchanged = parse(
        await makeTool("t1").execute("c3", { profileId: "p_ani", tipo: "anime" }, undefined, undefined, {} as any),
      );
      expect(unchanged.status).toBe("ok");
      expect(unchanged.changed).toBe(false);
      expect(emitted).toHaveLength(0);

      // Proposta valida: nessuna PATCH prima della conferma
      const proposed = parse(
        await makeTool("t1").execute("c4", { profileId: "p_ani", tipo: "bambini" }, undefined, undefined, {} as any),
      );
      expect(proposed.status).toBe("pending_user_confirmation");
      expect(String(proposed.summary)).toMatch(/istantanee.*eliminat/i);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]!.actionType).toBe(FILM_CHANGE_PROFILE_TYPE_ACTION_TYPE);
      expect(calls.some((c) => c.method === "PATCH")).toBe(false);

      // Annulla: zero PATCH
      const rejected = await rejectAction(
        { userId: "user-1", actionId: emitted[0]!.id },
        { database: db, getApp },
      );
      expect(rejected.status).toBe("rejected");
      expect(calls.some((c) => c.method === "PATCH")).toBe(false);

      // Nuovo turno: errore 400 leggibile da YACA (es. ultimo profilo / richiesta non valida)
      await makeTool("t2").execute("c5", { profileId: "p_ani", tipo: "bambini" }, undefined, undefined, {} as any);
      patchError = {
        status: 400,
        code: "richiesta_non_valida",
        message: "Impossibile cambiare tipo dell'ultimo profilo.",
      };
      await expect(
        confirmAction(
          { userId: "user-1", actionId: emitted[1]!.id, editedPayload: emitted[1]!.payload },
          { database: db, getApp },
        ),
      ).rejects.toThrow(/ultimo profilo/i);

      // Conferma riuscita -> PATCH { tipo: "bambini" }
      patchError = null;
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: emitted[1]!.id,
          editedPayload: emitted[1]!.payload,
          requestId: "req-tipo-ok",
        },
        { database: db, getApp },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        profileId: "p_ani",
        tipoPrecedente: "anime",
        tipo: "bambini",
        configVersion: "v9",
        manifestChanged: true,
      });
      const lastPatch = calls.filter((c) => c.method === "PATCH").pop();
      expect(lastPatch?.path).toBe("/api/profilo/profili/p_ani");
      expect(lastPatch?.body).toEqual({ tipo: "bambini" });
    } finally {
      sqlite.close();
    }
  });

  test("elimina_profilo propone la card HITL, NON chiama DELETE e conferma/rifiuto passano dall'handler", async () => {
    const { db, sqlite } = createHitlDb();
    try {
      const calls: RecordedCall[] = [];
      let deleteError: { status: number; code: string; message: string } | null = null;
      const emitted: Array<{ id: string; actionType: string; payload: unknown }> = [];

      const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const parsed = new URL(url);
        calls.push({
          url,
          path: parsed.pathname,
          method: init?.method ?? "GET",
          auth: new Headers(init?.headers).get("Authorization"),
          body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        });

        if (init?.method === "GET" && parsed.pathname === "/api/profilo/profili") {
          return jsonResponse({
            profili: [
              { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              { id: "p_ani", nome: "Anime", emoji: "🎌", tipo: "anime", attivo: false },
            ],
            attivo: "p_gen",
          });
        }
        if (init?.method === "DELETE" && parsed.pathname === "/api/profilo/profili/p_ani") {
          if (deleteError) {
            return jsonResponse(
              { error: { code: deleteError.code, message: deleteError.message } },
              deleteError.status,
            );
          }
          return jsonResponse({
            profili: [{ id: "p_gen", nome: "Generale", tipo: "generale", attivo: true }],
            attivo: "p_gen",
            profiloEliminato: "p_ani",
            configVersion: "v5",
            manifestChanged: true,
          });
        }
        return jsonResponse({}, 404);
      }) as unknown as typeof fetch;

      const yaca = createYacaClient({
        baseUrl: "https://yaca.test",
        fetchImpl,
        getSecret: () => "tok-hitl-12",
      });
      const app = createFilmBackendApp({
        db,
        getSecret: () => "tok-hitl-12",
        yaca: { baseUrl: "https://yaca.test", fetchImpl },
      });

      const tools = createTools(
        makeCtx({
          emitHitlProposed: (action) => {
            emitted.push({
              id: action.id,
              actionType: action.actionType,
              payload: action.payload,
            });
          },
        }),
        { yaca, database: db },
      );
      const deleteTool = tools.find((t) => t.name === "elimina_profilo")!;

      const proposed = await deleteTool.execute(
        "call-del-1",
        { profileId: "p_ani" },
        undefined,
        undefined,
        {} as any,
      );
      const proposedData = JSON.parse(
        (proposed.content[0] as { text: string }).text,
      ) as Record<string, unknown>;

      expect(proposedData.status).toBe("pending_user_confirmation");
      expect(proposedData.deduplicated).toBe(false);
      expect(proposedData.losses).toEqual([...PROFILE_DELETE_LOSSES]);
      expect(emitted).toHaveLength(1);
      expect(emitted[0]?.actionType).toBe(FILM_DELETE_PROFILE_ACTION_TYPE);
      expect(calls.some((c) => c.method === "DELETE")).toBe(false);

      // Deduplica: seconda chiamata nello stesso turno non crea una seconda card.
      const deduped = await deleteTool.execute(
        "call-del-2",
        { profileId: "p_ani" },
        undefined,
        undefined,
        {} as any,
      );
      const dedupedData = JSON.parse(
        (deduped.content[0] as { text: string }).text,
      ) as Record<string, unknown>;
      expect(dedupedData.deduplicated).toBe(true);
      expect(emitted).toHaveLength(1);

      // Rifiuto: nessun DELETE verso YACA.
      const rejected = await rejectAction(
        { userId: "user-1", actionId: String(proposedData.createdActionId) },
        { database: db, getApp: () => app },
      );
      expect(rejected.status).toBe("rejected");
      expect(calls.some((c) => c.method === "DELETE")).toBe(false);

      // Nuova proposta nel turno 2 → errore ultimo profilo lasciato pending e leggibile.
      const toolsTurn2 = createTools(
        makeCtx({ turnId: "turn-2" }),
        { yaca, database: db },
      );
      const deleteTool2 = toolsTurn2.find((t) => t.name === "elimina_profilo")!;
      const prop2 = JSON.parse(
        (
          (
            await deleteTool2.execute(
              "call-del-3",
              { profileId: "p_ani" },
              undefined,
              undefined,
              {} as any,
            )
          ).content[0] as { text: string }
        ).text,
      ) as Record<string, unknown>;

      const prop2Payload = {
        profileId: "p_ani",
        name: "Anime",
        tipo: "anime" as const,
        emoji: "🎌",
        attivo: false,
        losses: [...PROFILE_DELETE_LOSSES],
      };

      deleteError = {
        status: 400,
        code: "richiesta_non_valida",
        message: "L'ultimo profilo dell'account non si elimina: l'account resterebbe senza profilo.",
      };
      await expect(
        confirmAction(
          {
            userId: "user-1",
            actionId: String(prop2.createdActionId),
            editedPayload: prop2Payload,
          },
          { database: db, getApp: () => app },
        ),
      ).rejects.toThrow(/ultimo profilo/i);

      // Quando YACA accetta: chiama DELETE con l'id giusto e salva la ricevuta.
      deleteError = null;
      const confirmed = await confirmAction(
        {
          userId: "user-1",
          actionId: String(prop2.createdActionId),
          editedPayload: prop2Payload,
        },
        { database: db, getApp: () => app },
      );
      expect(confirmed.status).toBe("confirmed");
      expect(confirmed.result).toMatchObject({
        deletedProfileId: "p_ani",
        name: "Anime",
        activeProfileId: "p_gen",
        remainingProfiles: 1,
      });
      const deleteCalls = calls.filter((c) => c.method === "DELETE");
      expect(deleteCalls).toHaveLength(2);
      expect(deleteCalls[0]?.path).toBe("/api/profilo/profili/p_ani");
    } finally {
      sqlite.close();
    }
  });

  test("elimina_profilo rifiuta l'ultimo profilo rimasto senza aprire card HITL", async () => {
    const emitted: unknown[] = [];
    const h = createHarness({
      ctx: { emitHitlProposed: (action) => emitted.push(action) },
      handler: () =>
        jsonResponse({
          profili: [{ id: "p_gen", nome: "Generale", tipo: "generale", attivo: true }],
          attivo: "p_gen",
        }),
    });

    const res = await h.run("elimina_profilo", { profileId: "p_gen" });
    expect(res.data.status).toBe("error");
    expect(res.data.httpStatus).toBe(400);
    expect(String(res.data.message)).toMatch(/ultimo profilo/i);
    expect(emitted).toHaveLength(0);
    expect(h.calls.some((c) => c.method === "DELETE")).toBe(false);
  });
});

describe("plugin film — tool cataloghi e libreria (ticket 13)", () => {
  test("cataloghi legge GET /api/profilo/cataloghi raggruppati come Esplora con attivi ordinati e profileId opzionale", async () => {
    const h = createHarness({
      handler: () =>
        jsonResponse({
          profiloId: "p_gen",
          tipo: "generale",
          configVersion: "v12",
          gruppi: {
            suggerimenti: [
              {
                id: "yaca_graph_1",
                nome: "Sci-fi d'autore",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "grafo",
                attivo: true,
                ordine: 2,
                nomeFonte: "Interstellar",
                confidenza: 0.91,
                semiMembri: [157336, 603, 1399],
              },
            ],
            watchlist: [
              {
                id: "yaca_watchlist_movie",
                nome: "Watchlist Film",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "watchlist",
                attivo: false,
                ordine: null,
              },
            ],
            tutti: [
              {
                id: "yaca_preset_natale",
                nome: "Film di Natale",
                tipo: "film",
                media: "movie",
                stremioType: "movie",
                fonte: "preset",
                attivo: true,
                ordine: 1,
              },
            ],
          },
        }),
    });

    const res = await h.run("cataloghi");
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/profilo/cataloghi");
    expect(h.calls[0]?.auth).toBe("Bearer tok-segreto-lettore");
    expect(res.data).toMatchObject({
      profiloId: "p_gen",
      tipo: "generale",
      configVersion: "v12",
      attivi: ["yaca_preset_natale", "yaca_graph_1"],
      totali: { suggerimenti: 1, watchlist: 1, tutti: 1 },
      troncato: false,
    });
    const gruppi = res.data.gruppi as Record<string, Array<Record<string, unknown>>>;
    expect(gruppi.creazioni).toBeUndefined();
    expect(gruppi.suggerimenti?.[0]).toEqual({
      id: "yaca_graph_1",
      nome: "Sci-fi d'autore",
      tipo: "film",
      media: "movie",
      stremioType: "movie",
      fonte: "grafo",
      attivo: true,
      ordine: 2,
      nomeFonte: "Interstellar",
      confidenza: 0.91,
    });

    await h.run("cataloghi", { profileId: "p_ani" });
    expect(h.calls[1]?.path).toBe("/api/profilo/cataloghi?profileId=p_ani");
  });

  test("cataloghi tronca esplicitamente gruppi con oltre 50 elementi", async () => {
    const manyPresets = Array.from({ length: 65 }, (_, i) => ({
      id: `yaca_preset_${i}`,
      nome: `Preset ${i}`,
      tipo: "film",
      media: "movie",
      stremioType: "movie",
      fonte: "preset",
      attivo: false,
      ordine: null,
    }));
    const h = createHarness({
      handler: () =>
        jsonResponse({
          profiloId: "p_gen",
          tipo: "generale",
          configVersion: "v1",
          gruppi: { tutti: manyPresets },
        }),
    });

    const res = await h.run("cataloghi");
    const gruppi = res.data.gruppi as Record<string, Array<Record<string, unknown>>>;
    expect(res.data.troncato).toBe(true);
    expect(res.data.totali).toEqual({ tutti: 65 });
    expect(gruppi.tutti).toHaveLength(50);
  });

  test("attiva_catalogo chiama POST /api/profilo/cataloghi/attiva e poi POST /api/agent/v1/compile senza toccare la cura", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path === "/api/profilo/cataloghi/attiva") {
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            id: "yaca_preset_natale",
            attivo: true,
            attivi: ["yaca_preset_natale"],
            configVersion: "v13",
            manifestChanged: true,
          });
        }
        if (call.path === "/api/agent/v1/compile") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_natale" },
            id: "ist_natale",
            creataIl: "2026-12-23T21:00:00.000Z",
            durataMs: 850,
            righe: [
              {
                rowId: "yaca_preset_natale",
                nome: "Film di Natale",
                ordine: 1,
                origine: "motore",
                stato: "accesa",
                medium: "movie",
                semi: [],
                titoli: [{ tmdbId: 771, titolo: "Mamma, ho perso l'aereo" }],
              },
            ],
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const res = await h.run("attiva_catalogo", {
      id: "yaca_preset_natale",
      attivo: true,
      profileId: "p_gen",
    });

    expect(h.calls).toHaveLength(2);
    expect(h.calls[0]?.method).toBe("POST");
    expect(h.calls[0]?.path).toBe("/api/profilo/cataloghi/attiva");
    expect(h.calls[0]?.body).toEqual({
      id: "yaca_preset_natale",
      attivo: true,
      profileId: "p_gen",
    });
    expect(h.calls[1]?.method).toBe("POST");
    expect(h.calls[1]?.path).toBe("/api/agent/v1/compile");
    expect(h.calls[1]?.body).toEqual({ profileId: "p_gen" });
    expect(h.calls.some((c) => c.path.includes("/cure"))).toBe(false);

    expect(res.data.status).toBe("ok");
    expect(res.data.catalogo).toMatchObject({
      id: "yaca_preset_natale",
      attivo: true,
      configVersion: "v13",
    });
    expect(res.data.compilazione).toMatchObject({
      esito: "ok",
      istantaneaId: "ist_natale",
      totaleRighe: 1,
    });
  });

  test("attiva_catalogo restituisce esito parziale dichiarato se la compilazione fallisce", async () => {
    const h = createHarness({
      handler: (call) => {
        if (call.path === "/api/profilo/cataloghi/attiva") {
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            id: "yaca_preset_natale",
            attivo: true,
            attivi: ["yaca_preset_natale"],
            configVersion: "v14",
            manifestChanged: true,
          });
        }
        return jsonResponse(
          { error: { code: "motore_giu", message: "Motore a grafo non raggiungibile." } },
          503,
        );
      },
    });

    const res = await h.run("attiva_catalogo", {
      id: "yaca_preset_natale",
      attivo: true,
    });
    expect(res.data.status).toBe("partial");
    expect(String(res.data.message)).toMatch(/catalogo aggiornato.*compilazione fallita.*home precedente/i);
    expect(res.data.compilazione).toMatchObject({
      esito: "errore",
      code: "motore_giu",
      httpStatus: 503,
    });
    expect(h.calls[1]?.body).toBeUndefined();
  });

  test("attiva_catalogo rifiuta id vuoto senza chiamare YACA", async () => {
    const h = createHarness({});
    const res = await h.run("attiva_catalogo", { id: "   ", attivo: true });
    expect(res.data.status).toBe("error");
    expect(res.data.code).toBe("richiesta_non_valida");
    expect(h.calls).toHaveLength(0);
  });

  test("ordina_cataloghi chiama POST /api/profilo/cataloghi/ordine e poi /compile, con gestione partial", async () => {
    let failCompile = false;
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/profilo/cataloghi") {
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            configVersion: "v14",
            gruppi: {
              tutti: [
                { id: "cat_a", nome: "A", tipo: "film", media: "movie", fonte: "preset", attivo: true, ordine: 1 },
                { id: "cat_b", nome: "B", tipo: "film", media: "movie", fonte: "preset", attivo: true, ordine: 2 },
              ],
            },
          });
        }
        if (call.path === "/api/profilo/cataloghi/ordine") {
          return jsonResponse({
            profiloId: "p_gen",
            tipo: "generale",
            attivi: ["cat_b", "cat_a"],
            configVersion: "v15",
            manifestChanged: true,
          });
        }
        if (call.path === "/api/agent/v1/compile") {
          if (failCompile) {
            return jsonResponse(
              { error: { code: "compilazione_in_corso", message: "Compilazione già in corso." } },
              409,
            );
          }
          return jsonResponse({
            id: "ist_ord",
            creataIl: "2026-12-23T21:05:00.000Z",
            durataMs: 600,
            righe: [],
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const ok = await h.run("ordina_cataloghi", { ids: ["cat_b", "cat_a"] });
    const orderCall = h.calls.find((c) => c.path === "/api/profilo/cataloghi/ordine");
    expect(orderCall?.method).toBe("POST");
    expect(orderCall?.body).toEqual({ ids: ["cat_b", "cat_a"] });
    expect(h.calls.some((c) => c.path === "/api/agent/v1/compile")).toBe(true);
    expect(h.calls.some((c) => c.path.includes("/cure"))).toBe(false);
    expect(ok.data.status).toBe("ok");
    expect(ok.data.compilazione).toMatchObject({ esito: "ok", istantaneaId: "ist_ord" });

    failCompile = true;
    const partial = await h.run("ordina_cataloghi", { ids: ["cat_b", "cat_a"] });
    expect(partial.data.status).toBe("partial");
    expect(String(partial.data.message)).toMatch(/catalogo aggiornato.*compilazione fallita.*home precedente/i);
    expect(partial.data.compilazione).toMatchObject({
      esito: "errore",
      code: "compilazione_in_corso",
      httpStatus: 409,
    });

    const bad = await h.run("ordina_cataloghi", { ids: ["cat_a", "   "] });
    expect(bad.data.status).toBe("error");
    expect(bad.data.code).toBe("richiesta_non_valida");
  });

  test("libreria chiama GET /api/profilo/libreria, compatta stato/anno e tronca oltre il limite", async () => {
    const items = [
      {
        _id: "tt1160419",
        itemId: "tt1160419",
        name: "Dune",
        type: "movie",
        year: "2021-09-15",
        tmdbId: 438631,
        flaggedWatched: false,
        timesWatched: 0,
        removed: false,
      },
      {
        _id: "tmdb:603",
        itemId: "tmdb:603",
        name: "The Matrix",
        type: "movie",
        year: 1999,
        tmdbId: 603,
        flaggedWatched: true,
        timesWatched: 2,
        rating: 5,
        removed: false,
      },
    ];
    const h = createHarness({
      handler: () => jsonResponse(items),
    });

    const res = await h.run("libreria", { limit: 1 });
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/profilo/libreria");
    expect(res.data).toEqual({
      totale: 2,
      troncato: true,
      titoli: [
        {
          itemId: "tt1160419",
          titolo: "Dune",
          tipo: "movie",
          anno: "2021",
          stato: "in_watchlist",
          visto: false,
          tmdbId: 438631,
        },
      ],
      risoluzioniSospette: {
        totale: 0,
        esempi: [],
      },
    });

    const full = await h.run("libreria");
    const titoli = full.data.titoli as Array<Record<string, unknown>>;
    expect(full.data.troncato).toBe(false);
    expect(titoli[1]).toMatchObject({
      itemId: "tmdb:603",
      titolo: "The Matrix",
      anno: "1999",
      stato: "visto",
      visto: true,
      rating: 5,
    });
  });

  test("aggiungi_watchlist invia { item: { id: 'tmdb:<id>', type, name? } } a POST /api/profilo/libreria ed è idempotente", async () => {
    const h = createHarness({
      handler: (call) => {
        const body = call.body as { item: Record<string, unknown> };
        return jsonResponse({
          success: true,
          item: {
            itemId: body.item.id,
            type: body.item.type,
            name: body.item.name ?? "",
            year: "2021",
            poster: "https://image.tmdb.org/t/p/w500/dune.jpg",
          },
        });
      },
    });

    const r1 = await h.run("aggiungi_watchlist", {
      tmdbId: 438631,
      medium: "movie",
      titolo: "Dune",
    });
    expect(h.calls[0]?.method).toBe("POST");
    expect(h.calls[0]?.path).toBe("/api/profilo/libreria");
    expect(h.calls[0]?.body).toEqual({
      item: { id: "tmdb:438631", type: "movie", name: "Dune" },
    });
    expect(h.calls.some((c) => c.path.includes("/signals"))).toBe(false);
    expect(r1.data).toMatchObject({
      status: "ok",
      itemId: "tmdb:438631",
      titolo: "Dune",
      tipo: "movie",
      anno: "2021",
      poster: "https://image.tmdb.org/t/p/w500/dune.jpg",
    });

    // Senza medium né titolo: default movie e `name` omesso (YACA risolve poster da solo).
    await h.run("aggiungi_watchlist", { tmdbId: 1396 });
    expect(h.calls[1]?.body).toEqual({
      item: { id: "tmdb:1396", type: "movie" },
    });

    // Seconda chiamata uguale: idempotente.
    const r2 = await h.run("aggiungi_watchlist", {
      tmdbId: 438631,
      medium: "movie",
      titolo: "Dune",
    });
    expect(r2.data.status).toBe("ok");
  });

  test("togli_watchlist usa DELETE /api/profilo/libreria/:itemId (itemId diretto o tmdb:<id>) e valida input", async () => {
    const h = createHarness({
      handler: () => jsonResponse({ success: true }),
    });

    const r1 = await h.run("togli_watchlist", { itemId: "tt1160419" });
    expect(h.calls[0]?.method).toBe("DELETE");
    expect(h.calls[0]?.path).toBe("/api/profilo/libreria/tt1160419");
    expect(r1.data).toMatchObject({
      status: "ok",
      itemId: "tt1160419",
      success: true,
    });

    const r2 = await h.run("togli_watchlist", { tmdbId: 438631, medium: "movie" });
    expect(h.calls[1]?.method).toBe("DELETE");
    expect(h.calls[1]?.path).toBe("/api/profilo/libreria/tmdb%3A438631");
    expect(r2.data).toMatchObject({
      status: "ok",
      itemId: "tmdb:438631",
      success: true,
      medium: "movie",
    });

    const invalid = await h.run("togli_watchlist", {});
    expect(invalid.data.status).toBe("error");
    expect(invalid.data.code).toBe("richiesta_non_valida");
    expect(h.calls).toHaveLength(2);
    expect(h.calls.some((c) => c.path.includes("/signals"))).toBe(false);
  });

  test("rimuovi_visti fa anteprima GET di default e POST solo con conferma: true", async () => {
    let previewCount = 2;
    const h = createHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/profilo/libreria/visti") {
          return jsonResponse({
            count: previewCount,
            totalRecords: previewCount === 0 ? 0 : 3,
            items:
              previewCount === 0
                ? []
                : [
                    { itemId: "tt0133093", name: "The Matrix", type: "movie" },
                    { itemId: "tt0903747", name: "Breaking Bad", type: "series" },
                  ],
          });
        }
        if (call.method === "POST" && call.path === "/api/profilo/libreria/visti") {
          return jsonResponse({
            success: true,
            count: 2,
            removedItemsCount: 3,
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const preview = await h.run("rimuovi_visti");
    expect(h.calls[0]?.method).toBe("GET");
    expect(h.calls[0]?.path).toBe("/api/profilo/libreria/visti");
    expect(preview.data).toMatchObject({
      status: "preview",
      confermato: false,
      count: 2,
      totalRecords: 3,
      troncato: false,
    });
    expect(String(preview.data.message)).toMatch(/conferma/i);
    expect(h.calls.some((c) => c.method === "POST")).toBe(false);

    // Anche con conferma: false resta anteprima.
    previewCount = 0;
    const emptyPreview = await h.run("rimuovi_visti", { conferma: false });
    expect(emptyPreview.data).toMatchObject({
      status: "preview",
      confermato: false,
      count: 0,
      totalRecords: 0,
    });
    expect(h.calls.some((c) => c.method === "POST")).toBe(false);

    // Solo con conferma: true esegue la POST.
    const removed = await h.run("rimuovi_visti", { conferma: true });
    expect(h.calls[2]?.method).toBe("POST");
    expect(h.calls[2]?.path).toBe("/api/profilo/libreria/visti");
    expect(removed.data).toMatchObject({
      status: "ok",
      confermato: true,
      success: true,
      count: 2,
      removedItemsCount: 3,
    });
  });

  test("errori tipizzati (400/404/409/503/timeout/secret_missing) tornano leggibili sui tool cataloghi e libreria", async () => {
    const cases: Array<{
      label: string;
      tool: string;
      params: Record<string, unknown>;
      status: number;
      code: string;
      message: string;
    }> = [
      {
        label: "400",
        tool: "aggiungi_watchlist",
        params: { tmdbId: 999 },
        status: 400,
        code: "richiesta_non_valida",
        message: "Identificatore elemento non valido.",
      },
      {
        label: "404",
        tool: "attiva_catalogo",
        params: { id: "inesistente", attivo: true },
        status: 404,
        code: "non_trovato",
        message: "Catalogo non trovato.",
      },
      {
        label: "409",
        tool: "ordina_cataloghi",
        params: { ids: ["cat_a"] },
        status: 409,
        code: "conflitto_stato",
        message: "Stato dei cataloghi cambiato.",
      },
      {
        label: "503",
        tool: "libreria",
        params: {},
        status: 503,
        code: "motore_giu",
        message: "Servizio temporaneamente non disponibile.",
      },
    ];

    for (const c of cases) {
      const h = createHarness({
        handler: () => jsonResponse({ error: { code: c.code, message: c.message } }, c.status),
      });
      const res = await h.run(c.tool, c.params);
      expect(res.data.status).toBe("error");
      expect(res.data.httpStatus).toBe(c.status);
      expect(res.data.code).toBe(c.code);
      expect(res.data.message).toBe(c.message);
    }

    const hTimeout = createHarness({
      timeoutMs: 30,
      handler: () =>
        new Promise((_resolve, reject) => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          setTimeout(() => reject(err), 10);
        }),
    });
    const resTimeout = await hTimeout.run("cataloghi");
    expect(resTimeout.data.status).toBe("error");
    expect(resTimeout.data.code).toBe("timeout");
    expect(resTimeout.data.httpStatus).toBe(503);

    const hNoSecret = createHarness({
      getSecret: () => {
        throw new SecretNotSetError("inst-film-1", "token");
      },
    });
    const resNoSecret = await hNoSecret.run("rimuovi_visti", { conferma: true });
    expect(resNoSecret.data.status).toBe("error");
    expect(resNoSecret.data.code).toBe("secret_missing");
    expect(hNoSecret.calls).toHaveLength(0);
  });
});

describe("plugin film — documenti di memoria e policy scrittura (ticket 06)", () => {
  test("policy dell'agente yaca rende scrivibile persone/ mantenendo inbox/ e skills/ in sola lettura", () => {
    const app = createFilmBackendApp({
      getSecret: () => "tok-test",
    });
    const agent = app.agents.yaca!;
    const policy = resolveAgentToolPolicy({
      agent,
      coreToolNames: ["read", "write", "save_artifact"],
      pluginToolNames: [...EXPECTED_TOOLS],
    });

    expect(policy.writableDirs).toContain("persone");
    expect(policy.deniedWriteDirs).toContain("inbox");
    expect(policy.deniedWriteDirs).toContain("skills");
    expect(policy.sandboxBashEnabled).toBe(false);
    expect(policy.allowedToolNames).toEqual(
      expect.arrayContaining(["read", "write", "save_artifact"]),
    );
    expect(describeWritableAreas(policy)).toContain("`persone/`");

    const ws = fs.mkdtempSync(path.join(os.tmpdir(), "film-policy-"));
    try {
      for (const rel of [
        "persone/generale/gusti.md",
        "persone/generale/scelte.md",
        "persone/generale/contesti/coppia.md",
        "persone/bambini/gusti.md",
      ]) {
        const resolved = guardWorkspaceWrite({
          policy,
          workspaceDir: ws,
          targetPath: rel,
          contentBytes: 128,
        });
        expect(resolved).toBe(path.resolve(ws, rel));
      }

      for (const forbidden of [
        "inbox/nota.md",
        "skills/artefatti/SKILL.md",
        "gusti.md",
      ]) {
        expect(() =>
          guardWorkspaceWrite({
            policy,
            workspaceDir: ws,
            targetPath: forbidden,
            contentBytes: 64,
          }),
        ).toThrow(ToolPolicyViolationError);
      }
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });

  test("prompt include la sezione DOCUMENTI con convenzioni di percorso, contesti e artefatti senza riscrivere la skill", () => {
    expect(YACA_SYSTEM_PROMPT).toContain("DOCUMENTI (memoria fra una chat e l'altra)");
    expect(YACA_SYSTEM_PROMPT).toContain("persone/<profilo>/");
    expect(YACA_SYSTEM_PROMPT).toContain("stato.profilo.nome");
    expect(YACA_SYSTEM_PROMPT).toContain("gusti.md");
    expect(YACA_SYSTEM_PROMPT).toContain("scelte.md");
    expect(YACA_SYSTEM_PROMPT).toContain("contesti");
    expect(YACA_SYSTEM_PROMPT).toContain("save_artifact");
    expect(YACA_SYSTEM_PROMPT).toContain("skills/artefatti/SKILL.md");
    expect(YACA_SYSTEM_PROMPT).toMatch(/title.*date.*tags.*status/);
    expect(YACA_SYSTEM_PROMPT).toMatch(/non mischiare|non scrivere nella cartella di un profilo diverso/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/non.*seconda fonte di verità/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/non inventare.*gusti/i);
    expect(YACA_SYSTEM_PROMPT).toMatch(/id dell'istantanea/i);
    // La skill condivisa `artefatti` si nomina soltanto, non si ricopia nel prompt.
    expect(YACA_SYSTEM_PROMPT).not.toContain("cartella per obiettivo");
  });

  test("cataloghi supporta filtri q, gruppo e soloAttivi anche oltre il limite di 50 voci", async () => {
    const tutti = Array.from({ length: 65 }, (_, i) => ({
      id: i === 60 ? "preset_thriller_scifi" : `preset_${String(i).padStart(3, "0")}`,
      nome: i === 60 ? "Thriller & Fantascienza" : `Catalogo ${String(i).padStart(3, "0")}`,
      tipo: "film",
      media: "movie",
      fonte: "preset",
      attivo: i === 60,
      ordine: i === 60 ? 2 : null,
    }));
    const h = createHarness({
      handler: () =>
        jsonResponse({
          profiloId: "p1",
          tipo: "generale",
          configVersion: "v1",
          gruppi: {
            suggerimenti: [
              {
                id: "yaca_1_movie",
                nome: "Scelti per te",
                tipo: "film",
                media: "movie",
                fonte: "grafo",
                attivo: true,
                ordine: 1,
              },
            ],
            tutti,
          },
        }),
    });

    const filtered = await h.run("cataloghi", { q: "thriller" });
    expect(filtered.data.status).toBeUndefined();
    expect(filtered.data.troncato).toBe(false);
    // `attivi` mantiene l'elenco completo del profilo (necessario per `ordina_cataloghi`).
    expect(filtered.data.attivi).toEqual(["yaca_1_movie", "preset_thriller_scifi"]);
    expect((filtered.data.totaliDisponibili as Record<string, number>).tutti).toBe(65);
    expect((filtered.data.totali as Record<string, number>).tutti).toBe(1);
    expect(
      ((filtered.data.gruppi as Record<string, Array<{ id: string }>>).tutti ?? []).map(
        (x) => x.id,
      ),
    ).toEqual(["preset_thriller_scifi"]);

    const onlyActive = await h.run("cataloghi", { soloAttivi: true, gruppo: "tutti" });
    expect(onlyActive.data.status).toBeUndefined();
    expect(Object.keys(onlyActive.data.gruppi as Record<string, unknown>)).toEqual(["tutti"]);
    expect((onlyActive.data.totali as Record<string, number>).tutti).toBe(1);
  });
});
