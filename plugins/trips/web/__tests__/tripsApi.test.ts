import { afterEach, describe, expect, test } from "bun:test";
import { tripsKeys, tripsRootKey } from "../tripsApi";
import {
  createDay,
  createDocument,
  createStage,
  deleteDay,
  deleteDocument,
  deleteStage,
  documentFileUrl,
  fetchDays,
  fetchDocuments,
  fetchStages,
  listWorkspace,
  searchPlaces,
  updateDay,
  updateStage,
} from "../tripsApi";
import { tripsRouteInstanceId } from "../useActiveTripsInstance";

/**
 * Le rotte del plugin viste dal browser (ticket 179): **ogni** chiamata porta
 * `?instance=<id>` — Viaggi non ha un'istanza di default, senza il parametro il servizio
 * non sa quale viaggio servire (400/404). E l'id dell'istanza attiva si legge dalla route,
 * come fa il guscio.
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

describe("rotte di Viaggi: sempre ?instance=<id>", () => {
  test("giorni, tappe e documenti (letture e scritture) portano l'istanza", async () => {
    const server = serverFinto([]);
    await fetchDays("viaggio-a");
    await createDay("viaggio-a", { title: "Giorno 1" });
    await updateDay("viaggio-a", "d1", { title: "Giorno 1" });
    await deleteDay("viaggio-a", "d1");
    await fetchStages("viaggio-a");
    await createStage("viaggio-a", { dayId: "d1", activityTitle: "Wawel" });
    await updateStage("viaggio-a", "s1", { sortOrder: 2 });
    await deleteStage("viaggio-a", "s1");
    await fetchDocuments("viaggio-a");
    await createDocument("viaggio-a", {
      stageId: "s1",
      file: "inbox/biglietto.pdf",
      fileName: "biglietto.pdf",
      fileType: "application/pdf",
    });
    await deleteDocument("viaggio-a", "doc1");

    expect(server.url).toEqual([
      "/api/trips/days?instance=viaggio-a",
      "/api/trips/days?instance=viaggio-a",
      "/api/trips/days/d1?instance=viaggio-a",
      "/api/trips/days/d1?instance=viaggio-a",
      "/api/trips/stages?instance=viaggio-a",
      "/api/trips/stages?instance=viaggio-a",
      "/api/trips/stages/s1?instance=viaggio-a",
      "/api/trips/stages/s1?instance=viaggio-a",
      "/api/trips/documents?instance=viaggio-a",
      "/api/trips/documents?instance=viaggio-a",
      "/api/trips/documents/doc1?instance=viaggio-a",
    ]);
    expect(server.init[1]?.method).toBe("POST");
    expect(server.init[2]?.method).toBe("PATCH");
    expect(server.init[3]?.method).toBe("DELETE");
    expect(server.init.every((options) => options?.credentials === "include")).toBe(true);
  });

  test("l'URL del file del documento porta l'istanza e l'id codificato", () => {
    expect(documentFileUrl("viaggio a", "doc/1")).toBe(
      "/api/trips/documents/doc%2F1/file?instance=viaggio%20a",
    );
  });

  test("il workspace si legge e si carica sull'istanza dell'agente planner", async () => {
    const server = serverFinto({ path: "inbox", entries: [] });
    await listWorkspace("viaggio-a", "inbox/tickets");
    const params = new URLSearchParams(server.url[0]!.split("?")[1]);
    expect(server.url[0]!.startsWith("/api/workspace?")).toBe(true);
    expect(params.get("appId")).toBe("trips");
    expect(params.get("agentId")).toBe("planner");
    expect(params.get("instanceId")).toBe("viaggio-a");
    expect(params.get("path")).toBe("inbox/tickets");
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

describe("ricerca posti del campo Luogo", () => {
  test("chiama /api/trips/places/search con istanza e testo, e torna i risultati", async () => {
    const server = serverFinto({
      results: [
        {
          name: "Castello del Wawel",
          address: "Wawel 5, Cracovia",
          lat: 50.0546,
          lng: 19.9354,
          placeId: "place-wawel",
        },
      ],
    });
    const risultati = await searchPlaces("viaggio-a", "Wawel 5");
    expect(risultati).toHaveLength(1);
    expect(risultati[0]?.placeId).toBe("place-wawel");
    expect(server.url[0]).toBe(
      "/api/trips/places/search?instance=viaggio-a&q=Wawel+5",
    );
  });

  test("errore del server → TripsApiError con il messaggio del servizio", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: "RATE_LIMITED", message: "Limite giornaliero" }), {
        status: 429,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    let errore: unknown;
    try {
      await searchPlaces("viaggio-a", "Wawel");
    } catch (err) {
      errore = err;
    }
    expect(errore instanceof Error).toBe(true);
    expect((errore as { status?: number }).status).toBe(429);
  });
});

describe("chiavi di React Query", () => {
  test("portano utente e viaggio: due viaggi non si scambiano i dati in cache", () => {
    const a = tripsKeys("user-1", "viaggio-a");
    const b = tripsKeys("user-1", "viaggio-b");
    expect(a.days).toEqual(["trips", "user-1", "viaggio-a", "days"]);
    expect(a.days).not.toEqual(b.days);
    expect(tripsRootKey("user-1")).toEqual(["trips", "user-1"]);
    // La radice del viaggio contiene tutte le sue query: è quella che si invalida.
    expect(a.documents.slice(0, 3)).toEqual(a.root);
  });
});

describe("istanza attiva dalla route", () => {
  test("legge /trips/i/<id> in qualunque posizione del percorso", () => {
    expect(tripsRouteInstanceId("/trips/i/viaggio-a")).toBe("viaggio-a");
    expect(tripsRouteInstanceId("/trips/i/viaggio-a/itinerario")).toBe("viaggio-a");
    expect(tripsRouteInstanceId("/trips/i/viaggio-a/a/planner/chat/c1")).toBe("viaggio-a");
    expect(tripsRouteInstanceId("/trips/i/viaggio%20a/file")).toBe("viaggio a");
  });

  test("senza il segmento /i/ non c'è istanza nell'URL", () => {
    expect(tripsRouteInstanceId("/trips")).toBeNull();
    expect(tripsRouteInstanceId("/trips/itinerario")).toBeNull();
    expect(tripsRouteInstanceId("/trips/a/planner")).toBeNull();
    // Un altro app non conta.
    expect(tripsRouteInstanceId("/fitness/i/palestra")).toBeNull();
  });
});
