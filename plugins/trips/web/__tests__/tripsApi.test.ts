import { afterEach, describe, expect, test } from "bun:test";
import {
  documentFileUrl,
  fetchDays,
  fetchDocuments,
  fetchStages,
} from "../tripsApi";
import { tripsRouteInstanceId } from "../useActiveTripsInstance";

/**
 * Le rotte di sola lettura del plugin Viaggi viste dal browser: **ogni** chiamata porta
 * `?instance=<id>` — Viaggi non ha un'istanza di default.
 */

const fetchOriginale = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchOriginale;
});

function serverFinto(body: unknown = []): { url: string[]; init: Array<RequestInit | undefined> } {
  const url: string[] = [];
  const init: Array<RequestInit | undefined> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    url.push(String(input));
    init.push(options);
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { url, init };
}

describe("rotte di Viaggi (sola lettura): sempre ?instance=<id>", () => {
  test("giorni, tappe e documenti portano l'istanza e i cookie", async () => {
    const server = serverFinto([]);
    await fetchDays("viaggio-a");
    await fetchStages("viaggio-a");
    await fetchDocuments("viaggio-a");

    expect(server.url).toEqual([
      "/api/trips/days?instance=viaggio-a",
      "/api/trips/stages?instance=viaggio-a",
      "/api/trips/documents?instance=viaggio-a",
    ]);
    expect(server.init.every((options) => options?.credentials === "include")).toBe(true);
  });

  test("l'URL del file del documento porta l'istanza e l'id codificato", () => {
    expect(documentFileUrl("viaggio a", "doc/1")).toBe(
      "/api/trips/documents/doc%2F1/file?instance=viaggio%20a",
    );
  });

  test("un errore del servizio diventa un messaggio leggibile, non «400»", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: "VALIDATION", message: "Giorno non trovato" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    let messaggio = "";
    try {
      await fetchDays("viaggio-a");
    } catch (error) {
      messaggio = error instanceof Error ? error.message : String(error);
    }
    expect(messaggio).toBe("Giorno non trovato");
  });
});

describe("id del viaggio dalla route", () => {
  test("legge /trips/i/<id> con o senza superficie/chat dopo, decodifica e ignora altre route", () => {
    expect(tripsRouteInstanceId("/trips/i/viaggio-1")).toBe("viaggio-1");
    expect(tripsRouteInstanceId("/trips/i/viaggio-1/itinerario")).toBe("viaggio-1");
    expect(tripsRouteInstanceId("/trips/i/viaggio%20roma/chat/c1")).toBe("viaggio roma");
    expect(tripsRouteInstanceId("/trips")).toBeNull();
    expect(tripsRouteInstanceId("/trips/itinerario")).toBeNull();
  });
});
