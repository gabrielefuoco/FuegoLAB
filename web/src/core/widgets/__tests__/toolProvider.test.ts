import { describe, expect, test } from "bun:test";
import type { PluginUiQuery } from "@fuegolab/shared/plugin";
import { buildToolProvider, queryUrl } from "../toolProvider";

/**
 * La mappa `nome query → URL` è l'unica cosa che decide **dove** un widget legge i dati:
 * il modello scrive `Query("library", {})` e non un percorso. Se questa mappa sbaglia, il
 * widget mostra zeri o un 404 silenzioso — quindi si prova senza browser.
 */

const LIBRERIA: PluginUiQuery = {
  name: "library",
  route: "/books",
  description: "La libreria dell'utente",
};

const ALTRA: PluginUiQuery = {
  name: "recent",
  route: "/books/recent",
  description: "Gli ultimi libri",
};

/** Il messaggio di un rifiuto: il tipo di `bun:test` qui non ha `rejects` (no types bun). */
async function messaggioDi(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (errore) {
    return errore instanceof Error ? errore.message : String(errore);
  }
  throw new Error("la promise non è stata rifiutata");
}

function risposta(corpo: unknown, init: ResponseInit = { status: 200 }): Response {
  return new Response(JSON.stringify(corpo), {
    ...init,
    headers: { "content-type": "application/json" },
  });
}

describe("queryUrl", () => {
  test("una rotta già prefissata si usa com'è (books: /books → GET /api/books)", () => {
    expect(queryUrl("/books", {}, { routePrefix: "/books" })).toBe("/api/books");
  });

  test("una rotta relativa riceve il prefisso principale del plugin", () => {
    expect(queryUrl("/recent", {}, { routePrefix: "/studio" })).toBe("/api/studio/recent");
    expect(queryUrl("recent", {}, { routePrefix: ["/studio", "/libri"] })).toBe(
      "/api/studio/recent",
    );
    // Un secondo prefisso resta usabile scrivendolo per intero (fitness: /gym).
    expect(queryUrl("/gym/sessions", {}, { routePrefix: ["/fitness", "/gym"] })).toBe(
      "/api/gym/sessions",
    );
  });

  test("senza routePrefix la rotta è quella che si vede", () => {
    expect(queryUrl("books")).toBe("/api/books");
  });

  test("gli argomenti semplici diventano parametri di query, gli altri no", () => {
    expect(queryUrl("/books", { status: "read", limit: 10, exact: true })).toBe(
      "/api/books?status=read&limit=10&exact=true",
    );
    // Oggetti e array non sono filtri: li valida il server, non il browser.
    expect(queryUrl("/books", { nested: { a: 1 }, list: [1, 2] })).toBe("/api/books");
    expect(queryUrl("/books", { annulla: undefined })).toBe("/api/books");
  });

  test("i valori sono codificati", () => {
    expect(queryUrl("/books", { q: "città invisibili" })).toBe(
      "/api/books?q=citt%C3%A0+invisibili",
    );
  });
});

describe("buildToolProvider", () => {
  test("nessuna query dichiarata: nessun provider (il renderer non risolve nulla)", () => {
    expect(buildToolProvider(undefined)).toBe(undefined);
    expect(buildToolProvider([])).toBe(undefined);
  });

  test("una chiave per query dichiarata", () => {
    const provider = buildToolProvider([LIBRERIA, ALTRA])!;
    expect(Object.keys(provider).sort()).toEqual(["library", "recent"]);
  });

  test("chiama la rotta dichiarata, con i cookie e i parametri", async () => {
    const chiamate: { url: string; init?: RequestInit }[] = [];
    const provider = buildToolProvider([LIBRERIA], {
      routePrefix: "/books",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        chiamate.push({ url, init });
        return risposta([{ title: "Le città invisibili" }]);
      }) as unknown as typeof fetch,
    })!;

    const dati = await provider.library!({ status: "read" });

    expect(dati).toEqual([{ title: "Le città invisibili" }]);
    expect(chiamate).toHaveLength(1);
    expect(chiamate[0]!.url).toBe("/api/books?status=read");
    expect(chiamate[0]!.init?.credentials).toBe("include");
  });

  test("senza argomenti non aggiunge parametri", async () => {
    let visto = "";
    const provider = buildToolProvider([LIBRERIA], {
      routePrefix: "/books",
      fetchImpl: (async (url: string) => {
        visto = url;
        return risposta([]);
      }) as unknown as typeof fetch,
    })!;

    await provider.library!({});
    expect(visto).toBe("/api/books");
  });

  test("un errore del server diventa un errore leggibile, non dati vuoti", async () => {
    const provider = buildToolProvider([LIBRERIA], {
      fetchImpl: (async () =>
        risposta({ code: "UNAUTHORIZED", message: "Sessione scaduta" }, { status: 401 })) as
        unknown as typeof fetch,
    })!;

    expect((await messaggioDi(() => provider.library!({}))).includes("Sessione scaduta")).toBe(true);
  });

  test("un errore senza corpo JSON ha un messaggio di ricaduta col nome della query", async () => {
    const provider = buildToolProvider([LIBRERIA], {
      fetchImpl: (async () => new Response("<html>500</html>", { status: 500 })) as unknown as
        typeof fetch,
    })!;

    expect((await messaggioDi(() => provider.library!({}))).includes("library")).toBe(true);
  });

  test("un corpo che non è JSON è comunque un errore esplicito", async () => {
    const provider = buildToolProvider([LIBRERIA], {
      fetchImpl: (async () => new Response("non json", { status: 200 })) as unknown as
        typeof fetch,
    })!;

    // Il corpo non è JSON: la lettura fallisce e l'errore arriva comunque a schermo.
    expect(/json/i.test(await messaggioDi(() => provider.library!({})))).toBe(true);
  });
});
