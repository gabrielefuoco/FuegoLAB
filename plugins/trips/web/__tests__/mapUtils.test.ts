import { describe, expect, test } from "bun:test";
import type { TripDay, TripStage } from "../../types";
import {
  DAY_COLORS,
  boundsOf,
  dayColor,
  dayColors,
  dayMarkers,
  dayRouteLink,
  dayRouteLinkForStages,
  dayRoutePoints,
  fitPoints,
  formatLatLng,
  hasCoordinates,
  placeLink,
  routeLines,
  stageMapLink,
  stagesWithoutCoordinates,
  textSearchLink,
  TRIP_ROUTE_MAX_STAGES,
  tripMarkers,
  visibleMarkers,
} from "../mapUtils";
import { loadGoogleMaps, mapsScriptUrl, readMapsEnv } from "../googleMaps";

function makeDay(over: Partial<TripDay> = {}): TripDay {
  return {
    id: "d1",
    title: "Giorno 1",
    subtitle: null,
    zones: null,
    dateStr: null,
    dayName: null,
    anchorAddress: null,
    anchorLat: null,
    anchorLng: null,
    sortOrder: 0,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function makeStage(over: Partial<TripStage> = {}): TripStage {
  return {
    id: "s1",
    dayId: "d1",
    sortOrder: 0,
    timeSlot: null,
    icon: null,
    activityTitle: "Tappa",
    description: null,
    lat: null,
    lng: null,
    locationAddress: null,
    placeId: null,
    subSteps: [],
    imageUrl: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function stageAt(id: string, lat: number, lng: number, over: Partial<TripStage> = {}) {
  return makeStage({ id, activityTitle: id, lat, lng, ...over });
}

function lanciaRangeError(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch (error) {
    return error instanceof RangeError;
  }
}

describe("mappa: link a Google Maps (stesse stringhe del server 213)", () => {
  test("formatLatLng arrotonda a 6 decimali e rifiuta coordinate impossibili", () => {
    expect(formatLatLng({ lat: 45.5, lng: 9.2000000001 })).toBe("45.5,9.2");
    expect(formatLatLng({ lat: 45.1234567, lng: 9.8765432 })).toBe("45.123457,9.876543");
    expect(formatLatLng({ lat: -0.0000001, lng: 0 })).toBe("0,0");
    expect(lanciaRangeError(() => formatLatLng({ lat: 91, lng: 0 }))).toBe(true);
    expect(lanciaRangeError(() => formatLatLng({ lat: 0, lng: 181 }))).toBe(true);
    expect(lanciaRangeError(() => formatLatLng({ lat: Number.NaN, lng: 0 }))).toBe(true);
  });

  test("link della tappa: query=<lat>,<lng> più query_place_id", () => {
    expect(placeLink({ lat: 38.6755, lng: 15.8991, placeId: "ChIJ-abc" })).toBe(
      "https://www.google.com/maps/search/?api=1&query=38.6755,15.8991&query_place_id=ChIJ-abc",
    );
    expect(placeLink({ lat: 38.6755, lng: 15.8991 })).toBe(
      "https://www.google.com/maps/search/?api=1&query=38.6755,15.8991",
    );
    expect(placeLink({ lat: 0, lng: 0, placeId: "a/b+c" })).toBe(
      "https://www.google.com/maps/search/?api=1&query=0,0&query_place_id=a%2Fb%2Bc",
    );
  });

  test("link di ricerca testuale: la virgola resta letterale, gli spazi no", () => {
    expect(textSearchLink("Trattoria del Centro, Tropea")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Trattoria%20del%20Centro,%20Tropea",
    );
    expect(textSearchLink("Pizzeria da Gino", "ChIJ-1")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Pizzeria%20da%20Gino&query_place_id=ChIJ-1",
    );
    expect(lanciaRangeError(() => textSearchLink("   "))).toBe(true);
  });

  test("giro del giorno: origin, destination e waypoints separati da |", () => {
    expect(
      dayRouteLink({
        origin: { lat: 38.6755, lng: 15.8991 },
        destination: { lat: 38.68, lng: 15.91 },
        waypoints: [{ lat: 38.676, lng: 15.9 }],
      }),
    ).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=38.6755,15.8991&destination=38.68,15.91&waypoints=38.676,15.9",
    );
    expect(
      dayRouteLink({
        origin: { lat: 45.5, lng: 9.2 },
        destination: { lat: 45.6, lng: 9.3 },
      }),
    ).toBe("https://www.google.com/maps/dir/?api=1&origin=45.5,9.2&destination=45.6,9.3");
  });

  test("giro del giorno: i place_id viaggiano negli accessori ufficiali", () => {
    const url = new URL(
      dayRouteLink({
        origin: { lat: 45.5, lng: 9.2, placeId: "ChIJ-origin" },
        destination: { lat: 45.6, lng: 9.3, placeId: "ChIJ-dest" },
        waypoints: [
          { lat: 45.55, lng: 9.25, placeId: "ChIJ-a" },
          { lat: 45.57, lng: 9.27, placeId: "ChIJ-b" },
        ],
      }),
    );
    expect(url.searchParams.get("origin_place_id")).toBe("ChIJ-origin");
    expect(url.searchParams.get("destination_place_id")).toBe("ChIJ-dest");
    expect(url.searchParams.get("waypoint_place_ids")).toBe("ChIJ-a|ChIJ-b");
  });

  test("giro del giorno: waypoint_place_ids solo se TUTTI i waypoint hanno l'id", () => {
    const url = new URL(
      dayRouteLink({
        origin: { lat: 45.5, lng: 9.2 },
        destination: { lat: 45.6, lng: 9.3 },
        waypoints: [
          { lat: 45.55, lng: 9.25, placeId: "ChIJ-a" },
          { lat: 45.57, lng: 9.27 },
        ],
      }),
    );
    expect(url.searchParams.get("waypoint_place_ids")).toBeNull();
    expect(url.searchParams.get("waypoints")).toBe("45.55,9.25|45.57,9.27");
  });

  test("stageMapLink: coordinate se ci sono, altrimenti indirizzo, altrimenti null", () => {
    expect(
      stageMapLink(makeStage({ lat: 45.5, lng: 9.2, locationAddress: "Duomo, Milano" })),
    ).toBe("https://www.google.com/maps/search/?api=1&query=45.5,9.2");
    expect(stageMapLink(makeStage({ locationAddress: "Duomo, Milano" }))).toBe(
      "https://www.google.com/maps/search/?api=1&query=Duomo,%20Milano",
    );
    expect(stageMapLink(makeStage())).toBeNull();
  });

  test("dayRouteLinkForStages ordina le tappe, ignora quelle senza coordinate, null con <2 punti", () => {
    expect(dayRouteLinkForStages([stageAt("a", 45.5, 9.2)])).toBeNull();
    expect(
      dayRouteLinkForStages([
        makeStage({ id: "x", sortOrder: 3 }),
        stageAt("c", 45.6, 9.3, { sortOrder: 2 }),
        stageAt("a", 45.4, 9.1, { sortOrder: 0 }),
        stageAt("b", 45.5, 9.2, { sortOrder: 1 }),
      ]),
    ).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=45.4,9.1&destination=45.6,9.3&waypoints=45.5,9.2",
    );
    expect(
      dayRouteLinkForStages([stageAt("a", 45.4, 9.1), stageAt("b", 45.6, 9.3)]),
    ).toBe("https://www.google.com/maps/dir/?api=1&origin=45.4,9.1&destination=45.6,9.3");
  });
});

describe("mappa: coordinate, colori e marker", () => {
  test("hasCoordinates accetta numeri finiti e scarta null/NaN", () => {
    expect(hasCoordinates(makeStage({ lat: 45, lng: 9 }))).toBe(true);
    expect(hasCoordinates(makeStage({ lat: 0, lng: 0 }))).toBe(true);
    expect(hasCoordinates(makeStage())).toBe(false);
    expect(hasCoordinates(makeStage({ lat: 45 }))).toBe(false);
    expect(hasCoordinates(makeStage({ lat: Number.NaN, lng: 9 }))).toBe(false);
  });

  test("stagesWithoutCoordinates ordina e restituisce solo quelle senza punto", () => {
    const stages = [
      makeStage({ id: "b", sortOrder: 1 }),
      stageAt("a", 45, 9, { sortOrder: 0 }),
      makeStage({ id: "c", sortOrder: 2, locationAddress: "Solo indirizzo" }),
    ];
    expect(stagesWithoutCoordinates(stages).map((stage) => stage.id)).toEqual(["b", "c"]);
  });

  test("dayColor è ciclico e dayColors mappa ogni giorno in ordine", () => {
    expect(DAY_COLORS.length >= 8).toBe(true);
    expect(dayColor(0)).toBe(DAY_COLORS[0]);
    expect(dayColor(DAY_COLORS.length)).toBe(DAY_COLORS[0]);
    expect(dayColor(-1)).toBe(DAY_COLORS[DAY_COLORS.length - 1]);
    const days = [makeDay({ id: "d1" }), makeDay({ id: "d2", sortOrder: 1 })];
    expect(dayColors(days)).toEqual({ d1: DAY_COLORS[0], d2: DAY_COLORS[1] });
  });

  test("dayMarkers numera come la timeline (buchi inclusi) e salta le tappe senza coordinate", () => {
    const day = makeDay({ id: "d1" });
    const stages = [
      stageAt("s1", 50.05, 19.93, { sortOrder: 0, activityTitle: "Wawel" }),
      makeStage({ id: "s2", sortOrder: 1, activityTitle: "Da sistemare" }),
      stageAt("s3", 50.06, 19.94, { sortOrder: 2, activityTitle: "Rynek" }),
    ];
    const markers = dayMarkers(day, stages, "#2563eb");
    expect(markers.map((marker) => [marker.stage.id, marker.number, marker.color])).toEqual([
      ["s1", 1, "#2563eb"],
      ["s3", 3, "#2563eb"],
    ]);
    expect(markers[0]!.dayId).toBe("d1");
    expect(markers[0]!.lat).toBe(50.05);
    expect(markers[0]!.lng).toBe(19.93);
  });

  test("tripMarkers dà a ogni giorno il suo colore e riparte da 1 nella numerazione", () => {
    const days = [
      makeDay({ id: "d1" }),
      makeDay({ id: "d2", sortOrder: 1 }),
      makeDay({ id: "d3", sortOrder: 2 }),
    ];
    const stagesByDay = {
      d1: [stageAt("a", 50.05, 19.93)],
      d2: [stageAt("b", 41.9, 12.5), stageAt("c", 41.91, 12.51, { sortOrder: 1 })],
      d3: [makeStage({ id: "d", dayId: "d3" })],
    };
    const markers = tripMarkers(days, stagesByDay);
    expect(markers.map((marker) => [marker.stage.id, marker.dayId, marker.number, marker.color])).toEqual([
      ["a", "d1", 1, DAY_COLORS[0]],
      ["b", "d2", 1, DAY_COLORS[1]],
      ["c", "d2", 2, DAY_COLORS[1]],
    ]);
  });
});

describe("mappa: bounds, ambito e giri del giorno", () => {
  test("boundsOf calcola il rettangolo, null senza punti, gestisce il punto singolo", () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([{ lat: 45, lng: 9 }])).toEqual({
      north: 45,
      south: 45,
      east: 9,
      west: 9,
    });
    expect(
      boundsOf([
        { lat: 45.5, lng: 9.2 },
        { lat: 44.9, lng: 9.6 },
        { lat: 45.2, lng: 8.8 },
      ]),
    ).toEqual({ north: 45.5, south: 44.9, east: 9.6, west: 8.8 });
  });

  test("dayRoutePoints ordina e scarta le tappe senza coordinate", () => {
    const points = dayRoutePoints([
      stageAt("b", 45.6, 9.3, { sortOrder: 1 }),
      makeStage({ id: "x", sortOrder: 0 }),
      stageAt("a", 45.4, 9.1, { sortOrder: 0 }),
    ]);
    expect(points).toEqual([
      { lat: 45.4, lng: 9.1 },
      { lat: 45.6, lng: 9.3 },
    ]);
  });

  test("visibleMarkers: «giorno» solo il selezionato, «viaggio» tutti", () => {
    const days = [makeDay({ id: "d1" }), makeDay({ id: "d2", sortOrder: 1 })];
    const stagesByDay = {
      d1: [stageAt("a", 45.4, 9.1)],
      d2: [stageAt("b", 45.6, 9.3)],
    };
    expect(visibleMarkers("day", days, stagesByDay, "d2").map((m) => m.stage.id)).toEqual(["b"]);
    expect(visibleMarkers("day", days, stagesByDay, "ignoto")).toEqual([]);
    expect(visibleMarkers("trip", days, stagesByDay, "d2").map((m) => m.stage.id)).toEqual(["a", "b"]);
  });

  test("fitPoints: punti del giorno selezionato o di tutto il viaggio", () => {
    const days = [makeDay({ id: "d1" }), makeDay({ id: "d2", sortOrder: 1 })];
    const stagesByDay = {
      d1: [stageAt("a", 45.4, 9.1), makeStage({ id: "x" })],
      d2: [stageAt("b", 45.6, 9.3)],
    };
    expect(fitPoints("day", days, stagesByDay, "d1")).toEqual([{ lat: 45.4, lng: 9.1 }]);
    expect(fitPoints("day", days, stagesByDay, null)).toEqual([]);
    expect(fitPoints("trip", days, stagesByDay, "d1")).toEqual([
      { lat: 45.4, lng: 9.1 },
      { lat: 45.6, lng: 9.3 },
    ]);
  });

  test("routeLines: nel giorno solo il selezionato, con almeno due tappe con coordinate", () => {
    const days = [makeDay({ id: "d1" }), makeDay({ id: "d2", sortOrder: 1 })];
    const stagesByDay = {
      d1: [stageAt("a", 45.4, 9.1), stageAt("b", 45.5, 9.2, { sortOrder: 1 })],
      d2: [stageAt("c", 45.6, 9.3)] as TripStage[],
    };
    const lines = routeLines("day", days, stagesByDay, "d1");
    expect(lines).toHaveLength(1);
    expect(lines[0]!.dayId).toBe("d1");
    expect(lines[0]!.color).toBe(DAY_COLORS[0]);
    expect(lines[0]!.points).toEqual([
      { lat: 45.4, lng: 9.1 },
      { lat: 45.5, lng: 9.2 },
    ]);
    expect(routeLines("day", days, stagesByDay, "d2")).toEqual([]);
  });

  test("routeLines: in «tutto il viaggio» un giorno con molte tappe compare solo se selezionato", () => {
    const days = [makeDay({ id: "small" }), makeDay({ id: "big", sortOrder: 1 })];
    const many = Array.from({ length: TRIP_ROUTE_MAX_STAGES + 1 }, (_, index) =>
      stageAt(`s${index}`, 45 + index / 100, 9 + index / 100, { sortOrder: index }),
    );
    const stagesByDay = {
      small: [stageAt("a", 45.4, 9.1), stageAt("b", 45.5, 9.2, { sortOrder: 1 })],
      big: many,
    };
    // Senza selezione sul giorno grande: si disegna solo il piccolo.
    expect(routeLines("trip", days, stagesByDay, "small").map((line) => line.dayId)).toEqual([
      "small",
    ]);
    // Selezionando il giorno grande, il suo giro compare.
    expect(routeLines("trip", days, stagesByDay, "big").map((line) => line.dayId)).toEqual([
      "small",
      "big",
    ]);
  });
});

describe("mappa: variabili del web e URL dello script", () => {
  test("readMapsEnv legge e ripulisce le due variabili, vuote diventano null", () => {
    expect(
      readMapsEnv({
        VITE_GOOGLE_MAPS_DEMO_KEY: "  chiave  ",
        VITE_GOOGLE_MAPS_MAP_ID: " mappa ",
      }),
    ).toEqual({ key: "chiave", mapId: "mappa" });
    expect(readMapsEnv({})).toEqual({ key: null, mapId: null });
    expect(readMapsEnv({ VITE_GOOGLE_MAPS_DEMO_KEY: "   " })).toEqual({
      key: null,
      mapId: null,
    });
  });

  test("mapsScriptUrl: loading async, libreria marker e callback globale", () => {
    const url = new URL(mapsScriptUrl("chiave con spazi"));
    expect(`${url.origin}${url.pathname}`).toBe("https://maps.googleapis.com/maps/api/js");
    expect(url.searchParams.get("key")).toBe("chiave con spazi");
    expect(url.searchParams.get("loading")).toBe("async");
    expect(url.searchParams.get("libraries")).toBe("marker");
    expect(url.searchParams.get("callback")).toBe("__fuegolabGoogleMapsReady");
  });

  test("loadGoogleMaps inietta lo script, riusa la promessa in volo e risolve alla callback", async () => {
    const { finestra, documento, scripts } = finestraFinta();
    const config = { key: "chiave-di-prova", mapId: "mappa-1" };
    const promessa = loadGoogleMaps(
      config,
      documento as unknown as Document,
      finestra as unknown as Window,
    );
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.src).toContain("key=chiave-di-prova");
    expect(scripts[0]!.src).toContain("libraries=marker");
    expect(scripts[0]!.attributes["data-fuegolab-google-maps"]).toBe("chiave-di-prova");
    expect(typeof finestra.__fuegolabGoogleMapsReady).toBe("function");

    // Una seconda richiesta mentre carica riusa la stessa promessa e lo stesso script.
    const seconda = loadGoogleMaps(
      config,
      documento as unknown as Document,
      finestra as unknown as Window,
    );
    expect(seconda).toBe(promessa);
    expect(scripts).toHaveLength(1);

    const maps = { finto: true };
    finestra.google = { maps };
    (finestra.__fuegolabGoogleMapsReady as () => void)();
    expect(await promessa).toBe(maps as unknown);
    expect(finestra.__fuegolabGoogleMapsReady).toBe(undefined);
  });

  test("loadGoogleMaps: un errore di script rifiuta, toglie il tag e lascia riprovare", async () => {
    const { finestra, documento, scripts } = finestraFinta();
    const config = { key: "chiave-rotta", mapId: "mappa-1" };
    const promessa = loadGoogleMaps(
      config,
      documento as unknown as Document,
      finestra as unknown as Window,
    );
    scripts[0]!.onerror?.(new Error("rete"));
    let fallita = false;
    try {
      await promessa;
    } catch {
      fallita = true;
    }
    expect(fallita).toBe(true);
    expect(scripts[0]!.removed).toBe(true);
    expect(finestra.__fuegolabGoogleMapsReady).toBe(undefined);

    // Riprovare inietta un secondo script (la promessa fallita non resta incastrata).
    loadGoogleMaps(
      config,
      documento as unknown as Document,
      finestra as unknown as Window,
    );
    expect(scripts).toHaveLength(2);
  });
});

interface ScriptFinto {
  src: string;
  async: boolean;
  attributes: Record<string, string>;
  onerror: ((event: unknown) => void) | null;
  removed: boolean;
  setAttribute(name: string, value: string): void;
  remove(): void;
}

function finestraFinta() {
  const scripts: ScriptFinto[] = [];
  const finestra: Record<string, unknown> = {};
  const documento = {
    head: {
      appendChild(node: ScriptFinto) {
        scripts.push(node);
      },
    },
    createElement() {
      const script: ScriptFinto = {
        src: "",
        async: false,
        attributes: {},
        onerror: null,
        removed: false,
        setAttribute(name: string, value: string) {
          script.attributes[name] = value;
        },
        remove() {
          script.removed = true;
        },
      };
      return script;
    },
  };
  return { finestra, documento, scripts };
}
