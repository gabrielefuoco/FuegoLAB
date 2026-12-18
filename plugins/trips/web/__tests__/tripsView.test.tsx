import * as bunTest from "bun:test";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/core/ui";
import { TripsPanel, edgeMask } from "../components/TripsPanel";
import type { TripDay, TripDocument, TripStage } from "../../types";
import type { GoogleMapsApi } from "../googleMaps";

// Radix congela `useLayoutEffect` a no-op se un test precedente ha importato un modulo React
// prima che `dom.ts` registrasse `document`: stesso rimedio di `preview.test.tsx`. Il pacchetto
// è una dipendenza di `web`, non del plugin: si risolve da lì.
const requireDaWeb = createRequire(
  new URL("../../../../web/package.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
);
const reqDialog = createRequire(requireDaWeb.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
const useLayoutEffectMock = await import("react").then((mod) => mod.useLayoutEffect);
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect: useLayoutEffectMock }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect: useLayoutEffectMock }));

if (typeof Element !== "undefined") {
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.hasPointerCapture !== "function") proto.hasPointerCapture = () => false;
  if (typeof proto.setPointerCapture !== "function") proto.setPointerCapture = () => {};
  if (typeof proto.releasePointerCapture !== "function") proto.releasePointerCapture = () => {};
  if (typeof proto.scrollIntoView !== "function") proto.scrollIntoView = () => {};
}

const { createRoot } = await import("react-dom/client");
const { StageWalletSheet } = await import("../components/StageWalletSheet");
const { CsvImportSheet } = await import("../components/CsvImportSheet");
const { TripMap } = await import("../components/TripMap");
const { DAY_COLORS } = await import("../mapUtils");

/**
 * La vista Viaggio (ticket 179) montata su DOM vero: timeline di giorni e tappe, mappa
 * (spazio del 214), wallet dei documenti e import CSV.
 */

let radice: Root | null = null;
const fetchOriginale = globalThis.fetch;

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = fetchOriginale;
});

function monta(nodo: React.ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  radice = createRoot(host);
  act(() =>
    radice!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>{nodo}</TooltipProvider>
      </QueryClientProvider>,
    ),
  );
  return host;
}

function clicca(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 3000): Promise<void> {
  const scadenza = Date.now() + timeoutMs;
  while (Date.now() < scadenza) {
    if (condizione()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error("Condizione non raggiunta");
}

function bottoneConTesto(radice: ParentNode, testo: string): HTMLButtonElement {
  const trovato = [...radice.querySelectorAll("button")].find((bottone) =>
    bottone.textContent?.includes(testo),
  );
  if (!trovato) throw new Error(`Bottone «${testo}» non trovato`);
  return trovato as HTMLButtonElement;
}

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
    subSteps: [],
    imageUrl: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

function makeDocument(over: Partial<TripDocument> = {}): TripDocument {
  return {
    id: "doc1",
    stageId: "s1",
    file: "inbox/biglietto.pdf",
    fileName: "biglietto.pdf",
    fileType: "application/pdf",
    createdAt: "2026-12-01T10:00:00.000Z",
    ...over,
  };
}

const giorni = [
  makeDay({ id: "d1", title: "Giorno 1", dayName: "Sabato", dateStr: "12 luglio", zones: "Kazimierz" }),
  makeDay({ id: "d2", title: "Giorno 2", sortOrder: 1 }),
];
const tappe: TripStage[] = [
  makeStage({
    id: "s1",
    dayId: "d1",
    sortOrder: 0,
    activityTitle: "Wawel",
    timeSlot: "10:00 - 12:00",
    description: "**Castello** sulla collina",
    locationAddress: "Wawel 5, Cracovia",
    subSteps: ["Comprare i biglietti", "Visitare la cappella"],
  }),
  makeStage({
    id: "s2",
    dayId: "d1",
    sortOrder: 1,
    activityTitle: "Rynek",
    timeSlot: "11:30 - 13:00",
  }),
  makeStage({ id: "s3", dayId: "d2", sortOrder: 0, activityTitle: "Kazimierz" }),
];

function pannello(over: Partial<React.ComponentProps<typeof TripsPanel>> = {}) {
  const props: React.ComponentProps<typeof TripsPanel> = {
    tripName: "Cracovia con Marco",
    days: giorni,
    stagesByDay: { d1: tappe.slice(0, 2), d2: tappe.slice(2) },
    documentsByStage: { s1: [makeDocument()] },
    loading: false,
    failed: false,
    busy: false,
    onRetry: () => {},
    onNewDay: () => {},
    onEditDay: () => {},
    onNewStage: () => {},
    onEditStage: () => {},
    onMoveStage: () => {},
    onOpenDocs: () => {},
    onImportCsv: () => {},
    ...over,
  };
  return monta(<TripsPanel {...props} />);
}

describe("TripsPanel — timeline del viaggio dell'istanza", () => {
  test("mostra il viaggio, i giorni e le tappe del giorno scelto (non quelle degli altri)", () => {
    const host = pannello();
    expect(host.textContent).toContain("Cracovia con Marco");
    expect(host.textContent).toContain("2 giorni");
    expect(host.textContent).toContain("Sabato · 12 luglio · Kazimierz");
    expect(host.textContent).toContain("Wawel");
    expect(host.textContent).toContain("Rynek");
    expect(host.textContent).not.toContain("Kazimierz e dintorni");
    // Le linguette dei giorni: due, il primo attivo (Timeline/Mappa è un'altra tablist).
    const linguette = [
      ...host.querySelectorAll('[role="tablist"][aria-label="Giorni del viaggio"] [role="tab"]'),
    ];
    expect(linguette.map((tab) => tab.textContent)).toEqual(["Giorno 1", "Giorno 2"]);
    expect(linguette[0]!.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).not.toContain("Kazimierz\n");
  });

  test("cambia giorno dalle linguette e passa il giorno selezionato alla mappa", () => {
    // Il test vuole l'ambiente **senza chiave** (placeholder): in locale però `.env` può
    // averla (bun la carica da solo), quindi si azzera qui e si rimette dopo.
    const env = (import.meta as { env?: Record<string, string | undefined> }).env;
    const saved = {
      key: process.env.VITE_GOOGLE_MAPS_DEMO_KEY,
      mapId: process.env.VITE_GOOGLE_MAPS_MAP_ID,
    };
    delete process.env.VITE_GOOGLE_MAPS_DEMO_KEY;
    delete process.env.VITE_GOOGLE_MAPS_MAP_ID;
    if (env) {
      delete env.VITE_GOOGLE_MAPS_DEMO_KEY;
      delete env.VITE_GOOGLE_MAPS_MAP_ID;
    }
    try {
      const host = pannello();
      clicca(bottoneConTesto(host, "Giorno 2"));
      expect(host.textContent).toContain("Kazimierz");
      expect(host.textContent).not.toContain("Wawel");

      clicca(bottoneConTesto(host, "Mappa"));
      const slot = host.querySelector('[data-map-slot="trips"]')!;
      expect(slot).not.toBeNull();
      expect(slot.getAttribute("data-selected-day")).toBe("d2");
      // Senza chiave nel web (ambiente dei test) la vista regge: placeholder chiaro, zero script.
      expect(slot.getAttribute("data-map-unavailable")).toBe("noKey");
      expect(slot.textContent).toContain("Mappa non disponibile: manca la chiave");
      expect(document.querySelector("script[data-fuegolab-google-maps]")).toBeNull();
    } finally {
      if (saved.key !== undefined) process.env.VITE_GOOGLE_MAPS_DEMO_KEY = saved.key;
      if (saved.mapId !== undefined) process.env.VITE_GOOGLE_MAPS_MAP_ID = saved.mapId;
      if (env) {
        if (saved.key !== undefined) env.VITE_GOOGLE_MAPS_DEMO_KEY = saved.key;
        if (saved.mapId !== undefined) env.VITE_GOOGLE_MAPS_MAP_ID = saved.mapId;
      }
    }
  });

  test("«Nuovo giorno», «Modifica giorno» e «Nuova tappa» chiamano i callback col contesto giusto", () => {
    const calls: string[] = [];
    const host = pannello({
      onNewDay: () => calls.push("newDay"),
      onEditDay: (day) => calls.push(`editDay:${day.id}`),
      onNewStage: (dayId) => calls.push(`newStage:${dayId}`),
      onImportCsv: () => calls.push("import"),
    });
    clicca(bottoneConTesto(host, "Nuovo giorno"));
    clicca(host.querySelector('button[aria-label="Modifica giorno"]')!);
    clicca(bottoneConTesto(host, "Nuova tappa"));
    clicca(host.querySelector('button[aria-label="Importa CSV"]')!);
    expect(calls).toEqual(["newDay", "editDay:d1", "newStage:d1", "import"]);
  });

  test("la tappa si apre: sotto-passi, luogo, documenti, spostamenti e sovrapposizione oraria", () => {
    const calls: string[] = [];
    const host = pannello({
      onMoveStage: (stage, direction) => calls.push(`move:${stage.id}:${direction}`),
      onOpenDocs: (stage) => calls.push(`docs:${stage.id}`),
      onEditStage: (stage) => calls.push(`edit:${stage.id}`),
    });

    const intestazioni = [...host.querySelectorAll("button[aria-expanded]")];
    expect(intestazioni).toHaveLength(2);
    expect(intestazioni[0]!.getAttribute("aria-expanded")).toBe("false");

    // Prima tappa: aperta mostra descrizione, sotto-passi, luogo, docs e i limiti di ordine.
    clicca(intestazioni[0]!);
    expect(intestazioni[0]!.getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("Comprare i biglietti");
    expect(host.textContent).toContain("Visitare la cappella");
    expect(host.textContent).toContain("Wawel 5, Cracovia");
    expect(host.textContent).toContain("Orario sovrapposto a un'altra tappa");
    // Senza coordinate la tappa resta nella timeline ma si segnala «da sistemare».
    expect(host.textContent).toContain("Senza coordinate: non compare sulla mappa");
    const su = host.querySelector('button[aria-label="Sposta su"]') as HTMLButtonElement;
    const giu = host.querySelector('button[aria-label="Sposta giù"]') as HTMLButtonElement;
    expect(su.disabled).toBe(true);
    expect(giu.disabled).toBe(false);

    clicca(giu);
    clicca(bottoneConTesto(host, "Documenti (1)"));
    clicca(bottoneConTesto(host, "Modifica tappa"));
    expect(calls).toEqual(["move:s1:down", "docs:s1", "edit:s1"]);

    // Aprire la seconda chiude... no: ogni scheda ha il suo stato, la prima resta aperta.
    clicca(
      host.querySelectorAll('a[href^="https://www.google.com/maps/search/"]')[0]!,
    );
    expect(
      host.querySelector('a[href^="https://www.google.com/maps/search/"]')?.getAttribute("href"),
    ).toContain("Wawel%205");
  });

  test("viaggio senza giorni e giorno senza tappe: stati vuoti con il prossimo passo", () => {
    const vuoto = pannello({ days: [], stagesByDay: {}, documentsByStage: {} });
    expect(vuoto.textContent).toContain("Questo viaggio è ancora vuoto");
    expect(vuoto.textContent).toContain("importa l'itinerario da CSV");

    const senzaTappe = pannello({
      days: [makeDay()],
      stagesByDay: {},
      documentsByStage: {},
    });
    expect(senzaTappe.textContent).toContain("Nessuna tappa in questo giorno");
    expect(senzaTappe.textContent).toContain("Nessun dettaglio");
  });

  test("caricamento e errore: scheletri e «Riprova»", () => {
    const caricamento = pannello({ loading: true });
    expect(caricamento.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(caricamento.textContent).not.toContain("Cracovia con Marco");

    let riprove = 0;
    const errore = pannello({ failed: true, onRetry: () => (riprove += 1) });
    expect(errore.textContent).toContain("Impossibile caricare il viaggio");
    clicca(bottoneConTesto(errore, "Riprova"));
    expect(riprove).toBe(1);
  });
});

describe("StageWalletSheet — documenti della tappa dal workspace del viaggio", () => {
  test("elenca i documenti, naviga inbox/ e allega un file del workspace", async () => {
    const chiamate: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      chiamate.push(url);
      if (url.includes("path=inbox%2Ftickets")) {
        return new Response(
          JSON.stringify({
            path: "inbox/tickets",
            entries: [
              { name: "prenotazione.txt", path: "inbox/tickets/prenotazione.txt", type: "file", size: 12, modifiedAt: "2026-12-01T10:00:00.000Z" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          path: "inbox",
          entries: [
            { name: "tickets", path: "inbox/tickets", type: "dir", size: 0, modifiedAt: "2026-12-01T10:00:00.000Z" },
            { name: "nuovo.pdf", path: "inbox/nuovo.pdf", type: "file", size: 2048, modifiedAt: "2026-12-01T10:00:00.000Z" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;

    const allegati: Array<{ file: string; fileName: string; fileType: string }> = [];
    const aperti: string[] = [];
    monta(
      <StageWalletSheet
        open
        stage={tappe[0]!}
        instanceId="viaggio-a"
        documents={[makeDocument()]}
        busy={false}
        onClose={() => {}}
        onAttach={(entry) => allegati.push(entry)}
        onUpload={() => {}}
        onOpen={(doc) => aperti.push(doc.id)}
        onDelete={() => {}}
      />,
    );

    const allegatiVisibili = () =>
      [...document.body.querySelectorAll("button")].some((bottone) =>
        bottone.textContent?.includes("Allega"),
      );
    await attendi(allegatiVisibili);
    // Il documento già allegato compare fra i documenti della tappa ma NON nell'elenco
    // del workspace con un secondo «Allega» (QA giro 3, D7): qui c'è solo «nuovo.pdf».
    expect(document.body.textContent).toContain("biglietto.pdf");
    expect(document.body.textContent).toContain("nuovo.pdf");
    // La richiesta porta l'istanza: senza `?instance=` il servizio non sa quale viaggio sia.
    expect(chiamate[0]).toContain("/api/workspace?");
    expect(chiamate[0]).toContain("instanceId=viaggio-a");
    expect(chiamate[0]).toContain("appId=trips");
    expect(chiamate[0]).toContain("path=inbox");

    // Documento già allegato: si apre con l'anteprima del core.
    clicca(bottoneConTesto(document.body, "Apri"));
    expect(aperti).toEqual(["doc1"]);

    // File del workspace: «Allega» crea il documento con il path relativo del workspace.
    clicca(bottoneConTesto(document.body, "Allega"));
    expect(allegati).toEqual([
      { file: "inbox/nuovo.pdf", fileName: "nuovo.pdf", fileType: "application/pdf" },
    ]);

    // Cartella: si entra e si allega un file di testo con il mime giusto.
    clicca(bottoneConTesto(document.body, "tickets"));
    await attendi(() => (document.body.textContent ?? "").includes("prenotazione.txt"));
    expect(chiamate.some((url) => url.includes("path=inbox%2Ftickets"))).toBe(true);
    clicca(bottoneConTesto(document.body, "Allega"));
    expect(allegati[1]).toEqual({
      file: "inbox/tickets/prenotazione.txt",
      fileName: "prenotazione.txt",
      fileType: "text/plain",
    });
  });
});

describe("CsvImportSheet — import dell'itinerario", () => {
  test("legge il CSV, mostra l'anteprima e conferma le righe valide", async () => {
    const importate: unknown[] = [];
    monta(
      <CsvImportSheet
        open
        busy={false}
        onClose={() => {}}
        onImport={(rows) => importate.push(rows)}
      />,
    );

    const csv = [
      "Giorno,Ora Inizio,Titolo Tappa,Descrizione,Location",
      "1,10:00,Wawel,Castello,Wawel 5",
      "2,15:00,Rynek,,",
    ].join("\n");
    const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    const file = new File([csv], "itinerario.csv", { type: "text/csv" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await attendi(() => (document.body.textContent ?? "").includes("tappe pronte"));
    expect(document.body.textContent).toContain("2 tappe pronte su 2 righe");

    clicca(bottoneConTesto(document.body, "Importa 2 tappe"));
    expect(importate).toEqual([
      [
        { rowNumber: 2, day: 1, timeSlot: "10:00", activityTitle: "Wawel", description: "Castello", location: "Wawel 5" },
        { rowNumber: 3, day: 2, timeSlot: "15:00", activityTitle: "Rynek", description: "", location: "" },
      ],
    ]);
  });

  test("un CSV con una riga sbagliata non si importa", async () => {
    const importate: unknown[] = [];
    monta(
      <CsvImportSheet
        open
        busy={false}
        onClose={() => {}}
        onImport={(rows) => importate.push(rows)}
      />,
    );

    const input = document.body.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(
      ["Giorno,Ora Inizio,Titolo Tappa,Descrizione,Location\n0,10:00,Wawel,,"],
      "rotta.csv",
      { type: "text/csv" },
    );
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await attendi(() => (document.body.textContent ?? "").includes("Giorno non valido"));
    const conferma = bottoneConTesto(document.body, "Importa 0 tappe");
    expect(conferma.disabled).toBe(true);
    clicca(conferma);
    expect(importate).toEqual([]);
  });
});

// ── mappa del viaggio (ticket 214): Google Maps JS, marker, frecce, link ─────

interface FakeMarkerEntry {
  map: unknown;
  position?: { lat: number; lng: number };
  title?: string;
  content?: Node | string | null;
}

interface FakePolylineEntry {
  options: Record<string, unknown>;
  active: boolean;
}

interface FakeInfoWindowEntry {
  content: Node | string | null;
  opened: { map?: unknown; anchor?: unknown } | null;
}

function fakeGoogleMaps() {
  const log = {
    maps: [] as Array<{ element: HTMLElement; options: Record<string, unknown> }>,
    markers: [] as FakeMarkerEntry[],
    polylines: [] as FakePolylineEntry[],
    infoWindows: [] as FakeInfoWindowEntry[],
    fitBounds: [] as Array<{ points: Array<{ lat: number; lng: number }>; padding?: unknown }>,
  };

  class FakeMap {
    constructor(element: HTMLElement, options: Record<string, unknown>) {
      log.maps.push({ element, options });
    }
    fitBounds(bounds: { points: Array<{ lat: number; lng: number }> }, padding?: unknown) {
      log.fitBounds.push({ points: [...bounds.points], padding });
    }
    setCenter() {}
    setZoom() {}
  }
  class FakeBounds {
    points: Array<{ lat: number; lng: number }> = [];
    extend(point: { lat: number; lng: number }) {
      this.points.push(point);
    }
  }
  class FakeMarker implements FakeMarkerEntry {
    map: unknown = null;
    position?: { lat: number; lng: number };
    title?: string;
    content?: Node | string | null;
    constructor(options: Record<string, unknown>) {
      this.map = options.map;
      this.position = options.position as { lat: number; lng: number } | undefined;
      this.title = options.title as string | undefined;
      this.content = (options.content as Node | string | null | undefined) ?? null;
      log.markers.push(this);
    }
  }
  class FakePolyline {
    private readonly entry: FakePolylineEntry;
    constructor(options: Record<string, unknown>) {
      this.entry = { options, active: true };
      log.polylines.push(this.entry);
    }
    setMap(map: unknown) {
      this.entry.active = map !== null;
    }
  }
  class FakeInfoWindow implements FakeInfoWindowEntry {
    content: Node | string | null = null;
    opened: { map?: unknown; anchor?: unknown } | null = null;
    constructor() {
      log.infoWindows.push(this);
    }
    setContent(content: Node | string) {
      this.content = content;
    }
    open(options: { map?: unknown; anchor?: unknown }) {
      this.opened = options;
    }
    close() {
      this.opened = null;
    }
  }

  const api = {
    Map: FakeMap,
    marker: { AdvancedMarkerElement: FakeMarker },
    InfoWindow: FakeInfoWindow,
    Polyline: FakePolyline,
    LatLngBounds: FakeBounds,
    SymbolPath: { FORWARD_CLOSED_ARROW: 1 },
  } as unknown as GoogleMapsApi;

  return { api, log };
}

const mapDays = [
  makeDay({ id: "d1", title: "Giorno 1" }),
  makeDay({ id: "d2", title: "Giorno 2", sortOrder: 1 }),
];
const mapStages: Record<string, TripStage[]> = {
  d1: [
    makeStage({
      id: "s1",
      dayId: "d1",
      sortOrder: 0,
      activityTitle: "Wawel",
      timeSlot: "10:00",
      locationAddress: "Wawel 5, Cracovia",
      description: "**Castello** sulla collina",
      lat: 50.05,
      lng: 19.93,
    }),
    makeStage({
      id: "s2",
      dayId: "d1",
      sortOrder: 1,
      activityTitle: "Senza punto",
    }),
    makeStage({
      id: "s3",
      dayId: "d1",
      sortOrder: 2,
      activityTitle: "Rynek",
      lat: 50.06,
      lng: 19.94,
    }),
  ],
  d2: [
    makeStage({ id: "s4", dayId: "d2", sortOrder: 0, activityTitle: "Kazimierz", lat: 50.04, lng: 19.95 }),
    makeStage({ id: "s5", dayId: "d2", sortOrder: 1, activityTitle: "Schindler", lat: 50.03, lng: 19.96 }),
  ],
};

function markersAttivi(log: { markers: FakeMarkerEntry[] }): FakeMarkerEntry[] {
  return log.markers.filter((marker) => marker.map !== null);
}

function lineeAttive(log: { polylines: FakePolylineEntry[] }): FakePolylineEntry[] {
  return log.polylines.filter((line) => line.active);
}

describe("TripMap — Google Maps JS (ticket 214)", () => {
  test("senza chiave: placeholder chiaro, nessuno script caricato e nessun errore", () => {
    let chiamate = 0;
    const host = monta(
      <TripMap
        days={mapDays}
        stagesByDay={mapStages}
        selectedDay={mapDays[0]!}
        mapsEnv={{ key: null, mapId: "mappa-1" }}
        loadMaps={() => {
          chiamate += 1;
          return new Promise<GoogleMapsApi>(() => {});
        }}
      />,
    );
    expect(host.querySelector('[data-map-unavailable="noKey"]')).not.toBeNull();
    expect(host.textContent).toContain("Mappa non disponibile: manca la chiave");
    expect(host.textContent).toContain("VITE_GOOGLE_MAPS_DEMO_KEY");
    expect(chiamate).toBe(0);
    expect(document.querySelector("script[data-fuegolab-google-maps]")).toBeNull();
  });

  test("senza mapId: placeholder che nomina la variabile, nessun caricamento", () => {
    let chiamate = 0;
    const host = monta(
      <TripMap
        days={mapDays}
        stagesByDay={mapStages}
        selectedDay={mapDays[0]!}
        mapsEnv={{ key: "chiave-demo", mapId: null }}
        loadMaps={() => {
          chiamate += 1;
          return new Promise<GoogleMapsApi>(() => {});
        }}
      />,
    );
    expect(host.querySelector('[data-map-unavailable="noMapId"]')).not.toBeNull();
    expect(host.textContent).toContain("Mappa non disponibile: manca il mapId");
    expect(host.textContent).toContain("VITE_GOOGLE_MAPS_MAP_ID");
    expect(chiamate).toBe(0);
  });

  test("marker numerati e colorati, popup con nome/indirizzo/orario, frecce, fit-bounds e link al giro", async () => {
    const { api, log } = fakeGoogleMaps();
    const host = monta(
      <TripMap
        days={mapDays}
        stagesByDay={mapStages}
        selectedDay={mapDays[0]!}
        mapsEnv={{ key: "chiave-demo", mapId: "mappa-1" }}
        loadMaps={() => Promise.resolve(api)}
      />,
    );

    await attendi(() => markersAttivi(log).length === 2);
    expect(log.maps).toHaveLength(1);
    expect(log.maps[0]!.options.mapId).toBe("mappa-1");

    // Marker: solo le tappe con coordinate, numerate come la timeline (il buco resta).
    const marker = markersAttivi(log);
    expect(marker.map((entry) => entry.position)).toEqual([
      { lat: 50.05, lng: 19.93 },
      { lat: 50.06, lng: 19.94 },
    ]);
    const bottoni = marker.map((entry) => entry.content as HTMLButtonElement);
    expect(bottoni.map((bottone) => bottone.textContent)).toEqual(["1", "3"]);
    expect(bottoni.map((bottone) => bottone.dataset.tripMarker)).toEqual(["d1:s1", "d1:s3"]);
    expect(bottoni[0]!.getAttribute("aria-label")).toBe("Tappa 1: Wawel");
    expect(bottoni[0]!.style.backgroundColor).not.toBe("");

    // Frecce: una polilinea con i punti in ordine e l'icona a freccia del giorno.
    const linee = lineeAttive(log);
    expect(linee).toHaveLength(1);
    expect(linee[0]!.options.path).toEqual([
      { lat: 50.05, lng: 19.93 },
      { lat: 50.06, lng: 19.94 },
    ]);
    expect(linee[0]!.options.strokeColor).toBe(DAY_COLORS[0]);
    expect(Array.isArray(linee[0]!.options.icons)).toBe(true);

    // Fit-bounds automatico sul giorno selezionato.
    expect(log.fitBounds).toHaveLength(1);
    expect(log.fitBounds[0]!.points).toEqual([
      { lat: 50.05, lng: 19.93 },
      { lat: 50.06, lng: 19.94 },
    ]);
    expect(log.fitBounds[0]!.padding).toBe(48);

    // «Percorso del giorno»: link con i waypoint delle tappe con coordinate.
    const routeLink = host.querySelector('[data-map-day-route="true"]')!;
    expect(routeLink.textContent).toContain("Percorso del giorno");
    expect(routeLink.getAttribute("href")).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=50.05,19.93&destination=50.06,19.94",
    );

    // Click sul marker: popup con nome, orario, indirizzo, descrizione e link a Google Maps.
    clicca(bottoni[0]!);
    const infoWindow = log.infoWindows[0]!;
    expect(infoWindow.opened?.anchor).toBe(marker[0]);
    const popup = infoWindow.content as HTMLElement;
    expect(popup.textContent).toContain("1. Wawel");
    expect(popup.textContent).toContain("10:00");
    expect(popup.textContent).toContain("Wawel 5, Cracovia");
    expect(popup.textContent).toContain("Castello sulla collina");
    const linkMaps = popup.querySelector("a")!;
    expect(linkMaps.textContent).toBe("Apri in Google Maps");
    expect(linkMaps.getAttribute("href")).toBe(
      "https://www.google.com/maps/search/?api=1&query=50.05,19.93",
    );
    expect(linkMaps.getAttribute("target")).toBe("_blank");

    // Legenda: un voce per giorno, col pallino del colore; il click sceglie il giorno.
    const legenda = [...host.querySelectorAll<HTMLButtonElement>("[data-day-legend]")];
    expect(legenda.map((voce) => voce.textContent)).toEqual(["Giorno 1", "Giorno 2"]);
    expect(legenda[0]!.getAttribute("aria-pressed")).toBe("true");

    // «Tutto il viaggio»: tutti i marker, colori per giorno, numerazione che riparte.
    clicca(bottoneConTesto(host, "Tutto il viaggio"));
    await attendi(() => markersAttivi(log).length === 4);
    const tutti = markersAttivi(log);
    expect(tutti.map((entry) => entry.title)).toEqual([
      "Wawel",
      "Rynek",
      "Kazimierz",
      "Schindler",
    ]);
    expect(tutti.map((entry) => (entry.content as HTMLElement).textContent)).toEqual([
      "1",
      "3",
      "1",
      "2",
    ]);
    expect(lineeAttive(log)).toHaveLength(2);
    expect(log.fitBounds[log.fitBounds.length - 1]!.points).toHaveLength(4);
    // La tappa senza coordinate resta fuori dalla mappa e si segnala.
    expect(host.textContent).toContain("1 tappa senza coordinate");
  });

  test("la legenda sceglie il giorno e riporta all'ambito «giorno»", async () => {
    const { api, log } = fakeGoogleMaps();
    const scelti: string[] = [];
    const host = monta(
      <TripMap
        days={mapDays}
        stagesByDay={mapStages}
        selectedDay={mapDays[0]!}
        onSelectDay={(dayId) => scelti.push(dayId)}
        mapsEnv={{ key: "chiave-demo", mapId: "mappa-1" }}
        loadMaps={() => Promise.resolve(api)}
      />,
    );
    await attendi(() => markersAttivi(log).length === 2);
    clicca(bottoneConTesto(host, "Tutto il viaggio"));
    await attendi(() => markersAttivi(log).length === 4);

    const legenda = [...host.querySelectorAll<HTMLButtonElement>("[data-day-legend]")];
    clicca(legenda[1]!);
    expect(scelti).toEqual(["d2"]);
    expect(host.querySelector('[data-map-slot="trips"]')!.getAttribute("data-map-scope")).toBe("day");
    await attendi(() => markersAttivi(log).length === 2);
  });

  test("errore di caricamento: messaggio e «Riprova» ricarica", async () => {
    const { api, log } = fakeGoogleMaps();
    let chiamate = 0;
    const host = monta(
      <TripMap
        days={mapDays}
        stagesByDay={mapStages}
        selectedDay={mapDays[0]!}
        mapsEnv={{ key: "chiave-demo", mapId: "mappa-1" }}
        loadMaps={() => {
          chiamate += 1;
          return chiamate === 1
            ? Promise.reject(new Error("rete non raggiungibile"))
            : Promise.resolve(api);
        }}
      />,
    );
    await attendi(() => (host.textContent ?? "").includes("Impossibile caricare Google Maps"));
    expect(log.maps).toHaveLength(0);

    clicca(bottoneConTesto(host, "Riprova"));
    await attendi(() => markersAttivi(log).length === 2);
    expect(chiamate).toBe(2);
    expect(log.maps).toHaveLength(1);
  });

  test("TripsPanel usa contenitore scorrevole min-h-0 flex-1 e shrink-0 su testata/linguette/sezione", () => {
    const host = pannello();
    const scroller = host.firstElementChild as HTMLElement;
    expect(scroller.className).toContain("min-h-0");
    expect(scroller.className).toContain("flex-1");
    expect(scroller.className).toContain("overflow-y-auto");

    const header = scroller.querySelector("header")!;
    const tablist = scroller.querySelector('[role="tablist"][aria-label="Giorni del viaggio"]')!;
    const section = scroller.querySelector("section")!;
    expect(header.className).toContain("shrink-0");
    expect(tablist.className).toContain("shrink-0");
    expect(section.className).toContain("shrink-0");
  });
});

describe("linguette dei giorni — indizio di scorrimento", () => {
  test("la sfumatura compare solo dal lato dove c'è altro da scorrere", () => {
    expect(edgeMask(false, false)).toBe(undefined);
    expect(edgeMask(false, true)).toContain("transparent 100%");
    expect(edgeMask(false, true)).not.toContain("transparent 0");
    expect(edgeMask(true, false)).toContain("transparent 0");
    expect(edgeMask(true, false)).not.toContain("transparent 100%");
    expect(edgeMask(true, true)).toContain("transparent 0");
    expect(edgeMask(true, true)).toContain("transparent 100%");
  });
});
