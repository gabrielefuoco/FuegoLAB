import { describe, expect, test } from "bun:test";
import { createYacaClient } from "../yacaClient";
import {
  DEFAULT_FILM_RESPONSE_CACHE_FRESH_TTL_MS,
  DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS,
} from "../swrCache";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("cache SWR dei DTO del plugin film", () => {
  test("state, cure, esplora, rows e profili riusano la cache e si invalidano sulle scritture", async () => {
    let clock = 1_000;
    const counts: Record<string, number> = {};
    const hits = (key: string) => {
      counts[key] = (counts[key] ?? 0) + 1;
    };

    const yaca = createYacaClient({
      baseUrl: "https://yaca.test",
      readCacheTtlMs: 0,
      previewCacheTtlMs: 60_000,
      responseCacheFreshTtlMs: DEFAULT_FILM_RESPONSE_CACHE_FRESH_TTL_MS,
      responseCacheStaleMaxMs: DEFAULT_FILM_RESPONSE_CACHE_STALE_MAX_MS,
      readRetryDelaysMs: [],
      now: () => clock,
      getSecret: () => "tok-1",
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const path = new URL(String(input)).pathname;
        const method = (init?.method ?? "GET").toUpperCase();
        if (path === "/api/profilo/profili") {
          hits("profili");
          return jsonResponse({
            profiles: [{ id: "p1", nome: "Generale", tipo: "generale", attivo: true }],
            activeProfileId: "p1",
          });
        }
        if (path === "/api/agent/v1/state") {
          hits("state");
          return jsonResponse({
            profilo: { id: "p1", nome: "Generale", tipo: "generale", attivo: true },
            semi: { totale: 1, loved: 0, liked: 0, watched: 0, libreria: 1 },
            righe: [],
            cura: { versione: 1, operazioni: 0, aggiornataIl: null },
            segnaliDopo: counts.state === 1 ? 2 : 3,
          });
        }
        if (method === "GET" && path === "/api/agent/v1/cure") {
          hits("cure");
          return jsonResponse({ versione: 1, operazioni: [] });
        }
        if (path === "/api/agent/v1/rows") {
          hits("rows");
          return jsonResponse({
            versioni: { artefatto: "a1", ricetta: "r1" },
            righe: [
              {
                rowId: "r1",
                catalog_id: "cat1",
                nome: "Riga 1",
                ordine: 1,
                origine: "motore",
                stato: "accesa",
                medium: "movie",
                semi: [603],
              },
            ],
          });
        }
        if (method === "POST" && path === "/api/configurazione/anteprima") {
          hits("anteprima");
          return jsonResponse({
            id: "cat1",
            name: "Riga 1",
            type: "movie",
            cards: [
              {
                id: "tmdb:movie:603",
                titolo: "Matrix",
                anno: "1999",
                poster: "https://yaca.test/matrix.jpg",
                type: "movie",
              },
            ],
            total: 1,
          });
        }
        if (path === "/api/profilo/cataloghi") {
          hits("cataloghi");
          return jsonResponse({
            profiloId: "p1",
            tipo: "generale",
            configVersion: "c1",
            attivi: ["cat1"],
            gruppi: { tutti: [{ id: "preset_a", nome: "Preset A", tipo: "film", fonte: "preset" }] },
          });
        }
        if (path === "/api/configurazione/preset") {
          hits("preset");
          return jsonResponse({ presets: [] });
        }
        if (method === "PUT" && path === "/api/agent/v1/cure") {
          hits("put-cure");
          return jsonResponse({ versione: 2 });
        }
        if (method === "POST" && path === "/api/profilo/cataloghi/attiva") {
          hits("put-catalogo");
          return jsonResponse({ profiloId: "p1", tipo: "generale", id: "preset_a", attivo: true });
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });

    // Profili: seconda lettura dalla cache.
    const profili1 = await yaca.listProfilesForInstance("inst-1");
    const profili2 = await yaca.listProfilesForInstance("inst-1");
    expect(counts.profili).toBe(1);
    expect(profili2).toEqual(profili1);

    // State: cache + copia difensiva.
    const state1 = await yaca.getStateForInstance("inst-1");
    const state2 = await yaca.getStateForInstance("inst-1");
    expect(counts.state).toBe(1);
    expect(state1.segnaliDopo).toBe(2);
    expect(state2.segnaliDopo).toBe(2);
    // Mutare il risultato restituito non deve inquinare la cache.
    state1.segnaliDopo = 99;
    expect((await yaca.getStateForInstance("inst-1")).segnaliDopo).toBe(2);

    // Cure, esplora, rows: cache.
    await yaca.getCureForInstance("inst-1");
    await yaca.getCureForInstance("inst-1");
    expect(counts.cure).toBe(1);

    await yaca.getExploreForInstance("inst-1");
    await yaca.getExploreForInstance("inst-1");
    expect(counts.cataloghi).toBe(1);
    expect(counts.preset).toBe(1);

    const rows1 = await yaca.getRowsForInstance("inst-1");
    const rows2 = await yaca.getRowsForInstance("inst-1");
    expect(counts.rows).toBe(1);
    expect(counts.anteprima).toBe(1);
    expect(rows1.righe[0]?.card[0]?.titolo).toBe("Matrix");
    expect(rows2.righe[0]?.card[0]?.titolo).toBe("Matrix");

    // Profilo diverso = chiave diversa.
    await yaca.getRowsForInstance("inst-1", "p2");
    expect(counts.rows).toBe(2);

    // Una scrittura invalida i DTO dell'istanza (non quelli di altre istanze).
    await yaca.putCureForInstance("inst-1", { operazioni: [], expectedVersion: 1 });
    expect(counts["put-cure"]).toBe(1);

    const stateAfter = await yaca.getStateForInstance("inst-1");
    expect(counts.state).toBe(2);
    expect(stateAfter.segnaliDopo).toBe(3);

    await yaca.getCureForInstance("inst-1");
    expect(counts.cure).toBe(2);

    await yaca.getExploreForInstance("inst-1");
    expect(counts.cataloghi).toBe(2);

    const rowsAfter = await yaca.getRowsForInstance("inst-1");
    expect(counts.rows).toBe(3);
    // La cache delle anteprime non viene svuotata da una scrittura generica.
    expect(counts.anteprima).toBe(2);
    expect(rowsAfter.righe[0]?.card[0]?.titolo).toBe("Matrix");

    // Una scrittura su catalogo invalida anche l'Esplora.
    await yaca.toggleExploreCatalogForInstance("inst-1", { id: "preset_a", attivo: true });
    expect(counts["put-catalogo"]).toBe(1);
    await yaca.getExploreForInstance("inst-1");
    expect(counts.cataloghi).toBe(3);

    // Dopo il TTL fresh, la voce stale viene servita subito e aggiornata in background.
    clock += DEFAULT_FILM_RESPONSE_CACHE_FRESH_TTL_MS + 1;
    const stale = await yaca.getStateForInstance("inst-1");
    expect(stale.segnaliDopo).toBe(3);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const fresh = await yaca.getStateForInstance("inst-1");
    expect(fresh.segnaliDopo).toBe(3);
    expect(counts.state).toBeGreaterThanOrEqual(3);
  });
});
