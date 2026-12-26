import path from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import Value from "typebox/value";
import * as coreSchema from "@core/db/schema";
import type { PendingAction } from "@fuegolab/shared/hitl";
import type { ToolContext } from "@core/registry/types";
import {
  FILM_TOOL_LABELS,
  FILM_VOTES_ACTION_TYPE,
  YACA_COMMANDS,
  YACA_TOOL_DESCRIPTION,
  YACA_TOOL_LABEL,
  YACA_TOOL_NAME,
  createTools,
  createYacaClient,
  createYacaCommands,
  parseYacaCommandLine,
  tokenizeCommandLine,
} from "../index";

const CORE_MIGRATIONS_DIR = path.resolve(
  import.meta.dir,
  "../../../../server/drizzle",
);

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

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    userId: "user-cli-1",
    instanceId: "inst-film-cli",
    chatInstanceId: "inst-film-cli",
    authorId: "user-cli-1",
    appId: "film",
    agentId: "yaca",
    chatId: "chat-cli-1",
    turnId: "turn-cli-1",
    emitHitlProposed: () => {},
    ...overrides,
  };
}

function makeDb() {
  const sqlite = new Database(":memory:");
  const db = drizzle(sqlite, { schema: coreSchema });
  migrate(db, { migrationsFolder: CORE_MIGRATIONS_DIR });
  return { sqlite, db };
}

function makeCliHarness(options: {
  handler?: (call: RecordedCall) => Response | Promise<Response>;
  ctx?: Partial<ToolContext>;
  database?: ReturnType<typeof makeDb>["db"];
} = {}) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const parsed = new URL(url);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const call: RecordedCall = {
      path: `${parsed.pathname}${parsed.search}`,
      method: init?.method ?? "GET",
      body,
    };
    calls.push(call);
    if (options.handler) return options.handler(call);
    return jsonResponse({});
  }) as unknown as typeof fetch;

  const yaca = createYacaClient({
    baseUrl: "https://yaca.test",
    timeoutMs: 200,
    fetchImpl,
    getSecret: () => "tok-cli-test",
  });

  const ctx = makeCtx(options.ctx);
  const tools = createTools(ctx, {
    yaca,
    compileRetryDelaysMs: [0, 0],
    ...(options.database ? { database: options.database } : {}),
  });
  expect(tools).toHaveLength(1);
  const yacaTool = tools[0]!;
  expect(yacaTool.name).toBe(YACA_TOOL_NAME);

  const runCli = async (command: string, params?: Record<string, unknown>) => {
    const input = params !== undefined ? { command, params } : { command };
    const raw = await yacaTool.execute("call-cli", input, undefined, undefined, {} as any);
    const text = (raw.content[0] as { type: "text"; text: string }).text;
    return {
      raw,
      text,
      data: JSON.parse(text) as Record<string, unknown>,
    };
  };

  return { yaca, yacaTool, calls, runCli, ctx };
}

describe("yaca CLI — superficie del tool unico", () => {
  test("createTools restituisce solo il tool yaca con descrizione breve e schema minimo", () => {
    const h = makeCliHarness();
    expect(h.yacaTool.name).toBe("yaca");
    expect(h.yacaTool.label).toBe(YACA_TOOL_LABEL);
    expect(h.yacaTool.description).toBe(YACA_TOOL_DESCRIPTION);
    expect(h.yacaTool.description.length).toBeLessThanOrEqual(500);
    // La descrizione del tool non deve contenere i muri di testo delle 58 descrizioni interne.
    expect(h.yacaTool.description).not.toContain("/api/agent/v1/");
    expect(h.yacaTool.description).not.toContain("override_item_libreria");
    expect(h.yacaTool.description).not.toContain("gestisci_addon_stremio");

    expect(Value.Check(h.yacaTool.parameters, { command: "stato" })).toBe(true);
    expect(
      Value.Check(h.yacaTool.parameters, {
        command: "modifica_cura",
        params: { aggiungiRiga: { nome: "Sci-fi", semi: [603] } },
      }),
    ).toBe(true);
    expect(Value.Check(h.yacaTool.parameters, { command: "" })).toBe(false);
    expect(Value.Check(h.yacaTool.parameters, { command: "stato", extra: true })).toBe(false);
    expect(Value.Check(h.yacaTool.parameters, { command: "stato", params: [1, 2] })).toBe(false);
  });

  test("il registro copre esattamente tutti i comandi dichiarati in FILM_TOOL_LABELS", () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      getSecret: () => "tok",
    });
    const commands = createYacaCommands(makeCtx(), { yaca });
    expect(commands.map((c) => c.name)).toEqual([...YACA_COMMANDS]);
    expect(new Set(commands.map((c) => c.name))).toEqual(new Set(Object.keys(FILM_TOOL_LABELS)));
    expect(YACA_COMMANDS.length).toBe(58);
  });
});

describe("yaca CLI — tokenizzazione e parser", () => {
  test("tokenizeCommandLine gestisce apici singoli, doppi, escape e concatenazione", () => {
    expect(tokenizeCommandLine('cerca --tipo titolo --q "dune part two"')).toEqual({
      ok: true,
      tokens: ["cerca", "--tipo", "titolo", "--q", "dune part two"],
    });
    expect(tokenizeCommandLine(`modifica_cura --json='{"aggiungiRiga":{"nome":"A"}}'`)).toEqual({
      ok: true,
      tokens: ["modifica_cura", '--json={"aggiungiRiga":{"nome":"A"}}'],
    });
    expect(tokenizeCommandLine(`cerca --q "l\\"uomo di \\\\latta"`)).toEqual({
      ok: true,
      tokens: ["cerca", "--q", 'l"uomo di \\latta'],
    });
    expect(tokenizeCommandLine(`cerca --q dune\\ 2`)).toEqual({
      ok: true,
      tokens: ["cerca", "--q", "dune 2"],
    });
    expect(tokenizeCommandLine(`cerca --q 'unclosed`)).toMatchObject({ ok: false });
    expect(tokenizeCommandLine(`cerca --q "unclosed`)).toMatchObject({ ok: false });
    expect(tokenizeCommandLine(`cerca --q trailing\\`)).toMatchObject({ ok: false });
  });

  test("converte tipi dallo schema, gestisce flag booleani, alias kebab-case, null, array/object JSON e stringhe numeriche", () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      getSecret: () => "tok",
    });
    const commands = createYacaCommands(makeCtx(), { yaca });
    const byName = new Map(commands.map((c) => [c.name, c]));

    // Stringa numerica resta stringa (non viene convertita in number)
    const searchParsed = parseYacaCommandLine(
      { command: 'cerca --tipo titolo --q 1984 --limit=5 --medium movie' },
      byName,
    );
    expect(searchParsed.kind).toBe("exec");
    if (searchParsed.kind === "exec") {
      expect(searchParsed.params).toEqual({
        tipo: "titolo",
        q: "1984",
        limit: 5,
        medium: "movie",
      });
    }

    // Booleano nudo, booleano esplicito false, intero, alias kebab-case
    const rowsParsed = parseYacaCommandLine(
      { command: "righe --dettagli-semi --titoli-max 10" },
      byName,
    );
    expect(rowsParsed.kind).toBe("exec");
    if (rowsParsed.kind === "exec") {
      expect(rowsParsed.params).toEqual({
        dettagliSemi: true,
        titoliMax: 10,
      });
    }

    const rowsFalse = parseYacaCommandLine(
      { command: "righe --dettagliSemi=false" },
      byName,
    );
    expect(rowsFalse.kind).toBe("exec");
    if (rowsFalse.kind === "exec") {
      expect(rowsFalse.params).toEqual({ dettagliSemi: false });
    }

    // anyOf integer | string: numero puro -> integer, chiave tipizzata -> string
    const signalInt = parseYacaCommandLine(
      { command: "segna_gusto --tmdbId 603 --tipo loved" },
      byName,
    );
    expect(signalInt.kind).toBe("exec");
    if (signalInt.kind === "exec") {
      expect(signalInt.params.tmdbId).toBe(603);
    }

    const signalKey = parseYacaCommandLine(
      { command: "segna_gusto --tmdbId movie:603 --tipo loved" },
      byName,
    );
    expect(signalKey.kind).toBe("exec");
    if (signalKey.kind === "exec") {
      expect(signalKey.params.tmdbId).toBe("movie:603");
    }

    // Array JSON
    const explainParsed = parseYacaCommandLine(
      { command: "spiega --tmdbId 27205 --semi '[603, 1399]'" },
      byName,
    );
    expect(explainParsed.kind).toBe("exec");
    if (explainParsed.kind === "exec") {
      expect(explainParsed.params).toEqual({ tmdbId: 27205, semi: [603, 1399] });
    }

    // string | null
    const overrideNull = parseYacaCommandLine(
      { command: "collega_profilo_stremio --profileId p_1 --stremioProfiloId null" },
      byName,
    );
    expect(overrideNull.kind).toBe("exec");
    if (overrideNull.kind === "exec") {
      expect(overrideNull.params).toEqual({
        profileId: "p_1",
        stremioProfiloId: null,
      });
    }
  });

  test("rispetta la precedenza esplicita: params > --json > flag", () => {
    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      getSecret: () => "tok",
    });
    const byName = new Map(createYacaCommands(makeCtx(), { yaca }).map((c) => [c.name, c]));

    const parsed = parseYacaCommandLine(
      {
        command: `cerca --tipo genere --q "da-flag" --limit 3 --json '{"q":"da-json","medium":"movie","limit":7}'`,
        params: { q: "da-params" },
      },
      byName,
    );
    expect(parsed.kind).toBe("exec");
    if (parsed.kind === "exec") {
      expect(parsed.params).toEqual({
        tipo: "genere",
        q: "da-params",
        limit: 7,
        medium: "movie",
      });
    }
  });

  test("restituisce errori chiari senza chiamare YACA per flag sconosciuti, JSON invalido, tipo errato, comando sconosciuto e validazione schema", async () => {
    const h = makeCliHarness();

    // Flag sconosciuto con hint e lista flag validi
    const unknownFlag = await h.runCli("righe --foo bar");
    expect(unknownFlag.data.status).toBe("error");
    expect(unknownFlag.data.code).toBe("invalid_params");
    expect(String(unknownFlag.data.hint)).toContain("yaca help righe");
    expect(String(unknownFlag.data.hint)).toContain("--titoliMax");

    // JSON invalido in --json
    const badJson = await h.runCli("cerca --json '{rotta'");
    expect(badJson.data.status).toBe("error");
    expect(badJson.data.code).toBe("invalid_params");
    expect(String(badJson.data.message)).toMatch(/JSON non valido/i);

    // --json array invece di oggetto
    const arrayJson = await h.runCli("cerca --json '[1,2]'");
    expect(arrayJson.data.status).toBe("error");
    expect(arrayJson.data.code).toBe("invalid_params");

    // Booleano invalido
    const badBool = await h.runCli("righe --dettagliSemi forse");
    expect(badBool.data.status).toBe("error");
    expect(badBool.data.code).toBe("invalid_params");

    // Array JSON invalido
    const badArray = await h.runCli("spiega --tmdbId 603 --semi '[nonjson]'");
    expect(badArray.data.status).toBe("error");
    expect(badArray.data.code).toBe("invalid_params");

    // Valore mancante dopo flag non booleano
    const missingVal = await h.runCli("cerca --tipo");
    expect(missingVal.data.status).toBe("error");
    expect(missingVal.data.code).toBe("invalid_params");

    // Argomento posizionale inatteso
    const posArg = await h.runCli("stato extra");
    expect(posArg.data.status).toBe("error");
    expect(posArg.data.code).toBe("invalid_params");

    // Validazione schema: campo obbligatorio mancante
    const missingReq = await h.runCli("cerca --tipo titolo");
    expect(missingReq.data.status).toBe("error");
    expect(missingReq.data.code).toBe("invalid_params");
    expect(String(missingReq.data.hint)).toContain("yaca help cerca");

    // Validazione schema: valore enum non ammesso
    const badEnum = await h.runCli("aggiungi_watchlist --tmdbId 603 --tipo library");
    expect(badEnum.data.status).toBe("error");
    expect(badEnum.data.code).toBe("invalid_params");

    // Validazione schema: intero fuori range
    const outOfRange = await h.runCli("righe --titoliMax 999");
    expect(outOfRange.data.status).toBe("error");
    expect(outOfRange.data.code).toBe("invalid_params");

    // Comando sconosciuto con suggerimento
    const unknownCmd = await h.runCli("stat");
    expect(unknownCmd.data.status).toBe("error");
    expect(unknownCmd.data.code).toBe("comando_sconosciuto");
    expect(unknownCmd.data.suggerimenti as string[]).toContain("stato");
    expect(String(unknownCmd.data.hint)).toContain("yaca help");

    // Nessuna chiamata HTTP deve essere partita
    expect(h.calls).toHaveLength(0);
  });
});

describe("yaca CLI — help generato dal registro", () => {
  test("help, --help, -h e command vuoto elencano tutti i 58 comandi in modo compatto", async () => {
    const h = makeCliHarness();
    for (const cmd of ["help", "--help", "-h", "   "]) {
      const res = await h.runCli(cmd);
      expect(res.data.status).toBe("ok");
      expect(res.data.totaleComandi).toBe(YACA_COMMANDS.length);
      expect(res.data.precedenza).toBe("params > --json > flag");

      const gruppi = res.data.gruppi as Record<string, string[]>;
      const allLines = Object.values(gruppi).flat();
      expect(allLines).toHaveLength(YACA_COMMANDS.length);
      for (const name of YACA_COMMANDS) {
        expect(allLines.some((line) => line.startsWith(`${name}: `))).toBe(true);
      }
      // Ogni voce resta sintetica (1 riga, nessun muro di testo).
      for (const line of allLines) {
        expect(line).not.toContain("\n");
        expect(line.length).toBeLessThanOrEqual(160);
      }
    }
    expect(h.calls).toHaveLength(0);
  });

  test("help <comando> e <comando> --help espongono descrizione, parametri, tipi, obbligatorietà ed esempio", async () => {
    const h = makeCliHarness();
    const res1 = await h.runCli("help righe");
    const res2 = await h.runCli("righe --help");
    expect(res1.data).toEqual(res2.data);
    expect(res1.data.status).toBe("ok");
    expect(res1.data.comando).toBe("righe");
    expect(res1.data.label).toBe(FILM_TOOL_LABELS.righe);
    expect(String(res1.data.esempio)).toContain("yaca righe");

    const parametri = res1.data.parametri as Array<Record<string, unknown>>;
    const dettagliSemi = parametri.find((p) => p.nome === "dettagliSemi");
    expect(dettagliSemi).toMatchObject({
      nome: "dettagliSemi",
      flag: "--dettagliSemi",
      alias: "--dettagli-semi",
      tipo: "boolean",
      obbligatorio: false,
    });

    const missing = await h.runCli("help comando_che_non_esiste");
    expect(missing.data.status).toBe("error");
    expect(missing.data.code).toBe("comando_sconosciuto");
    expect(h.calls).toHaveLength(0);
  });
});

describe("yaca CLI — esecuzione reale end-to-end", () => {
  test("stato, righe --dettagli-semi, cerca con virgolette e anteprima --id", async () => {
    const h = makeCliHarness({
      handler: (call) => {
        if (call.path === "/api/agent/v1/state") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
            semi: { totale: 2, loved: 1, liked: 1, watched: 0, libreria: 0 },
            righe: [],
            cura: { versione: 1, operazioni: 0 },
            segnaliDopo: 0,
          });
        }
        if (call.path === "/api/agent/v1/seeds") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            semi: [
              { tmdbId: 603, medium: "movie", chiave: "movie:603", titolo: "Matrix", tipo: "loved" },
            ],
          });
        }
        if (call.path.startsWith("/api/agent/v1/rows")) {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            righe: [
              {
                rowId: "r_1",
                nome: "Sci-fi",
                ordine: 1,
                origine: "agente",
                stato: "accesa",
                semi: [603],
                semiChiavi: ["movie:603"],
                semiDettagli: [{ chiave: "movie:603", titolo: "Matrix", medium: "movie" }],
                titoli: [
                  { key: "movie:603", tmdbId: 603, medium: "movie", punteggio: 0.9 },
                  { key: "movie:604", tmdbId: 604, medium: "movie", punteggio: 0.8 },
                  { key: "movie:605", tmdbId: 605, medium: "movie", punteggio: 0.7 },
                ],
              },
            ],
          });
        }
        if (call.path.startsWith("/api/ricerca")) {
          return jsonResponse({
            results: [{ id: "tmdb:438631", type: "movie", name: "Dune", releaseInfo: "2021" }],
            motivi: ["locale"],
          });
        }
        if (call.path === "/api/configurazione/anteprima") {
          return jsonResponse({
            name: "Preset Thriller",
            type: "movie",
            cards: [{ id: "tt100", titolo: "Heat", type: "movie" }],
            total: 1,
          });
        }
        return jsonResponse({});
      },
    });

    const statoRes = await h.runCli("stato");
    expect(statoRes.data.profilo).toMatchObject({ id: "p_gen", nome: "Generale" });

    const righeRes = await h.runCli("righe --dettagli-semi --titoli-max 2");
    const row = (righeRes.data.righe as Array<Record<string, unknown>>)[0]!;
    expect(row.totaleTitoli).toBe(3);
    expect(row.titoliTroncati).toBe(true);
    expect((row.titoli as unknown[]).length).toBe(2);
    expect(row.semiDettagli).toBeDefined();

    const cercaRes = await h.runCli('cerca --tipo titolo --q "dune" --medium movie');
    expect(cercaRes.data.totale).toBe(1);
    expect((cercaRes.data.results as Array<Record<string, unknown>>)[0]).toMatchObject({
      chiave: "movie:438631",
      medium: "movie",
      titolo: "Dune",
    });
    expect(h.calls.some((c) => c.path.includes("q=dune") && c.path.includes("medium=movie"))).toBe(
      true,
    );

    const anteprimaRes = await h.runCli("anteprima --id yaca_preset_thriller");
    expect(anteprimaRes.data.total).toBe(1);
    expect(h.calls.some((c) => c.path === "/api/configurazione/anteprima")).toBe(true);
  });

  test("modifica_cura con params annidato invia PUT /cure e POST /compile", async () => {
    const h = makeCliHarness({
      handler: (call) => {
        if (call.method === "GET" && call.path === "/api/agent/v1/cure") {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            profileId: "p_gen",
            versione: 2,
            operazioni: [],
          });
        }
        if (call.method === "PUT" && call.path === "/api/agent/v1/cure") {
          const body = call.body as { operazioni: unknown[] };
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            profileId: "p_gen",
            versione: 3,
            operazioni: body.operazioni,
          });
        }
        if (call.method === "POST" && call.path.startsWith("/api/agent/v1/compile")) {
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1", istantanea: "ist_new" },
            righe: 1,
            durataMs: 120,
          });
        }
        return jsonResponse({});
      },
    });

    const res = await h.runCli("modifica_cura", {
      aggiungiRiga: { nome: "Sci-fi", semi: [603] },
    });
    expect(res.data.status).toBe("ok");
    expect(res.data.curaVersione).toBe(3);
    expect(h.calls.some((c) => c.method === "PUT" && c.path === "/api/agent/v1/cure")).toBe(true);
    expect(h.calls.some((c) => c.method === "POST" && c.path.startsWith("/api/agent/v1/compile"))).toBe(
      true,
    );
  });

  test("proponi_voti tramite yaca emette invariata la card HITL film.voti", async () => {
    const { db, sqlite } = makeDb();
    try {
      const emitted: PendingAction[] = [];
      const h = makeCliHarness({
        database: db,
        ctx: { emitHitlProposed: (action) => emitted.push(action) },
        handler: (call) => {
          if (call.path === "/api/agent/v1/seeds") {
            return jsonResponse({
              versioni: { artefatto: "a1", ricetta: "r1" },
              semi: [
                {
                  tmdbId: 603,
                  medium: "movie",
                  chiave: "movie:603",
                  titolo: "Matrix",
                  tipo: "watched",
                  sorgente: "stremio",
                  at: "2026-12-20T20:00:00.000Z",
                },
              ],
            });
          }
          if (call.path === "/api/agent/v1/state") {
            return jsonResponse({
              versioni: { artefatto: "a1", ricetta: "r1" },
              profilo: { id: "p_gen", nome: "Generale", tipo: "generale", attivo: true },
              semi: { totale: 1, loved: 0, liked: 0, watched: 1, libreria: 0 },
              righe: [],
              cura: { versione: 1, operazioni: 0 },
              segnaliDopo: 0,
            });
          }
          return jsonResponse({});
        },
      });

      const res = await h.runCli("proponi_voti --quanti 3");
      expect(res.data.status).toBe("pending_user_confirmation");
      expect(emitted).toHaveLength(1);
      expect(emitted[0]!.actionType).toBe(FILM_VOTES_ACTION_TYPE);
      expect(emitted[0]!.payload).toMatchObject({
        items: [
          {
            tmdbId: 603,
            medium: "movie",
            titolo: "Matrix",
            choice: "salta",
          },
        ],
      });
    } finally {
      sqlite.close();
    }
  });

  test("errori YACA propagati identici attraverso il dispatcher yaca", async () => {
    const h = makeCliHarness({
      handler: () =>
        jsonResponse({ error: { code: "non_trovato", message: "Profilo inesistente" } }, 404),
    });

    const res = await h.runCli("stato --profileId p_missing");
    expect(res.data).toEqual({
      status: "error",
      code: "non_trovato",
      httpStatus: 404,
      message: "Profilo inesistente",
      hint: "Profilo, riga o risorsa inesistente su YACA.",
    });
  });
});
