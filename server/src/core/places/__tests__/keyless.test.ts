import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { parseEnv } from "../../env";

/**
 * Ticket 249 — la pipeline posti è **keyless**: nessun percorso di codice server chiama
 * `places.googleapis.com`, nessuna chiave Google lato server, nessun tool Places.
 *
 * Il test guarda i sorgenti (fuori dalle `__tests__`) e l'env: è l'asserzione che impedisce
 * a un futuro ticket di rimettere una chiave senza accorgersene.
 */

const SERVER_SRC = path.resolve(import.meta.dir, "../../.."); // server/src
const TRIPS_SERVER = path.resolve(import.meta.dir, "../../../../../plugins/trips/server");

/** I simboli che non devono più esistere nel codice server (fuori dai test). */
const FORBIDDEN = [
  "places.googleapis.com/v1",
  "GOOGLE_MAPS_API_KEY",
  "GOOGLE_MAPS_DEMO_KEY",
  "GEO_DAILY_CAP",
  "MAX_CACHE_TTL_MS",
  "PLACES_API_BASE_URL",
  "PLACES_FIELD_MASK",
  "createPlacesClient",
  "createPlacesClientFromEnv",
  "parsePlacesEnv",
  "resolvePlacesClient",
  "PlacesError",
  "PlacesClient",
  "search_places",
  "find_nearby_places",
  "resolvePlaceId",
  "placesForPhotos",
];

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("pipeline posti keyless (ticket 249)", () => {
  test("nessun riferimento a places.googleapis.com o a una chiave Google nel codice server", () => {
    const files = [...sourceFiles(SERVER_SRC), ...sourceFiles(TRIPS_SERVER)];
    expect(files.length).toBeGreaterThan(50);
    const offenders: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      for (const needle of FORBIDDEN) {
        if (content.includes(needle)) {
          offenders.push(`${path.relative(process.cwd(), file)}: ${needle}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test("i file del client Places e del suo env non esistono più", () => {
    for (const gone of [
      path.resolve(import.meta.dir, "../client.ts"),
      path.resolve(import.meta.dir, "../env.ts"),
      path.resolve(TRIPS_SERVER, "places.ts"),
    ]) {
      expect(fs.existsSync(gone)).toBe(false);
    }
  });

  test("l'env del Core ignora le vecchie variabili Google: niente `places`, nessun errore", () => {
    const parsed = parseEnv({
      BETTER_AUTH_SECRET: "x".repeat(48),
      INVITE_CODE: "invito-di-prova-lungo-24+",
      LLM_PROVIDER: "pi",
      LLM_MODEL: "test-model",
      OPENCODE_API_KEY: "sk-test",
      // Le variabili di un .env vecchio non devono rompere l'avvio né essere lette.
      GOOGLE_MAPS_API_KEY: "AIza-vecchia-chiave",
      GOOGLE_MAPS_DEMO_KEY: "AIza-vecchia-demo",
      GEO_DAILY_CAP: "non-un-numero",
    });
    // Nessun errore dal vecchio `GEO_DAILY_CAP` storpiato: non viene più letto.
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(Object.keys(parsed.value)).not.toContain("places");
  });

  test("i tre tool keyless del Core sono montati per tutti gli agenti", async () => {
    const { ENRICH_PLACES_TOOL, GEOCODE_PLACE_TOOL, GOOGLE_MAPS_PLACE_TOOL, PLACES_TOOL_NAMES } =
      await import("../index");
    expect([...PLACES_TOOL_NAMES]).toEqual([
      ENRICH_PLACES_TOOL,
      GEOCODE_PLACE_TOOL,
      GOOGLE_MAPS_PLACE_TOOL,
    ]);
    const { planCoreToolNames } = await import("../../providers/pi/adapter");
    const core = planCoreToolNames({ workspaceEnabled: false, sandboxBashEnabled: false });
    for (const name of PLACES_TOOL_NAMES) expect(core).toContain(name);
  });
});
