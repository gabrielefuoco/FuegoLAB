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
const { TripMap } = await import("../components/TripMap");
const { DAY_COLORS } = await import("../mapUtils");

/**
 * La vista Viaggio (sola lettura) montata su DOM vero: timeline di giorni e tappe ricche,
 * documenti in sola lettura, foto con fallback e mappa (spazio del 214).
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

function premiTasto(target: EventTarget, key: string) {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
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

function makeStage(
  over: Partial<TripStage & { placeId?: string | null }> = {},
): TripStage & { placeId?: string | null } {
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
  } as TripStage & { placeId?: string | null };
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
  makeDay({ id: "d1", title: "Giorno 1 — Cracovia", dayName: "Sabato", dateStr: "12 luglio", zones: "Kazimierz", anchorAddress: "Centro" }),
  makeDay({ id: "d2", title: "Giorno 2", sortOrder: 1 }),
];
const tappe: Array<TripStage & { placeId?: string | null }> = [
  makeStage({
    id: "s1",
    dayId: "d1",
    sortOrder: 0,
    activityTitle: "Wawel",
    timeSlot: "10:00 - 12:00",
    description: "**Castello** sulla collina",
    locationAddress: "Wawel 5, Cracovia",
    placeId: "ChIJ-wawel",
    subSteps: ["Comprare i biglietti", "Visitare la cappella"],
    lat: 50.0546,
    lng: 19.9354,
  }),
  makeStage({
    id: "s2",
    dayId: "d1",
    sortOrder: 1,
    activityTitle: "Rynek",
    timeSlot: "11:30 - 13:00",
    icon: "🏛️",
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
    onRetry: () => {},
    onOpenDocument: () => {},
    ...over,
  };
  return monta(<TripsPanel {...props} />);
}

describe("TripsPanel — timeline in sola lettura", () => {
  test("mostra testata v2 senza kicker, chip neutri con accento solo sull'attivo, header giorno compatto e sola lettura", () => {
    const viennaDays = [
      makeDay({ id: "d1", title: "Giorno 1 — Vienna", dateStr: "2027-01-14", zones: "Vienna, Austria", anchorAddress: "Stephansplatz" }),
      makeDay({ id: "d2", title: "Giorno 2 — Schönbrunn", dateStr: "2027-01-15", sortOrder: 1 }),
      makeDay({ id: "d3", title: "Arrivo tardivo", dateStr: "2027-01-16", sortOrder: 2 }),
      makeDay({ id: "d4", title: "Giorno 4", dateStr: "2027-01-17", sortOrder: 3 }),
    ];
    const host = pannello({
      tripName: "Vienna",
      days: viennaDays,
      stagesByDay: { d1: tappe.slice(0, 2), d2: [], d3: tappe.slice(2), d4: [] },
    });

    const header = host.querySelector("header")!;
    expect(header.textContent).toContain("Vienna");
    expect(header.textContent).toContain("4 giorni · 14–17 gennaio 2027");
    expect(header.textContent).not.toContain("Viaggio");

    // Header giorno compatto senza ripetizione titolo generico né zones/anchorAddress
    expect(host.textContent).toContain("gio 14 gen · 2 tappe");
    expect(host.textContent).not.toContain("Vienna, Austria");
    expect(host.textContent).not.toContain("Stephansplatz");
    expect(host.textContent).toContain("Wawel");
    expect(host.textContent).toContain("Rynek");

    // Solo lettura: nessun pulsante di creazione/modifica/importazione né "Chiedi una modifica all'agente"
    expect(host.textContent).not.toContain("Nuovo giorno");
    expect(host.textContent).not.toContain("Nuova tappa");
    expect(host.textContent).not.toContain("Importa CSV");
    expect(host.textContent).not.toContain("Chiedi una modifica all'agente");
    expect(host.querySelector('button[aria-label="Modifica giorno"]')).toBeNull();
    expect(host.textContent).toContain("Per modificare il viaggio, scrivilo in chat al Pianificatore.");

    const linguette = [
      ...host.querySelectorAll('[role="tablist"][aria-label="Giorni del viaggio"] [role="tab"]'),
    ];
    expect(linguette.map((tab) => tab.textContent)).toEqual([
      "Giorno 1",
      "Giorno 2",
      "Arrivo tardivo",
      "Giorno 4",
    ]);
    expect(linguette[0]!.getAttribute("aria-selected")).toBe("true");
    // Accento soft sul chip attivo (D4, D16: niente pieno); gli inattivi sono neutri (bg-elevated)
    expect(linguette[0]!.className).toContain("bg-accent-soft");
    expect(linguette[0]!.className).toContain("text-accent-ink");
    expect(linguette[0]!.className.split(/\s+/)).not.toContain("bg-accent");
    expect(linguette[1]!.className).toContain("bg-elevated");
    expect(linguette[1]!.className).not.toContain("bg-accent-soft");

    // Selezionando un giorno con titolo personalizzato lo mostra una volta
    clicca(linguette[2]!);
    expect(host.textContent).toContain("Arrivo tardivo");
    expect(host.textContent).toContain("sab 16 gen · 1 tappa");
  });

  test("cambia giorno dalle linguette e passa il giorno selezionato alla mappa", () => {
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

  test("foto da /api/places/photos, fallback su errore/assenza coordinate, espansione animata con inert, documenti in lettura e Maps con query_place_id", async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.startsWith("/api/places/photos?")) {
        return new Response(
          JSON.stringify({
            photos: [
              {
                url: "/api/places/photo?name=Wawel&i=0",
                largeUrl: "/api/places/photo?name=Wawel&i=0&large=1",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const openedDocs: string[] = [];
    const host = pannello({
      onOpenDocument: (doc) => openedDocs.push(doc.id),
    });

    await attendi(() => host.querySelector("li img") !== null);

    // s1 ha coordinate+indirizzo → chiamata a /api/places/photos; s2 senza coordinate né indirizzo → nessuna chiamata
    expect(requestedUrls).toEqual([
      "/api/places/photos?name=Wawel&address=Wawel%205%2C%20Cracovia&lat=50.0546&lng=19.9354&limit=6",
    ]);

    const items = [...host.querySelectorAll("ul > li.stage-card")];
    const cards = [...host.querySelectorAll("button[aria-expanded]")];
    expect(cards).toHaveLength(2);
    expect(host.querySelectorAll("button button")).toHaveLength(0);

    // Da chiusa la body wrapper ha inert + aria-hidden e data-open="false"
    const firstBodyWrap = items[0]!.querySelector('[data-stage-body="true"]')!;
    expect(items[0]!.getAttribute("data-open")).toBe("false");
    expect(firstBodyWrap.hasAttribute("inert")).toBe(true);
    expect(firstBodyWrap.getAttribute("aria-hidden")).toBe("true");

    const thumbImg = items[0]!.querySelector("img") as HTMLImageElement;
    expect(thumbImg).not.toBeNull();
    expect(thumbImg.getAttribute("src")).toBe("/api/places/photo?name=Wawel&i=0");
    expect(thumbImg.getAttribute("alt")).toBe("Foto di Wawel (1)");
    expect(items[1]!.querySelector("img")).toBeNull();
    expect(cards[1]!.textContent).toContain("🏛️");
    // Fallback neutro (bg-elevated, niente bg-accent-soft)
    expect(
      items[1]!.querySelector('[data-stage-photo-fallback="true"]')!.className,
    ).toContain("bg-elevated");

    // Se l'unica foto va in errore (404), sparisce l'<img> e resta il fallback
    act(() => {
      thumbImg.dispatchEvent(new Event("error"));
    });
    expect(items[0]!.querySelector("img")).toBeNull();
    expect(items[0]!.querySelector('[data-stage-photo-fallback="true"]')).not.toBeNull();

    // Espansione della prima tappa: rimuove inert/aria-hidden, mostra descrizione, sotto-passi, documenti e Maps
    const expandFirst = host.querySelectorAll("button[aria-expanded]")[0]!;
    clicca(expandFirst);
    expect(expandFirst.getAttribute("aria-expanded")).toBe("true");
    expect(items[0]!.getAttribute("data-open")).toBe("true");
    expect(firstBodyWrap.hasAttribute("inert")).toBe(false);
    expect(firstBodyWrap.getAttribute("aria-hidden")).toBeNull();
    expect(host.textContent).toContain("Comprare i biglietti");
    expect(host.textContent).toContain("Visitare la cappella");
    expect(host.textContent).toContain("Wawel 5, Cracovia");
    expect(host.textContent).toContain("Orario sovrapposto a un'altra tappa");
    expect(host.textContent).toContain("biglietto.pdf");
    expect(host.textContent).not.toContain("Modifica tappa");
    expect(host.textContent).not.toContain("Chiedi una modifica all'agente");
    expect(host.querySelector('button[aria-label="Sposta su"]')).toBeNull();

    clicca(bottoneConTesto(host, "biglietto.pdf"));
    expect(openedDocs).toEqual(["doc1"]);

    const mapsAnchor = host.querySelector('a[href^="https://www.google.com/maps/search/"]');
    // Link Maps: nome+indirizzo senza duplicazione + query_place_id
    expect(mapsAnchor?.getAttribute("href")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Wawel%205%2C%20Cracovia&query_place_id=ChIJ-wawel",
    );
  });

  test("galleria fino a 6 foto apribile da miniatura e da thumbnail, navigazione nel visore, Esc e nessuna chiamata con coordinate 0", async () => {
    const requestedUrls: string[] = [];
    const sixPhotos = Array.from({ length: 6 }, (_, i) => ({
      url: `/api/places/photo?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010&i=${i}`,
      largeUrl: `/api/places/photo?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010&i=${i}&large=1`,
    }));

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.startsWith("/api/places/photos?")) {
        return new Response(JSON.stringify({ photos: sixPhotos }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;

    const zeroCoordWithAddress = makeStage({
      id: "s-addr",
      dayId: "d1",
      sortOrder: 0,
      activityTitle: "PARÉMI",
      locationAddress: "Bäckerstraße 10",
      lat: 0,
      lng: 0,
    });
    const zeroCoordNoAddress = makeStage({
      id: "s-empty",
      dayId: "d1",
      sortOrder: 1,
      activityTitle: "Posto sconosciuto",
      lat: 0,
      lng: 0,
      locationAddress: null,
    });

    const host = pannello({
      days: [makeDay({ id: "d1", title: "Giorno 1" })],
      stagesByDay: { d1: [zeroCoordWithAddress, zeroCoordNoAddress] },
      documentsByStage: {},
    });

    await attendi(() => host.querySelector('button[aria-label="Apri le foto di PARÉMI"]') !== null);

    // Coordinate (0,0) omesse: solo s-addr fa chiamata con nome+indirizzo; s-empty nessuna chiamata
    expect(requestedUrls).toEqual([
      "/api/places/photos?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010&limit=6",
    ]);
    expect(requestedUrls.some((u) => u.includes("lat=0") || u.includes("lng=0"))).toBe(false);

    // Click su miniatura copertina -> apre visore a 1 / 6 con largeUrl
    const thumbBtn = host.querySelector('button[aria-label="Apri le foto di PARÉMI"]')!;
    clicca(thumbBtn);

    let dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 6");
    expect((dialog.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe(
      sixPhotos[0]!.largeUrl,
    );

    // Next / Prev dentro il visore
    clicca(dialog.querySelector('button[aria-label="Foto successiva"]')!);
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("2 / 6");
    clicca(dialog.querySelector('button[aria-label="Foto precedente"]')!);
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 6");

    // Chiudi con Esc
    premiTasto(dialog, "Escape");
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    // Espandi la card -> galleria fino a 6 foto ESCLUDENDO la miniatura (dedup per URL → 5 foto)
    const expandBtn = host.querySelectorAll("button[aria-expanded]")[0]!;
    clicca(expandBtn);
    expect(host.textContent).toContain("Senza coordinate: non compare sulla mappa");
    const galleryBtns = [
      ...host.querySelectorAll('[data-stage-gallery="true"] button[aria-label^="Apri foto "]'),
    ];
    expect(galleryBtns).toHaveLength(5);
    const gallerySrcs = galleryBtns.map((btn) =>
      (btn.querySelector("img") as HTMLImageElement).getAttribute("src"),
    );
    expect(gallerySrcs).not.toContain(sixPhotos[0]!.url);
    expect(gallerySrcs).toEqual(sixPhotos.slice(1).map((p) => p.url));
    expect(host.querySelectorAll("button button")).toHaveLength(0);

    // Click sulla 3ª foto della galleria (foto #4 complessiva) -> apre visore a 4 / 6
    clicca(galleryBtns[2]!);
    dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("4 / 6");
    expect((dialog.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe(
      sixPhotos[3]!.largeUrl,
    );

    // Navigazione tastiera ArrowRight -> 5 / 6, poi pulsante Chiudi
    premiTasto(dialog, "ArrowRight");
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("5 / 6");
    clicca(dialog.querySelector('button[aria-label="Chiudi"]')!);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  test("lista foto vuota mostra fallback tile; errore di rete su /api/places/photos ripiega su stagePhotoUrl per la miniatura", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("Wawel")) {
        return new Response(JSON.stringify({ photos: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error("rete offline");
    }) as typeof fetch;

    const stageVuoto = makeStage({
      id: "s-vuoto",
      dayId: "d1",
      sortOrder: 0,
      activityTitle: "Wawel",
      locationAddress: "Wawel 5",
      lat: 50.0546,
      lng: 19.9354,
      icon: "🏰",
    });
    const stageOffline = makeStage({
      id: "s-offline",
      dayId: "d1",
      sortOrder: 1,
      activityTitle: "Stephansdom",
      locationAddress: "Stephansplatz 3",
      lat: 48.2085,
      lng: 16.3731,
    });

    const host = pannello({
      days: [makeDay({ id: "d1", title: "Giorno 1" })],
      stagesByDay: { d1: [stageVuoto, stageOffline] },
      documentsByStage: {},
    });

    // s-offline fa fallback su stagePhotoUrl(stage, 0) per la sola miniatura; s-vuoto resta su tile fallback
    await attendi(() => host.querySelector("li img") !== null);
    const items = [...host.querySelectorAll("li")];
    expect(items[0]!.querySelector("img")).toBeNull();
    expect(items[0]!.querySelector('[data-stage-photo-fallback="true"]')?.textContent).toContain("🏰");

    const offlineThumb = items[1]!.querySelector("img") as HTMLImageElement;
    expect(offlineThumb).not.toBeNull();
    expect(offlineThumb.getAttribute("src")).toBe(
      "/api/places/photo?name=Stephansdom&address=Stephansplatz%203&lat=48.2085&lng=16.3731&i=0",
    );
  });

  test("timeline verticale: orari text-data nel rail, linea hairline solo fra tappe e nota transit opzionale", () => {
    const withTransit = [
      makeStage({
        id: "t1",
        dayId: "d1",
        sortOrder: 0,
        activityTitle: "Stephansdom",
        timeSlot: "09:30 - 10:30",
        transit: "12 min a piedi",
      } as Partial<TripStage>),
      makeStage({
        id: "t2",
        dayId: "d1",
        sortOrder: 1,
        activityTitle: "Hofburg",
        timeSlot: "10:45",
      }),
    ];
    const host = pannello({
      days: [makeDay({ id: "d1", title: "Giorno 1" })],
      stagesByDay: { d1: withTransit },
      documentsByStage: {},
    });

    expect(host.querySelector('[data-trip-timeline="true"]')).not.toBeNull();
    const items = [...host.querySelectorAll("ul > li.stage-card")];
    expect(items).toHaveLength(2);

    // Orari mono nel rail
    const times = items.map((li) => li.querySelector('[data-stage-time="true"]')?.textContent);
    expect(times).toEqual(["09:3010:30", "10:45"]);
    expect(items[0]!.querySelector('[data-stage-time="true"] span')?.className).toContain("text-data");

    // Linea verticale presente solo sulla prima tappa (non sull'ultima)
    expect(items[0]!.querySelector('[data-stage-rail-line="true"]')).not.toBeNull();
    expect(items[1]!.querySelector('[data-stage-rail-line="true"]')).toBeNull();

    // Nota di trasferimento solo quando presente
    const transit = items[0]!.querySelector('[data-stage-transit="true"]');
    expect(transit?.textContent).toBe("12 min a piedi");
    expect(transit?.className).toContain("text-data");
    expect(transit?.className).toContain("text-muted");
    expect(items[1]!.querySelector('[data-stage-transit="true"]')).toBeNull();
  });

  test("viaggio senza giorni e giorno senza tappe: stati vuoti solo lettura", () => {
    const vuoto = pannello({ days: [], stagesByDay: {}, documentsByStage: {} });
    expect(vuoto.textContent).toContain("Questo viaggio è ancora vuoto");
    expect(vuoto.textContent).toContain("Chiedi al Pianificatore in chat");

    const senzaTappe = pannello({
      days: [makeDay()],
      stagesByDay: {},
      documentsByStage: {},
    });
    expect(senzaTappe.textContent).toContain("Nessuna tappa in questo giorno");
    expect(senzaTappe.textContent).toContain("Chiedi al Pianificatore");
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
