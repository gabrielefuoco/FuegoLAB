import { describe, expect, test } from "bun:test";
import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import { YACA_SYSTEM_PROMPT, createYacaClient } from "../index";
import { createToolsViaYaca as createTools } from "./yacaToolHarness";

/**
 * Ticket 09 (film-v5) — Adozione YACA v5 (B):
 * - `override_item_libreria` e `rimuovi_item_libreria`
 * - `libreria` espone `override { da, a, motivo, il }`
 * - `stato` aggiunge `libreriaSospette: { totale, esempi }` da `/state.risoluzioniSospette`
 * - `righe` con `dettagliSemi: true` usa `titoliDettagli` / `titoliTotale` / `anime`
 * - `analizza_home` controlla anche i `titoliDettagli` serviti per `violazioniVincolo`
 * - `anteprima` / card include `anime` quando presente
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

interface HarnessOptions {
  state?: Record<string, unknown>;
  seeds?: Record<string, unknown>;
  rows?: Record<string, unknown>;
  library?: unknown[];
  preview?: Record<string, unknown>;
  batchDetails?: Record<string, unknown>;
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

    if (parsed.pathname === "/api/agent/v1/state") {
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
    if (parsed.pathname === "/api/agent/v1/seeds") {
      return jsonResponse(
        options.seeds ?? {
          versioni: { artefatto: "a1", ricetta: "r1" },
          semi: [],
          ignorati: [],
        },
      );
    }
    if (parsed.pathname === "/api/agent/v1/rows") {
      return jsonResponse(
        options.rows ?? {
          versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
          righe: [],
        },
      );
    }
    if (parsed.pathname === "/api/agent/v1/semi/dettagli" && call.method === "POST") {
      const chiavi = Array.isArray((call.body as { chiavi?: unknown })?.chiavi)
        ? (call.body as { chiavi: string[] }).chiavi
        : [];
      const dettagli = chiavi
        .map((chiave) => options.batchDetails?.[chiave] ?? null)
        .filter((item): item is NonNullable<typeof item> => item !== null);
      return jsonResponse({ dettagli });
    }
    if (parsed.pathname === "/api/profilo/libreria" && call.method === "GET") {
      return jsonResponse(options.library ?? []);
    }
    if (
      /^\/api\/profilo\/libreria\/[^/]+\/override$/.test(parsed.pathname) &&
      call.method === "POST"
    ) {
      const body = (call.body ?? {}) as Record<string, unknown>;
      const rawId = decodeURIComponent(parsed.pathname.split("/")[4] ?? "");
      return jsonResponse({
        success: true,
        profileId: (body.profileId as string | undefined) ?? "p_gen",
        da: rawId,
        a:
          (body.a as string | undefined) ??
          `${body.medium === "series" || body.medium === "tv" ? "tv" : "movie"}:${body.tmdbId ?? 12477}`,
        motivo: (body.motivo as string | undefined) ?? null,
        il: "2026-12-25T15:00:00.000Z",
      });
    }
    if (/^\/api\/profilo\/libreria\/[^/]+$/.test(parsed.pathname) && call.method === "DELETE") {
      const rawId = decodeURIComponent(parsed.pathname.split("/")[4] ?? "");
      return jsonResponse({
        success: true,
        chiave: rawId.includes(":") ? rawId : undefined,
      });
    }
    if (parsed.pathname === "/api/configurazione/anteprima" && call.method === "POST") {
      return jsonResponse(
        options.preview ?? {
          id: "yaca_test",
          type: "movie",
          total: 2,
          diagnosi: { candidati: 2, entrati: 2, tagliati: {} },
          cards: [
            {
              id: "tmdb:129",
              titolo: "La città incantata",
              anno: "2001",
              poster: "/poster.jpg",
              type: "movie",
              anime: true,
            },
            {
              id: "tmdb:603",
              titolo: "Matrix",
              anno: "1999",
              poster: "/matrix.jpg",
              type: "movie",
              anime: false,
            },
          ],
        },
      );
    }
    return jsonResponse({ error: { code: "non_trovato", message: "Non trovato" } }, 404);
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    fetchImpl,
    getSecret: () => "tok-v5",
  });
  const tools = createTools(makeCtx(), { yaca });
  const byName = new Map<string, CustomToolDefinition>(tools.map((t) => [t.name, t]));

  const run = async (name: string, params: Record<string, unknown> = {}) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`Tool mancante: ${name}`);
    const result = await tool.execute(`call-${name}`, params, undefined, undefined, {} as any);
    return JSON.parse((result.content[0] as { type: "text"; text: string }).text) as Record<
      string,
      any
    >;
  };

  return { calls, yaca, run };
}

describe("ticket 09 (v5) — override_item_libreria e rimuovi_item_libreria", () => {
  test("override_item_libreria chiama POST /api/profilo/libreria/:itemId/override con chiave o itemId", async () => {
    const h = createHarness();

    const r1 = await h.run("override_item_libreria", {
      chiave: "tv:12477",
      medium: "movie",
      tmdbId: 12477,
      motivo: "è il film La tomba delle lucciole",
      profileId: "p_gen",
    });
    expect(r1).toMatchObject({
      success: true,
      da: "tv:12477",
      a: "movie:12477",
      motivo: "è il film La tomba delle lucciole",
    });

    const r2 = await h.run("override_item_libreria", {
      itemId: "tmdb:movie:671",
      a: "movie:671",
    });
    expect(r2).toMatchObject({
      success: true,
      da: "tmdb:movie:671",
      a: "movie:671",
    });

    const overrideCalls = h.calls.filter((c) => c.path.endsWith("/override"));
    expect(overrideCalls).toHaveLength(2);
    expect(overrideCalls[0]).toEqual({
      path: "/api/profilo/libreria/tv%3A12477/override",
      method: "POST",
      body: {
        medium: "movie",
        tmdbId: 12477,
        motivo: "è il film La tomba delle lucciole",
        profileId: "p_gen",
      },
    });
    expect(overrideCalls[1]).toEqual({
      path: "/api/profilo/libreria/tmdb%3Amovie%3A671/override",
      method: "POST",
      body: { a: "movie:671" },
    });
  });

  test("override_item_libreria rifiuta input mancanti o invalidi senza chiamare YACA", async () => {
    const h = createHarness();

    const missingTarget = await h.run("override_item_libreria", { medium: "movie" });
    expect(missingTarget.status).toBe("error");
    expect(missingTarget.code).toBe("richiesta_non_valida");

    const badKey = await h.run("override_item_libreria", { chiave: "12477", medium: "movie" });
    expect(badKey.status).toBe("error");
    expect(badKey.code).toBe("richiesta_non_valida");

    const badA = await h.run("override_item_libreria", {
      chiave: "tv:12477",
      a: "series:12477",
    });
    expect(badA.status).toBe("error");
    expect(badA.code).toBe("richiesta_non_valida");

    const conflict = await h.run("override_item_libreria", {
      itemId: "tmdb:12477",
      chiave: "tv:12477",
      medium: "movie",
    });
    expect(conflict.status).toBe("error");
    expect(conflict.code).toBe("richiesta_non_valida");

    const missingDest = await h.run("override_item_libreria", { chiave: "tv:12477" });
    expect(missingDest.status).toBe("error");
    expect(missingDest.code).toBe("richiesta_non_valida");

    expect(h.calls).toHaveLength(0);
  });

  test("rimuovi_item_libreria chiama DELETE /api/profilo/libreria/:itemId con chiave o itemId", async () => {
    const h = createHarness();

    const r1 = await h.run("rimuovi_item_libreria", {
      chiave: "movie:1420",
      profileId: "p_gen",
    });
    expect(r1).toEqual({ success: true, chiave: "movie:1420" });

    const r2 = await h.run("rimuovi_item_libreria", {
      itemId: "tt0133093",
    });
    expect(r2).toEqual({ success: true });

    const bad = await h.run("rimuovi_item_libreria", {});
    expect(bad.status).toBe("error");
    expect(bad.code).toBe("richiesta_non_valida");

    expect(h.calls).toEqual([
      {
        path: "/api/profilo/libreria/movie%3A1420?profileId=p_gen",
        method: "DELETE",
        body: undefined,
      },
      {
        path: "/api/profilo/libreria/tt0133093",
        method: "DELETE",
        body: undefined,
      },
    ]);
  });
});

describe("ticket 09 (v5) — libreria.override e stato.libreriaSospette", () => {
  test("libreria espone override { da, a, motivo, il } e risoluzione.override", async () => {
    const h = createHarness({
      library: [
        {
          itemId: "movie:12477",
          rawItemId: "tmdb:12477",
          tmdbId: 12477,
          medium: "movie",
          type: "movie",
          fonte: "stremio",
          name: "La tomba delle lucciole",
          year: "1988",
          risoluzione: { ok: true, override: true },
          override: {
            da: "tv:12477",
            a: "movie:12477",
            motivo: "è il film",
            il: "2026-12-25T12:00:00.000Z",
          },
        },
      ],
    });

    const res = await h.run("libreria");
    expect(res.totale).toBe(1);
    expect(res.titoli[0]).toMatchObject({
      itemId: "movie:12477",
      rawItemId: "tmdb:12477",
      risoluzione: { ok: true, override: true },
      override: {
        da: "tv:12477",
        a: "movie:12477",
        motivo: "è il film",
        il: "2026-12-25T12:00:00.000Z",
      },
    });
    expect(res.risoluzioniSospette).toEqual({ totale: 0, esempi: [] });
  });

  test("stato aggiunge libreriaSospette da /state.risoluzioniSospette e resta tollerante se assente", async () => {
    const hWith = createHarness({
      state: {
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
        semi: { totale: 2, loved: 1, liked: 1, watched: 0, libreria: 0 },
        risoluzioniSospette: [
          {
            itemId: "tv:12477",
            rawItemId: "tmdb:12477",
            titolo: "Fourth Reading",
            motivo: "id-non-risolto",
            chiaveSuggerita: "movie:12477",
            ignorato: false,
          },
          {
            itemId: "tv:295778",
            titolo: "Scrubs",
            motivo: "titolo-ambiguo",
            alternative: [
              { itemId: "tv:295778", tmdbId: 295778, medium: "tv", name: "Scrubs", year: "2026" },
              { itemId: "tv:4556", tmdbId: 4556, medium: "tv", name: "Scrubs", year: "2001" },
            ],
            ignorato: true,
          },
        ],
        righe: [],
        cura: { versione: 1, operazioni: 0, aggiornataIl: null },
        compilata: null,
        segnaliDopo: 0,
      },
    });

    const resWith = await hWith.run("stato");
    expect(resWith.risoluzioniSospette).toBeUndefined();
    expect(resWith.libreriaSospette).toEqual({
      totale: 2,
      perMotivo: {
        "id-non-risolto": 1,
        "titolo-ambiguo": 1,
      },
      esempi: [
        {
          itemId: "tv:12477",
          rawItemId: "tmdb:12477",
          titolo: "Fourth Reading",
          motivo: "id-non-risolto",
          chiaveSuggerita: "movie:12477",
          ignorato: false,
        },
        {
          itemId: "tv:295778",
          titolo: "Scrubs",
          motivo: "titolo-ambiguo",
          ignorato: true,
        },
      ],
    });

    const hWithout = createHarness();
    const resWithout = await hWithout.run("stato");
    expect(resWithout.libreriaSospette).toEqual({ totale: 0, perMotivo: {}, esempi: [] });
  });
});

describe("ticket 09 (v5) — righe con titoliDettagli, analizza_home e card anime", () => {
  test("righe con dettagliSemi: true espone titoliTotale, titoliDettagli e anime (serviti + semi)", async () => {
    const h = createHarness({
      rows: {
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        righe: [
          {
            rowId: "r_mista",
            nome: "Animazione e Sci-fi",
            ordine: 1,
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [603, 129],
            semiChiavi: ["movie:603", "movie:129"],
            semiDettagli: [
              { chiave: "movie:603", tmdbId: 603, medium: "movie", titolo: "Matrix", generi: ["Sci-Fi"], anno: 1999, anime: false },
              { chiave: "movie:129", tmdbId: 129, medium: "movie", titolo: "La città incantata", generi: ["Animazione"], anno: 2001, anime: true },
            ],
            titoli: [
              { key: "movie:863", tmdbId: 863, medium: "movie" },
              { key: "movie:12477", tmdbId: 12477, medium: "movie" },
              { key: "movie:149", tmdbId: 149, medium: "movie" },
            ],
            titoliTotale: 3,
            titoliDettagli: [
              { chiave: "movie:863", tmdbId: 863, medium: "movie", titolo: "Toy Story 2", anno: 1999, generi: ["Animation"], voto: 7.6, anime: false },
              { chiave: "movie:12477", tmdbId: 12477, medium: "movie", titolo: "La tomba delle lucciole", anno: 1988, generi: ["Animation", "Drama"], voto: 8.5, anime: true },
              { chiave: "movie:149", tmdbId: 149, medium: "movie", titolo: "Akira", anno: 1988, generi: ["Animation", "Sci-Fi"], voto: 8.0, anime: true },
            ],
          },
        ],
      },
    });

    const res = await h.run("righe", { dettagliSemi: true, titoliMax: 2 });
    const rowCall = h.calls.find((c) => c.path.startsWith("/api/agent/v1/rows"));
    expect(rowCall?.path).toBe("/api/agent/v1/rows?dettagli=1");

    const riga = res.righe[0];
    expect(riga.titoliTotale).toBe(3);
    expect(riga.titoliDettagli).toHaveLength(2);
    expect(riga.titoliDettagli[1]).toEqual({
      chiave: "movie:12477",
      tmdbId: 12477,
      medium: "movie",
      titolo: "La tomba delle lucciole",
      anno: "1988",
      generi: ["Animation", "Drama"],
      voto: 8.5,
      anime: true,
    });
    // 2 titoli serviti anime + 1 seme anime = 3
    expect(riga.anime).toBe(3);
  });

  test("analizza_home segnala violazioniVincolo su titolo servito (anime) non presente nei semi", async () => {
    const h = createHarness({
      rows: {
        versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_1" },
        righe: [
          {
            rowId: "r_dramma",
            nome: "Drammi intensi",
            ordine: 1,
            origine: "motore",
            stato: "accesa",
            medium: "movie",
            semi: [550],
            semiChiavi: ["movie:550"],
            titoli: [
              { key: "movie:680", tmdbId: 680, medium: "movie" },
              { key: "movie:12477", tmdbId: 12477, medium: "movie" },
              { key: "movie:278", tmdbId: 278, medium: "movie" },
              { key: "movie:238", tmdbId: 238, medium: "movie" },
              { key: "movie:424", tmdbId: 424, medium: "movie" },
            ],
            titoliTotale: 5,
            titoliDettagli: [
              { chiave: "movie:680", tmdbId: 680, medium: "movie", titolo: "Pulp Fiction", anno: 1994, generi: ["Crime"], voto: 8.5, anime: false },
              { chiave: "movie:12477", tmdbId: 12477, medium: "movie", titolo: "La tomba delle lucciole", anno: 1988, generi: ["Animation", "Drama"], voto: 8.5, anime: true },
              { chiave: "movie:278", tmdbId: 278, medium: "movie", titolo: "Le ali della libertà", anno: 1994, generi: ["Drama"], voto: 8.7, anime: false },
              { chiave: "movie:238", tmdbId: 238, medium: "movie", titolo: "Il padrino", anno: 1972, generi: ["Drama"], voto: 8.7, anime: false },
              { chiave: "movie:424", tmdbId: 424, medium: "movie", titolo: "Schindler's List", anno: 1993, generi: ["Drama"], voto: 8.6, anime: false },
            ],
          },
        ],
      },
      seeds: {
        semi: [
          { tmdbId: 550, medium: "movie", chiave: "movie:550", titolo: "Fight Club", tipo: "loved", peso: 4 },
        ],
      },
      batchDetails: {
        "movie:550": {
          chiave: "movie:550",
          tmdbId: 550,
          medium: "movie",
          titolo: "Fight Club",
          generi: ["Drama"],
          anno: 1999,
          voto: 8.4,
          anime: false,
          trovato: true,
        },
      },
    });

    const res = await h.run("analizza_home", { vincoli: ["no anime"] });
    const rowCall = h.calls.find((c) => c.path.startsWith("/api/agent/v1/rows"));
    expect(rowCall?.path).toBe("/api/agent/v1/rows?dettagli=1");

    expect(res.violazioniVincolo).toEqual([
      {
        rowId: "r_dramma",
        nome: "Drammi intensi",
        stato: "accesa",
        titoli: [
          {
            chiave: "movie:12477",
            titolo: "La tomba delle lucciole",
            motivo: "vincolo: no anime",
            sorgente: "servito",
          },
        ],
      },
    ]);
    expect(res.totali.violazioniVincolo).toBe(1);
  });

  test("anteprima e client preservano il campo anime sulle card", async () => {
    const h = createHarness();

    const toolRes = await h.run("anteprima", { id: "yaca_test", type: "movie" });
    expect(toolRes.cards[0].anime).toBe(true);
    expect(toolRes.cards[1].anime).toBe(false);

    const clientRes = await h.yaca.getPreviewForInstance("inst-film-1", {
      id: "yaca_test",
      type: "movie",
    });
    expect(clientRes.cards[0]?.anime).toBe(true);
    expect(clientRes.cards[1]?.anime).toBe(false);
  });

  test("skill aggiornate con libreriaSospette, override/rimozione libreria e titoliDettagli", async () => {
    const { curatelaSkillFiles, libreriaStremioSkillFiles } = await import("../skills");
    const curatela = curatelaSkillFiles()["SKILL.md"]!;
    const lib = libreriaStremioSkillFiles()["SKILL.md"]!;
    expect(curatela).toContain("libreriaSospette");
    expect(lib).toContain("override_item_libreria");
    expect(lib).toContain("rimuovi_item_libreria");
    expect(curatela).toContain("titoliDettagli");
    expect(YACA_SYSTEM_PROMPT).toContain("libreria-stremio");
  });
});
