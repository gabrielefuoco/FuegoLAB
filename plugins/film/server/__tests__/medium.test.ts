import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import Value from "typebox/value";
import * as coreSchema from "@core/db/schema";
import type { ToolContext } from "@core/registry/types";
import {
  FILM_PROPOSAL_ACTION_TYPE,
  createFilmDetailService,
  createTools,
  createYacaClient,
} from "../index";
import { MediumAmbiguoError, resolveTitleMedium } from "../detail";
import {
  FilmProposalPayloadSchema,
  FilmVotesPayloadSchema,
  type FilmProposalPayload,
  type FilmVotesPayload,
} from "../hitlHandlers";
import { YACA_SYSTEM_PROMPT } from "../prompt";

/**
 * Ticket 05 — medium esplicito (film/serie).
 *
 * Gli id vengono dal test utente reale: 1420 è sia il film *Breakfast on Pluto* sia la
 * serie *New Girl*, 295778 è sia un DVD WWE sia la serie *Scrubs*, 324502 è un film che
 * non corrisponde a nessuna serie. Il plugin non deve mai mostrare il titolo/poster del
 * medium sbagliato: se il medium non è determinabile, rifiuta con `medium_ambiguo`.
 */

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

interface RecordedCall {
  url: string;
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

/** Schede meta del test utente: ogni id esiste su uno o su entrambi i medium. */
const META_BY_PATH: Record<string, { name: string; releaseInfo: string; poster: string }> = {
  "/u1/meta/movie/tmdb:movie:1420.json": {
    name: "Breakfast on Pluto",
    releaseInfo: "2005",
    poster: "https://img.test/breakfast-on-pluto.jpg",
  },
  "/u1/meta/series/tmdb:series:1420.json": {
    name: "New Girl",
    releaseInfo: "2011-2018",
    poster: "https://img.test/new-girl.jpg",
  },
  "/u1/meta/movie/tmdb:movie:295778.json": {
    name: "WWE: The Best of Raw & Smackdown 2011",
    releaseInfo: "2011",
    poster: "https://img.test/wwe.jpg",
  },
  "/u1/meta/series/tmdb:series:295778.json": {
    name: "Scrubs",
    releaseInfo: "2001-2010",
    poster: "https://img.test/scrubs.jpg",
  },
  "/u1/meta/movie/tmdb:movie:324502.json": {
    name: "Sprookjesboom Deel 2",
    releaseInfo: "2006",
    poster: "https://img.test/sprookjesboom.jpg",
  },
  "/u1/meta/movie/tmdb:movie:603.json": {
    name: "Matrix",
    releaseInfo: "1999",
    poster: "https://img.test/matrix.jpg",
  },
};

interface EnvOptions {
  /** Risposta di `/api/agent/v1/seeds` (default: nessun seme). */
  seeds?: unknown[];
  /** Righe dell'istantanea viva. */
  righe?: unknown[];
  /** Operazioni della cura salvata. */
  cureOps?: unknown[];
  /** Override delle schede meta per singolo path (`null` = 404). */
  metaOverrides?: Record<string, { name: string } | null>;
}

function createEnv(options: EnvOptions = {}) {
  const calls: RecordedCall[] = [];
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
    .values({ id: "inst-film-1", appId: "film", name: "Cinema", createdAt: now })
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
      title: "Medium",
      piSessionPath: "/tmp/chat-1.jsonl",
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const call: RecordedCall = {
      url,
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);

    if (call.path.startsWith("/api/agent/v1/seeds")) {
      return jsonResponse({ semi: options.seeds ?? [] });
    }
    if (call.path.startsWith("/api/agent/v1/rows")) {
      return jsonResponse({ righe: options.righe ?? [] });
    }
    if (call.path.startsWith("/api/agent/v1/cure")) {
      return jsonResponse({ versione: 1, operazioni: options.cureOps ?? [] });
    }
    if (call.path === "/api/profilo") {
      return jsonResponse({
        userId: "u1",
        configVersion: "v1",
        hostUrl: "https://yaca.test",
      });
    }
    if (call.path.startsWith("/api/agent/v1/signals")) {
      return jsonResponse({ profileId: "p_gen", tmdbId: 1420, tipo: "loved", source: "agent" });
    }
    const override = options.metaOverrides?.[call.path];
    if (override !== undefined) {
      return override === null
        ? jsonResponse({ error: { code: "non_trovato", message: "Assente" } }, 404)
        : jsonResponse({ meta: override });
    }
    const meta = META_BY_PATH[call.path];
    if (meta) return jsonResponse({ meta });
    return jsonResponse({}, 404);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-test",
  });
  const detail = createFilmDetailService({ yaca, cacheTtlMs: 0 });
  const emitted: Array<{ id: string; actionType: string; payload: unknown }> = [];
  const tools = createTools(
    makeCtx({
      emitHitlProposed: (action) =>
        emitted.push({ id: action.id, actionType: action.actionType, payload: action.payload }),
    }),
    { yaca, detail, database: db },
  );
  const byName = new Map(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    const text = (result.content[0] as { type: "text"; text: string }).text;
    return { text, data: JSON.parse(text) as Record<string, unknown> };
  };

  return { db, sqlite, calls, yaca, detail, emitted, byName, run };
}

describe("ticket 05 — resolveTitleMedium, regola unica del medium esplicito", () => {
  test("1420 (New Girl) e 295778 (Scrubs) si risolvono sul titolo atteso, non sul film omonimo", async () => {
    const env = createEnv();
    try {
      const newGirl = await resolveTitleMedium(env.detail, "inst-film-1", 1420, {
        expectedTitle: "New Girl",
      });
      expect(newGirl.medium).toBe("series");
      expect(newGirl.source).toBe("verifica_titolo");
      expect(newGirl.detail?.titolo).toBe("New Girl");
      expect(newGirl.detail?.poster).toBe("https://img.test/new-girl.jpg");

      const scrubs = await resolveTitleMedium(env.detail, "inst-film-1", 295778, {
        expectedTitle: "Scrubs",
      });
      expect(scrubs.medium).toBe("series");
      expect(scrubs.detail?.titolo).toBe("Scrubs");
      expect(scrubs.detail?.poster).toBe("https://img.test/scrubs.jpg");
    } finally {
      env.sqlite.close();
    }
  });

  test("non ambiguo: 603 esiste solo come film e si risolve anche senza titolo atteso", async () => {
    const env = createEnv();
    try {
      const withoutTitle = await resolveTitleMedium(env.detail, "inst-film-1", 603, {});
      expect(withoutTitle.medium).toBe("movie");
      expect(withoutTitle.source).toBe("unico_medium");
      expect(withoutTitle.detail?.titolo).toBe("Matrix");
    } finally {
      env.sqlite.close();
    }
  });

  test("324502: il film non corrisponde al titolo atteso e la serie non esiste → ambiguo", async () => {
    const env = createEnv();
    try {
      await expect(
        resolveTitleMedium(env.detail, "inst-film-1", 324502, {
          expectedTitle: "Serie sconosciuta",
        }),
      ).rejects.toBeInstanceOf(MediumAmbiguoError);
    } finally {
      env.sqlite.close();
    }
  });

  test("1420 senza titolo atteso è ambiguo (esiste sia come film sia come serie)", async () => {
    const env = createEnv();
    try {
      await expect(
        resolveTitleMedium(env.detail, "inst-film-1", 1420, {}),
      ).rejects.toMatchObject({ code: "medium_ambiguo", tmdbId: 1420 });
    } finally {
      env.sqlite.close();
    }
  });

  test("medium esplicito: si usa quello senza verifica (1420 → series oppure → movie)", async () => {
    const env = createEnv();
    try {
      const asSeries = await resolveTitleMedium(env.detail, "inst-film-1", 1420, {
        medium: "series",
        expectedTitle: "titolo che non c'entra",
      });
      expect(asSeries.medium).toBe("series");
      expect(asSeries.source).toBe("esplicito");
      expect(asSeries.detail?.titolo).toBe("New Girl");

      const asMovie = await resolveTitleMedium(env.detail, "inst-film-1", 1420, {
        medium: "movie",
      });
      expect(asMovie.medium).toBe("movie");
      expect(asMovie.detail?.titolo).toBe("Breakfast on Pluto");
    } finally {
      env.sqlite.close();
    }
  });

  test("se entrambi i medium combaciano col titolo atteso resta ambiguo", async () => {
    const env = createEnv({
      metaOverrides: {
        "/u1/meta/movie/tmdb:movie:1420.json": { name: "New Girl" },
      },
    });
    try {
      await expect(
        resolveTitleMedium(env.detail, "inst-film-1", 1420, { expectedTitle: "New Girl" }),
      ).rejects.toMatchObject({ code: "medium_ambiguo", reason: "both_match" });
    } finally {
      env.sqlite.close();
    }
  });
});

describe("ticket 05 — i tool rifiutano l'ambiguo e usano il medium esplicito", () => {
  test("proponi_modifica (crea) con seme nudo 1420 rifiuta con messaggio leggibile e nessuna card", async () => {
    const env = createEnv();
    try {
      const res = await env.run("proponi_modifica", {
        tipo: "crea",
        nome: "Serie TV",
        semi: [1420],
      });
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe("medium_ambiguo");
      expect(String(res.data.message)).toMatch(/1420/);
      expect(String(res.data.message)).toMatch(/ambiguo tra film e serie/);
      expect(String(res.data.message)).toMatch(/serve il medium/);
      expect(env.emitted).toHaveLength(0);
    } finally {
      env.sqlite.close();
    }
  });

  test("proponi_modifica (crea) con semi [{ tmdbId, medium }] costruisce la card col titolo giusto", async () => {
    const env = createEnv();
    try {
      const res = await env.run("proponi_modifica", {
        tipo: "crea",
        nome: "Serie TV",
        semi: [{ tmdbId: 1420, medium: "series" }],
      });
      expect(res.data.status).toBe("pending_user_confirmation");
      expect(env.emitted).toHaveLength(1);
      expect(env.emitted[0]!.actionType).toBe(FILM_PROPOSAL_ACTION_TYPE);
      const payload = env.emitted[0]!.payload as FilmProposalPayload;
      expect(Value.Check(FilmProposalPayloadSchema, payload)).toBe(true);
      expect(payload.semi).toEqual([
        {
          tmdbId: 1420,
          medium: "series",
          titolo: "New Girl",
          anno: "2011-2018",
          poster: "https://img.test/new-girl.jpg",
        },
      ]);
    } finally {
      env.sqlite.close();
    }
  });

  test("proponi_modifica su riga viva usa il medium della riga (serie) e non il film omonimo", async () => {
    const env = createEnv({
      righe: [
        {
          rowId: "r_serie1",
          nome: "Sitcom",
          ordine: 1,
          origine: "agente",
          stato: "accesa",
          medium: "series",
          semi: [1420],
          titoli: [],
        },
      ],
    });
    try {
      const res = await env.run("proponi_modifica", {
        tipo: "rinomina",
        rowId: "r_serie1",
        nome: "Sitcom cult",
      });
      expect(res.data.status).toBe("pending_user_confirmation");
      const payload = env.emitted[0]!.payload as FilmProposalPayload;
      expect(payload.semi[0]).toMatchObject({
        tmdbId: 1420,
        medium: "series",
        titolo: "New Girl",
      });
    } finally {
      env.sqlite.close();
    }
  });

  test("proponi_voti: 324502 senza riscontro viene rifiutato, 1420 risolve la serie", async () => {
    const withAmbiguous = createEnv({
      seeds: [
        {
          tmdbId: 324502,
          titolo: "Serie sconosciuta",
          tipo: "watched",
          at: "2026-12-20T10:00:00.000Z",
        },
      ],
    });
    try {
      const res = await withAmbiguous.run("proponi_voti", {});
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe("medium_ambiguo");
      expect(String(res.data.message)).toMatch(/324502/);
      expect(withAmbiguous.emitted).toHaveLength(0);
    } finally {
      withAmbiguous.sqlite.close();
    }

    const env = createEnv({
      seeds: [
        { tmdbId: 1420, titolo: "New Girl", tipo: "watched", at: "2026-12-20T10:00:00.000Z" },
        { tmdbId: 295778, titolo: "Scrubs", tipo: "watched", at: "2026-12-19T10:00:00.000Z" },
      ],
    });
    try {
      const res = await env.run("proponi_voti", {});
      expect(res.data.status).toBe("pending_user_confirmation");
      const payload = env.emitted[0]!.payload as FilmVotesPayload;
      expect(Value.Check(FilmVotesPayloadSchema, payload)).toBe(true);
      expect(payload.items).toEqual([
        {
          tmdbId: 1420,
          medium: "series",
          titolo: "New Girl",
          anno: "2011-2018",
          poster: "https://img.test/new-girl.jpg",
          choice: "salta",
        },
        {
          tmdbId: 295778,
          medium: "series",
          titolo: "Scrubs",
          anno: "2001-2010",
          poster: "https://img.test/scrubs.jpg",
          choice: "salta",
        },
      ]);
    } finally {
      env.sqlite.close();
    }
  });

  test("proponi_voti con medium esplicito non fa la verifica incrociata", async () => {
    const env = createEnv({
      seeds: [
        // Il titolo del seme non combacia con nessuno dei due medium: con medium esplicito va bene.
        { tmdbId: 1420, titolo: "titolo italiano", tipo: "watched", at: "2026-12-20T10:00:00Z" },
      ],
    });
    try {
      const res = await env.run("proponi_voti", { medium: "movie" });
      expect(res.data.status).toBe("pending_user_confirmation");
      const payload = env.emitted[0]!.payload as FilmVotesPayload;
      expect(payload.items[0]).toMatchObject({
        tmdbId: 1420,
        medium: "movie",
        titolo: "Breakfast on Pluto",
        poster: "https://img.test/breakfast-on-pluto.jpg",
      });
    } finally {
      env.sqlite.close();
    }
  });

  test("segna_gusto rifiuta 1420 senza medium e lo scrive col medium esplicito", async () => {
    const ambiguous = createEnv();
    try {
      const res = await ambiguous.run("segna_gusto", { tmdbId: 1420, tipo: "loved" });
      expect(res.data.status).toBe("error");
      expect(res.data.code).toBe("medium_ambiguo");
      expect(
        ambiguous.calls.some((c) => c.method === "POST" && c.path.includes("/signals")),
      ).toBe(false);
    } finally {
      ambiguous.sqlite.close();
    }

    const explicit = createEnv();
    try {
      const res = await explicit.run("segna_gusto", {
        tmdbId: 1420,
        tipo: "loved",
        medium: "series",
      });
      expect(res.data.source).toBe("agent");
      const posts = explicit.calls.filter(
        (c) => c.method === "POST" && c.path === "/api/agent/v1/signals",
      );
      expect(posts).toHaveLength(1);
      // Con il medium esplicito non serve nessuna lettura delle schede.
      expect(explicit.calls.some((c) => c.path.includes("/meta/"))).toBe(false);
    } finally {
      explicit.sqlite.close();
    }
  });

  test("dettaglio_titolo: 1420 senza medium è ambiguo, con medium series legge New Girl", async () => {
    const env = createEnv();
    try {
      const ambiguous = await env.run("dettaglio_titolo", { tmdbId: 1420 });
      expect(ambiguous.data.status).toBe("error");
      expect(ambiguous.data.code).toBe("medium_ambiguo");

      const ok = await env.run("dettaglio_titolo", { tmdbId: 1420, medium: "series" });
      expect(ok.data.titolo).toBe("New Girl");
      expect(ok.data.medium).toBe("series");

      // 603 esiste solo come film: si risolve anche senza medium esplicito.
      const single = await env.run("dettaglio_titolo", { tmdbId: 603 });
      expect(single.data.titolo).toBe("Matrix");
      expect(single.data.medium).toBe("movie");
    } finally {
      env.sqlite.close();
    }
  });
});

describe("ticket 05 — retrocompatibilità dei payload senza medium e prompt", () => {
  test("payload vecchi di film.voti e film.proposta senza medium restano validi", () => {
    const oldVotes: FilmVotesPayload = {
      title: "Vota 1 titolo visto",
      items: [
        {
          tmdbId: 1420,
          titolo: "How I Met Your Mother",
          anno: "2005",
          poster: null,
          choice: "salta",
        },
      ],
    };
    expect(Value.Check(FilmVotesPayloadSchema, oldVotes)).toBe(true);

    const oldProposal: FilmProposalPayload = {
      title: 'Nuova riga "Classici"',
      tipo: "crea",
      nome: "Classici",
      semi: [{ tmdbId: 603, titolo: "Matrix", anno: "1999", poster: null }],
    };
    expect(Value.Check(FilmProposalPayloadSchema, oldProposal)).toBe(true);
  });

  test("il prompt impone il medium esplicito e vieta di insistere dopo medium_ambiguo", () => {
    expect(YACA_SYSTEM_PROMPT).toMatch(/medium esplicito/i);
    expect(YACA_SYSTEM_PROMPT).toContain("medium_ambiguo");
    expect(YACA_SYSTEM_PROMPT).toMatch(/non insistere/i);
  });

  /**
   * Contratto medium-esplicito di YACA: i semi hanno `medium`/`chiave`, le righe
   * `semiChiavi`, e le operazioni della cura accettano chiavi tipizzate `movie:<id>` /
   * `tv:<id>`. Il prompt lo dice e gli schemi dei tool le accettano (forma stretta di YACA).
   */
  test("gli schemi dei tool accettano chiavi tipizzate (movie:<id> | tv:<id>) e rifiutano le forme malformate", () => {
    const env = createEnv();
    try {
      const scriviCura = env.byName.get("scrivi_cura")!;
      expect(
        Value.Check(scriviCura.parameters, {
          operazioni: [
            { op: "riga.aggiungi", rowId: "r_a1", nome: "Sitcom", semi: ["tv:1420", "movie:603"] },
            { op: "riga.separa", rowId: "r_a1", nome: "New Girl", semi: ["tv:1420"] },
            { op: "riga.sposta", seme: "tv:1420", da: "r_a1", a: "r_a2" },
          ],
        }),
      ).toBe(true);
      expect(
        Value.Check(scriviCura.parameters, {
          operazioni: [{ op: "riga.aggiungi", nome: "Rotta", semi: ["TV:1420"] }],
        }),
      ).toBe(false);

      const proponiModifica = env.byName.get("proponi_modifica")!;
      expect(
        Value.Check(proponiModifica.parameters, {
          tipo: "crea",
          nome: "Sitcom",
          semi: ["tv:1420", { tmdbId: 603, medium: "movie" }, 1399],
        }),
      ).toBe(true);

      const segnaGusto = env.byName.get("segna_gusto")!;
      expect(
        Value.Check(segnaGusto.parameters, { tmdbId: "tv:1420", tipo: "loved" }),
      ).toBe(true);
    } finally {
      env.sqlite.close();
    }
  });

  test("il prompt spiega semi con medium/chiave, righe con semiChiavi e chiavi tipizzate in segnali e cure", () => {
    expect(YACA_SYSTEM_PROMPT).toContain("semiChiavi");
    expect(YACA_SYSTEM_PROMPT).toContain("chiave");
    expect(YACA_SYSTEM_PROMPT).toContain("tv:1420");
    expect(YACA_SYSTEM_PROMPT).toMatch(/chiave tipizzata/i);
  });
});
