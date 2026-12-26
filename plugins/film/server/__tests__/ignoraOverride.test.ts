import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as coreSchema from "@core/db/schema";
import type { ToolContext } from "@core/registry/types";
import { createFilmDetailService, createYacaClient } from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

/**
 * Ticket 07 (film-v4) — semi ignorati / override medium e libreria diagnostica.
 *
 * Verifica i nuovi tool `ignora_seme`, `togli_ignora_seme`, `override_medium_seme`,
 * il rifiuto locale delle chiavi non canoniche, la libreria normalizzata con
 * `risoluzioniSospette`, `stato` con `ignorati` e l'esclusione difensiva degli
 * ignorati da `semi`, `proponi_voti` e `analizza_home`.
 */

interface RecordedCall {
  path: string;
  method: string;
  body: unknown;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeCtx(): ToolContext {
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
  };
}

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
    .values({ instanceId: "inst-film-1", userId: "user-1", role: "owner" })
    .run();
  db.insert(coreSchema.chatSessions)
    .values({
      id: "chat-1",
      userId: "user-1",
      appId: "film",
      agentId: "yaca",
      instanceId: "inst-film-1",
      title: "Test",
      piSessionPath: "/tmp/chat-1.jsonl",
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return db;
}

interface HarnessOptions {
  state?: Record<string, unknown>;
  seeds?: Record<string, unknown>;
  rows?: Record<string, unknown>;
  library?: unknown[];
  withDb?: boolean;
}

function createHarness(options: HarnessOptions = {}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = new URL(typeof input === "string" ? input : input.toString());
    const call: RecordedCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);

    if (call.path === "/api/profilo") {
      return jsonResponse({
        userId: "u1",
        configVersion: "v1",
        hostUrl: "https://yaca.test",
      });
    }
    if (call.path.startsWith("/api/agent/v1/signals/ignora")) {
      if (call.method === "POST") {
        const body = call.body as { chiave: string; motivo?: string; profileId?: string };
        return jsonResponse({
          profileId: body.profileId ?? "p_gen",
          chiave: body.chiave,
          motivo: body.motivo ?? null,
          il: "2026-12-25T10:00:00.000Z",
        });
      }
      if (call.method === "DELETE") {
        return jsonResponse({
          profileId: parsed.searchParams.get("profileId") ?? "p_gen",
          chiave: parsed.searchParams.get("chiave") ?? "",
          rimosso: true,
        });
      }
    }
    if (call.path.startsWith("/api/agent/v1/signals/override")) {
      const body = call.body as Record<string, unknown>;
      return jsonResponse({
        profileId: (body.profileId as string | undefined) ?? "p_gen",
        da: body.da ?? body.chiave,
        a: body.a ?? (body.medium === "movie" ? "movie:12477" : "tv:12477"),
        motivo: body.motivo ?? null,
        il: "2026-12-25T10:05:00.000Z",
      });
    }
    if (call.path.startsWith("/api/agent/v1/state")) {
      return jsonResponse(
        options.state ?? {
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
          semi: { totale: 1, loved: 1, liked: 0, watched: 0, libreria: 0 },
          righe: [],
          cura: { versione: 0, operazioni: 0, aggiornataIl: null },
          compilata: null,
          segnaliDopo: 0,
        },
      );
    }
    if (call.path.startsWith("/api/agent/v1/seeds")) {
      return jsonResponse(
        options.seeds ?? {
          versioni: { artefatto: "a1", ricetta: "r1" },
          semi: [],
          ignorati: [],
        },
      );
    }
    if (call.path.startsWith("/api/agent/v1/rows")) {
      return jsonResponse(
        options.rows ?? {
          versioni: { artefatto: "a1", ricetta: "r1" },
          righe: [],
        },
      );
    }
    if (call.path === "/api/profilo/libreria") {
      return jsonResponse(options.library ?? []);
    }
    if (call.path.includes("/meta/")) {
      return jsonResponse({ meta: { name: "Titolo", releaseInfo: "2020" } });
    }
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-test",
  });
  const detail = createFilmDetailService({ yaca, cacheTtlMs: 0 });
  const database = options.withDb ? createHitlDb() : undefined;
  const tools = createTools(makeCtx(), { yaca, detail, database });
  const byName = new Map(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return JSON.parse(text) as Record<string, unknown>;
  };

  return { calls, run };
}

describe("ticket 07 — ignora_seme / togli_ignora_seme / override_medium_seme", () => {
  test("ignora_seme invia POST /signals/ignora con chiave canonica, motivo e profileId opzionali", async () => {
    const h = createHarness();
    const res = await h.run("ignora_seme", {
      chiave: "tv:12477",
      motivo: "Fourth Reading (News) invece del film",
      profileId: "p_gen",
    });

    expect(res.chiave).toBe("tv:12477");
    expect(res.motivo).toBe("Fourth Reading (News) invece del film");
    const call = h.calls.find((c) => c.path === "/api/agent/v1/signals/ignora");
    expect(call?.method).toBe("POST");
    expect(call?.body).toEqual({
      chiave: "tv:12477",
      motivo: "Fourth Reading (News) invece del film",
      profileId: "p_gen",
    });
  });

  test("togli_ignora_seme invia DELETE /signals/ignora?chiave=...", async () => {
    const h = createHarness();
    const res = await h.run("togli_ignora_seme", { chiave: "tv:12477" });

    expect(res.rimosso).toBe(true);
    const call = h.calls.find((c) => c.path.startsWith("/api/agent/v1/signals/ignora"));
    expect(call?.method).toBe("DELETE");
    expect(call?.path).toBe("/api/agent/v1/signals/ignora?chiave=tv%3A12477");
  });

  test("override_medium_seme accetta entrambe le forme: { da, a } e { chiave, medium }", async () => {
    const h = createHarness();

    const r1 = await h.run("override_medium_seme", {
      da: "tv:12477",
      a: "movie:12477",
      motivo: "è il film La tomba delle lucciole",
    });
    expect(r1.da).toBe("tv:12477");
    expect(r1.a).toBe("movie:12477");

    const r2 = await h.run("override_medium_seme", {
      chiave: "tv:12477",
      medium: "movie",
    });
    expect(r2.da).toBe("tv:12477");

    const overrideCalls = h.calls.filter((c) => c.path === "/api/agent/v1/signals/override");
    expect(overrideCalls).toHaveLength(2);
    expect(overrideCalls[0]?.body).toEqual({
      da: "tv:12477",
      a: "movie:12477",
      motivo: "è il film La tomba delle lucciole",
    });
    expect(overrideCalls[1]?.body).toEqual({
      chiave: "tv:12477",
      medium: "movie",
    });
  });

  test("rifiuta localmente chiavi non canoniche (numero nudo, series:, tv:abc, TV:) senza chiamare YACA", async () => {
    const h = createHarness();

    for (const bad of [12477, "12477", "series:12477", "tv:abc", "TV:12477", "movie:0"]) {
      const r1 = await h.run("ignora_seme", { chiave: bad });
      expect(r1.status).toBe("error");
      // Con il dispatcher CLI `yaca`, la validazione TypeBox intercetta i tipi/pattern non canonici.
      expect(["richiesta_non_valida", "invalid_params"]).toContain(String(r1.code));

      const r2 = await h.run("togli_ignora_seme", { chiave: bad });
      expect(r2.status).toBe("error");
      expect(["richiesta_non_valida", "invalid_params"]).toContain(String(r2.code));
    }

    const badDa = await h.run("override_medium_seme", { da: "12477", a: "movie:12477" });
    expect(badDa.status).toBe("error");
    expect(["richiesta_non_valida", "invalid_params"]).toContain(String(badDa.code));

    const badA = await h.run("override_medium_seme", { da: "tv:12477", a: "series:12477" });
    expect(badA.status).toBe("error");
    expect(badA.code).toBe("richiesta_non_valida");

    const mixed = await h.run("override_medium_seme", {
      da: "tv:12477",
      a: "movie:12477",
      chiave: "tv:12477",
      medium: "movie",
    });
    expect(mixed.status).toBe("error");
    expect(mixed.code).toBe("richiesta_non_valida");

    const signalCalls = h.calls.filter((c) => c.path.startsWith("/api/agent/v1/signals"));
    expect(signalCalls).toHaveLength(0);
  });
});

describe("ticket 07 — libreria diagnostica", () => {
  test("mappa i nuovi campi normalizzati e riepiloga risoluzioniSospette", async () => {
    const h = createHarness({
      library: [
        {
          itemId: "movie:603",
          rawItemId: "tmdb:movie:603",
          tmdbId: 603,
          medium: "movie",
          type: "movie",
          fonte: "stremio",
          name: "Matrix",
          year: "1999",
          flaggedWatched: true,
          risoluzione: { ok: false, motivo: "doppio-prefisso" },
        },
        {
          itemId: "tv:12477",
          rawItemId: "tmdb:12477",
          tmdbId: 12477,
          medium: "tv",
          type: "series",
          fonte: "stremio",
          name: "Fourth Reading",
          year: "2020",
          risoluzione: { ok: false, motivo: "tipo-incoerente" },
        },
        {
          itemId: "movie:27205",
          tmdbId: 27205,
          medium: "movie",
          type: "movie",
          fonte: "yaca",
          name: "Inception",
          year: "2010",
          risoluzione: { ok: true },
        },
      ],
    });

    const res = await h.run("libreria");
    expect(res.totale).toBe(3);
    const titoli = res.titoli as Array<Record<string, unknown>>;
    expect(titoli[0]).toMatchObject({
      itemId: "movie:603",
      rawItemId: "tmdb:movie:603",
      tmdbId: 603,
      medium: "movie",
      fonte: "stremio",
      risoluzione: { ok: false, motivo: "doppio-prefisso" },
    });

    const sospette = res.risoluzioniSospette as {
      totale: number;
      esempi: Array<Record<string, unknown>>;
    };
    expect(sospette.totale).toBe(2);
    expect(sospette.esempi).toEqual([
      {
        itemId: "movie:603",
        rawItemId: "tmdb:movie:603",
        titolo: "Matrix",
        motivo: "doppio-prefisso",
      },
      {
        itemId: "tv:12477",
        rawItemId: "tmdb:12477",
        titolo: "Fourth Reading",
        motivo: "tipo-incoerente",
      },
    ]);
  });

  test("fallback tollerante se YACA restituisce la vecchia forma senza risoluzione", async () => {
    const h = createHarness({
      library: [{ itemId: "tt0133093", name: "Matrix", type: "movie", year: "1999" }],
    });

    const res = await h.run("libreria");
    expect(res.totale).toBe(1);
    expect(res.risoluzioniSospette).toEqual({ totale: 0, esempi: [] });
  });
});

describe("ticket 07 — ignorati in stato, semi, proponi_voti e analizza_home", () => {
  test("stato espone ignorati da /state con cap a 20 e ignoratiTotale", async () => {
    const manyIgnorati = Array.from({ length: 23 }, (_, i) => ({
      chiave: `tv:${100 + i}`,
      titolo: `Titolo ${i}`,
      motivo: "errato",
      il: "2026-12-25T10:00:00.000Z",
    }));
    const h = createHarness({
      state: {
        versioni: { artefatto: "a1", ricetta: "r1" },
        profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
        semi: { totale: 0, loved: 0, liked: 0, watched: 0, libreria: 0 },
        ignorati: manyIgnorati,
        righe: [],
        cura: { versione: 0, operazioni: 0, aggiornataIl: null },
        compilata: null,
        segnaliDopo: 0,
      },
    });

    const res = await h.run("stato");
    expect((res.ignorati as unknown[]).length).toBe(20);
    expect(res.ignoratiTotale).toBe(23);
    expect(res.ignoratiTroncato).toBe(true);
  });

  test("semi, proponi_voti e analizza_home escludono le chiavi presenti in ignorati", async () => {
    const h = createHarness({
      withDb: true,
      seeds: {
        versioni: { artefatto: "a1", ricetta: "r1" },
        semi: [
          {
            tmdbId: 12477,
            medium: "series",
            chiave: "tv:12477",
            titolo: "Fourth Reading",
            tipo: "watched",
            at: "2026-12-24T12:00:00.000Z",
          },
          {
            tmdbId: 12477,
            medium: "movie",
            chiave: "movie:12477",
            titolo: "La tomba delle lucciole",
            tipo: "watched",
            at: "2026-12-23T12:00:00.000Z",
          },
        ],
        ignorati: [
          {
            chiave: "tv:12477",
            titolo: "Fourth Reading",
            motivo: "risolto sul medium sbagliato",
            il: "2026-12-25T10:00:00.000Z",
          },
        ],
      },
    });

    const semiRes = await h.run("semi");
    expect(semiRes.totale).toBe(1);
    const semiList = semiRes.semi as Array<Record<string, unknown>>;
    expect(semiList.map((s) => s.chiave)).toEqual(["movie:12477"]);

    const statoRes = await h.run("stato");
    expect(statoRes.ignorati).toEqual([
      {
        chiave: "tv:12477",
        titolo: "Fourth Reading",
        motivo: "risolto sul medium sbagliato",
        il: "2026-12-25T10:00:00.000Z",
      },
    ]);
    expect((statoRes.voti as { vistiSenzaVoto: number }).vistiSenzaVoto).toBe(1);

    const votiRes = await h.run("proponi_voti", { quanti: 5 });
    expect(votiRes.status).toBe("pending_user_confirmation");
    expect(votiRes.count).toBe(1);
    const votiItems = votiRes.items as Array<{
      tmdbId: number;
      titolo: string;
      anno: string;
      medium?: string;
    }>;
    expect(votiItems).toEqual([
      {
        tmdbId: 12477,
        titolo: "Titolo",
        anno: "2020",
        medium: "movie",
      },
    ]);

    const analizzaRes = await h.run("analizza_home");
    const scoperti = analizzaRes.semiScoperti as Array<{ chiave?: string }>;
    expect(scoperti.map((e) => e.chiave)).toEqual(["movie:12477"]);
  });
});
