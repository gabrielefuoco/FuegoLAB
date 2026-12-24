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
import type { TripsPanel as TripsPanelType } from "../components/TripsPanel";
import type { TripDay, TripDocument, TripStage } from "../../types";
import type {
  LeafletAdapter,
  LeafletLikeLayerGroup,
  LeafletLikeMarker,
} from "../components/TripMap";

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
const { TripsPanel, edgeMask } = await import("../components/TripsPanel");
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
    anchorApprox: false,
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

function pannello(over: Partial<React.ComponentProps<typeof TripsPanelType>> = {}) {
  const props: React.ComponentProps<typeof TripsPanelType> = {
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
    const host = pannello();
    clicca(bottoneConTesto(host, "Giorno 2"));
    expect(host.textContent).toContain("Kazimierz");
    expect(host.textContent).not.toContain("Wawel");

    clicca(bottoneConTesto(host, "Mappa"));
    const slot = host.querySelector('[data-map-slot="trips"]')!;
    expect(slot).not.toBeNull();
    expect(slot.getAttribute("data-selected-day")).toBe("d2");
    expect(slot.querySelector('[data-trip-map-canvas="leaflet"]')).not.toBeNull();
    expect(slot.textContent).toContain("© OpenStreetMap contributors");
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

    // s1 ha coordinate+indirizzo+placeId → chiamata a /api/places/photos con placeId; s2 nulla → nessuna chiamata
    expect(requestedUrls).toEqual([
      "/api/places/photos?placeId=ChIJ-wawel&name=Wawel&address=Wawel%205%2C%20Cracovia&lat=50.0546&lng=19.9354&limit=10",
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
    const docsTitle = [...firstBodyWrap.querySelectorAll("p")].find(
      (p) => p.textContent?.trim() === "Documenti",
    )!;
    expect(docsTitle.className).not.toContain("uppercase");
    expect(docsTitle.className).not.toContain("tracking-wider");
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
      "/api/places/photos?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010&limit=10",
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

  test("campi luogo (ticket 251): indirizzo locale+EN, rating senza attribuzione, orari solo nel dettaglio, placeId nelle foto, posizione stimata", async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ photos: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const fullStage = makeStage({
      id: "p1",
      dayId: "d1",
      sortOrder: 0,
      activityTitle: "Partenone",
      locationAddress: "vecchio fallback",
      placeId: "ChIJ-parthenon",
      lat: 37.9715,
      lng: 23.7257,
      place: {
        name: "Partenone",
        addressLocal: "Διονυσίου Αρεοπαγίτου, Αθήνα",
        addressEn: "Dionysiou Areopagitou, Athens",
        hours: ["Lunedì: 08:00–20:00", "Martedì: 08:00–20:00"],
        rating: 4.6,
        reviews: 1487,
        photos: [],
        approx: false,
      },
    });
    const ratingOnlyStage = makeStage({
      id: "p2",
      dayId: "d1",
      sortOrder: 1,
      activityTitle: "Taverna",
      locationAddress: "Plaka 12",
      place: {
        name: "Taverna",
        addressLocal: "Plaka 12",
        addressEn: null,
        hours: null,
        rating: 4.2,
        reviews: null,
        photos: [],
        approx: false,
      },
    });
    const noRatingStage = makeStage({
      id: "p3",
      dayId: "d1",
      sortOrder: 2,
      activityTitle: "Parco",
      locationAddress: "Via del Parco",
      place: {
        name: "Parco",
        addressLocal: "Via del Parco",
        addressEn: "Via del Parco",
        hours: null,
        rating: null,
        reviews: null,
        photos: [],
        approx: false,
      },
    });

    const host = pannello({
      days: [
        makeDay({
          id: "d1",
          title: "Giorno 1",
          anchorApprox: true,
          anchorLat: 37.9755,
          anchorLng: 23.7348,
        }),
      ],
      stagesByDay: { d1: [fullStage, ratingOnlyStage, noRatingStage] },
      documentsByStage: {},
    });

    await attendi(() => requestedUrls.length > 0);
    expect(requestedUrls[0]).toContain("placeId=ChIJ-parthenon");

    // «posizione stimata» visibile nell'header del giorno con Chip warning quando anchorApprox && anchorLat != null
    const anchorBadge = host.querySelector('[data-anchor-approx="true"]')!;
    expect(anchorBadge.textContent).toBe("posizione stimata");
    expect(anchorBadge.className).toContain("bg-warning-soft");
    expect(anchorBadge.className).toContain("text-warning");
    expect(anchorBadge.className).toContain("rounded-control");

    const items = [...host.querySelectorAll("ul > li.stage-card")];
    // Indirizzo locale principale + EN secondario in card
    expect(items[0]!.textContent).toContain("Διονυσίου Αρεοπαγίτου, Αθήνα");
    expect(items[0]!.querySelector('[data-stage-address-secondary="true"]')?.textContent).toBe(
      "Dionysiou Areopagitou, Athens",
    );
    // Rating + recensioni in text-data senza attribuzione Google
    const ratingEl = items[0]!.querySelector('[data-stage-rating="true"]')!;
    expect(ratingEl.textContent).toBe("★ 4,6 · 1.487 recensioni");
    expect(ratingEl.className).toContain("text-data");
    expect(ratingEl.className).not.toContain("text-micro");
    expect(host.textContent).not.toContain("Dati Google");

    // Rating senza recensioni → niente «·» orfano
    expect(items[1]!.querySelector('[data-stage-rating="true"]')?.textContent).toBe("★ 4,2");
    expect(items[1]!.querySelector('[data-stage-address-secondary="true"]')).toBeNull();

    // Rating assente → nessun nodo rating e nessuna stella/virgola orfana
    expect(items[2]!.querySelector('[data-stage-rating="true"]')).toBeNull();
    expect(items[2]!.querySelector('[data-stage-address-secondary="true"]')).toBeNull();
    expect(items[2]!.textContent).not.toContain("★");

    // Orari nel dettaglio (body chiuso ha inert): apro la card per verificare
    const firstBody = items[0]!.querySelector('[data-stage-body="true"]')!;
    expect(firstBody.hasAttribute("inert")).toBe(true);
    const hoursBlock = firstBody.querySelector('[data-stage-hours="true"]');
    expect(hoursBlock).not.toBeNull();
    // Fuori dal dettaglio (header button) non devono comparire gli orari
    const headerBtn = items[0]!.querySelector("button[aria-expanded]")!;
    expect(headerBtn.textContent).not.toContain("Lunedì: 08:00–20:00");

    clicca(headerBtn);
    expect(firstBody.hasAttribute("inert")).toBe(false);
    expect(hoursBlock!.textContent).toContain("Orari di apertura");
    expect(hoursBlock!.textContent).toContain("Lunedì: 08:00–20:00");
    expect(hoursBlock!.textContent).toContain("Martedì: 08:00–20:00");
    // Tipografia dati: titolo orari senza uppercase/tracking-wider, righe in text-data
    const hoursTitle = hoursBlock!.querySelector("p")!;
    expect(hoursTitle.className).not.toContain("uppercase");
    expect(hoursTitle.className).not.toContain("tracking-wider");
    const hourRows = [...hoursBlock!.querySelectorAll("li")];
    expect(hourRows).toHaveLength(2);
    for (const row of hourRows) {
      expect(row.className).toContain("text-data");
      expect(row.className).not.toContain("text-micro");
    }
  });

  test("senza anchorApprox (o senza anchorLat) non mostra l'etichetta «posizione stimata»", () => {
    const host = pannello({
      days: [
        makeDay({
          id: "d1",
          title: "Giorno 1",
          anchorApprox: true,
          anchorLat: null,
        }),
      ],
      stagesByDay: { d1: [] },
      documentsByStage: {},
    });
    expect(host.querySelector('[data-anchor-approx="true"]')).toBeNull();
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

// ── mappa del viaggio (ticket 250): Leaflet + OSM, marker, polilinee, link ──

interface FakeMarkerEntry {
  latlng: [number, number];
  title?: string;
  zIndexOffset?: number;
  icon: {
    className?: string;
    html?: HTMLElement | string;
    iconSize?: [number, number];
    iconAnchor?: [number, number];
    popupAnchor?: [number, number];
  } | null;
  popup: HTMLElement | string | null;
}

interface FakePolylineEntry {
  latlngs: Array<[number, number]>;
  options?: { color?: string; opacity?: number; weight?: number };
}

function fakeLeaflet() {
  const log = {
    maps: [] as Array<{ element: HTMLElement; options?: Record<string, unknown> }>,
    tileLayers: [] as Array<{ url: string; options?: Record<string, unknown> }>,
    markers: [] as FakeMarkerEntry[],
    polylines: [] as FakePolylineEntry[],
    fitBounds: [] as Array<{ bounds: Array<[number, number]>; options?: { padding?: [number, number] } }>,
    setViews: [] as Array<{ center: [number, number]; zoom: number }>,
    cleared: 0,
    removed: 0,
  };

  const layerGroup: LeafletLikeLayerGroup = {
    addTo() {
      return layerGroup;
    },
    clearLayers() {
      log.cleared += 1;
      log.markers = [];
      log.polylines = [];
    },
    remove() {},
  };

  const adapter: LeafletAdapter = {
    map(element, options) {
      log.maps.push({ element, options });
      return {
        setView(center, zoom) {
          log.setViews.push({ center, zoom });
        },
        fitBounds(bounds, fitOptions) {
          log.fitBounds.push({
            bounds: bounds as Array<[number, number]>,
            options: fitOptions,
          });
        },
        remove() {
          log.removed += 1;
        },
      };
    },
    tileLayer(url, options) {
      log.tileLayers.push({ url, options });
      return { addTo() {} };
    },
    layerGroup() {
      return layerGroup;
    },
    divIcon(options) {
      return options;
    },
    marker(latlng, options) {
      const entry: FakeMarkerEntry = {
        latlng,
        title: options?.title,
        zIndexOffset: options?.zIndexOffset,
        icon: (options?.icon as FakeMarkerEntry["icon"]) ?? null,
        popup: null,
      };
      const handle: LeafletLikeMarker = {
        bindPopup(content) {
          entry.popup = content;
          return handle;
        },
        addTo() {
          log.markers.push(entry);
        },
      };
      return handle;
    },
    polyline(latlngs, options) {
      return {
        addTo() {
          log.polylines.push({ latlngs, options });
        },
      };
    },
    latLngBounds(latlngs) {
      return latlngs;
    },
  };

  return { adapter, log };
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

describe("TripMap — Leaflet + OSM (ticket 250)", () => {
  test("tile OSM, attribuzione, marker numerati e colorati, popup, polilinea, fit-bounds e link al giro", () => {
    const { adapter, log } = fakeLeaflet();
    const host = monta(
      <TripMap
        days={mapDays}
        stagesByDay={mapStages}
        selectedDay={mapDays[0]!}
        leaflet={adapter}
      />,
    );

    expect(log.maps).toHaveLength(1);
    expect(log.tileLayers).toHaveLength(1);
    expect(log.tileLayers[0]!.url).toContain("tile.openstreetmap.org/{z}/{x}/{y}.png");
    expect(host.textContent).toContain("© OpenStreetMap contributors");

    // Marker: solo le tappe con coordinate, numerate come la timeline (il buco resta).
    expect(log.markers.map((entry) => entry.latlng)).toEqual([
      [50.05, 19.93],
      [50.06, 19.94],
    ]);
    const bottoni = log.markers.map((entry) => entry.icon!.html as HTMLButtonElement);
    expect(bottoni.map((bottone) => bottone.textContent)).toEqual(["1", "3"]);
    expect(bottoni.map((bottone) => bottone.dataset.tripMarker)).toEqual(["d1:s1", "d1:s3"]);
    expect(bottoni[0]!.getAttribute("aria-label")).toBe("Tappa 1: Wawel");
    expect(bottoni[0]!.style.backgroundColor).not.toBe("");

    // Polilinea del giorno con i punti in ordine e il colore del giorno.
    expect(log.polylines).toHaveLength(1);
    expect(log.polylines[0]!.latlngs).toEqual([
      [50.05, 19.93],
      [50.06, 19.94],
    ]);
    expect(log.polylines[0]!.options?.color).toBe(DAY_COLORS[0]);

    // Fit-bounds automatico sul giorno selezionato.
    expect(log.fitBounds).toHaveLength(1);
    expect(log.fitBounds[0]!.bounds).toEqual([
      [50.05, 19.93],
      [50.06, 19.94],
    ]);
    expect(log.fitBounds[0]!.options?.padding).toEqual([48, 48]);

    // «Percorso del giorno»: link con i waypoint delle tappe con coordinate.
    const routeLink = host.querySelector('[data-map-day-route="true"]')!;
    expect(routeLink.textContent).toContain("Percorso del giorno");
    expect(routeLink.getAttribute("href")).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=50.05,19.93&destination=50.06,19.94",
    );

    // Popup: nome, orario, indirizzo, descrizione e link a Google Maps.
    const popup = log.markers[0]!.popup as HTMLElement;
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

    // Niente legenda sotto la mappa: i giorni si scelgono dalle linguette in cima al pannello.
    expect(host.querySelectorAll("[data-day-legend]")).toHaveLength(0);
    // Il viaggio intero resta come riga di recap, senza una seconda mappa.
    const recap = host.querySelector('[data-trip-recap="true"]');
    expect(recap?.textContent).toBe("Tutto il viaggio: 2 giorni · 5 tappe");
    // La tappa senza coordinate resta fuori dalla mappa e si segnala.
    expect(host.textContent).toContain("1 tappa senza coordinate");
  });

  test("filtro Giorno / Tutto il viaggio con SegmentedControl e callback onSelectDay sui marker", () => {
    const selectedDays: string[] = [];
    const { adapter, log } = fakeLeaflet();
    const host = monta(
      <TripMap
        days={mapDays}
        stagesByDay={mapStages}
        selectedDay={mapDays[1]!}
        onSelectDay={(id) => selectedDays.push(id)}
        leaflet={adapter}
      />,
    );
    const slot = host.querySelector('[data-map-slot="trips"]')!;
    // Default = "day": solo le tappe del giorno selezionato.
    expect(slot.getAttribute("data-map-scope")).toBe("day");
    expect(log.markers.map((entry) => entry.title)).toEqual(["Kazimierz", "Schindler"]);
    expect(log.polylines).toHaveLength(1);

    // Passo a "Tutto il viaggio": marker, polilinee e fit-bounds di tutti i giorni.
    clicca(bottoneConTesto(host, "Tutto il viaggio"));
    expect(slot.getAttribute("data-map-scope")).toBe("trip");
    expect(log.markers.map((entry) => entry.title)).toEqual([
      "Wawel",
      "Rynek",
      "Kazimierz",
      "Schindler",
    ]);
    expect(log.polylines).toHaveLength(2);
    expect(log.fitBounds[log.fitBounds.length - 1]!.bounds).toEqual([
      [50.05, 19.93],
      [50.06, 19.94],
      [50.04, 19.95],
      [50.03, 19.96],
    ]);

    // Clic su un marker di un altro giorno chiama onSelectDay.
    const d1MarkerBtn = log.markers[0]!.icon!.html as HTMLButtonElement;
    clicca(d1MarkerBtn);
    expect(selectedDays).toEqual(["d1"]);

    // Torno a "Giorno": torna a mostrare solo il giorno selezionato.
    clicca(bottoneConTesto(host, "Giorno"));
    expect(slot.getAttribute("data-map-scope")).toBe("day");
    expect(log.markers.map((entry) => entry.title)).toEqual(["Kazimierz", "Schindler"]);
  });

  test("singola tappa usa setView; nessuna tappa con coordinate mostra stato vuoto", () => {
    const { adapter, log } = fakeLeaflet();
    monta(
      <TripMap
        days={[mapDays[0]!]}
        stagesByDay={{
          d1: [makeStage({ id: "only", lat: 41.9, lng: 12.5, activityTitle: "Colosseo" })],
        }}
        selectedDay={mapDays[0]!}
        leaflet={adapter}
      />,
    );
    expect(log.setViews).toEqual([{ center: [41.9, 12.5], zoom: 14 }]);
    expect(log.fitBounds).toHaveLength(0);

    act(() => radice?.unmount());
    radice = null;

    const empty = fakeLeaflet();
    const host = monta(
      <TripMap
        days={[mapDays[0]!]}
        stagesByDay={{ d1: [makeStage({ id: "none", activityTitle: "Ignota" })] }}
        selectedDay={mapDays[0]!}
        leaflet={empty.adapter}
      />,
    );
    expect(empty.log.markers).toHaveLength(0);
    expect(host.textContent).toContain("Nessuna tappa con coordinate da mostrare");
    // Il popup mostra indirizzo locale principale + EN secondario se presente
    act(() => radice?.unmount());
    radice = null;

    const popupDay = makeDay({
      id: "d1",
      title: "Giorno 1",
      anchorApprox: true,
      anchorAddress: "Syntagma Square, Athens",
      anchorLat: 37.9755,
      anchorLng: 23.7348,
    });
    const { adapter: a2, log: l2 } = fakeLeaflet();
    const h2 = monta(
      <TripMap
        days={[popupDay]}
        stagesByDay={{
          d1: [
            makeStage({
              id: "p1",
              dayId: "d1",
              activityTitle: "Acropoli",
              lat: 37.9715,
              lng: 23.7257,
              place: {
                name: "Acropoli",
                addressLocal: "Ακρόπολη, Αθήνα",
                addressEn: "Acropolis, Athens",
                hours: null,
                rating: 4.8,
                reviews: 50000,
                photos: [],
                approx: false,
              },
            }),
            makeStage({
              id: "p-no-coords",
              dayId: "d1",
              activityTitle: "Tappa senza coordinate",
            }),
          ],
        }}
        selectedDay={popupDay}
        leaflet={a2}
      />,
    );
    const p2 = l2.markers[0]!.popup as HTMLElement;
    expect(p2.querySelector('[data-trip-popup-address="primary"]')?.textContent).toBe(
      "Ακρόπολη, Αθήνα",
    );
    expect(p2.querySelector('[data-trip-popup-address="secondary"]')?.textContent).toBe(
      "Acropolis, Athens",
    );
    // Pin approssimativo dell'ancora distinto (offset, zIndexOffset, tooltip e popup con indirizzo);
    // la tappa senza coordinate resta senza pin.
    expect(l2.markers).toHaveLength(2);
    const anchorMarker = l2.markers[1]!;
    expect(anchorMarker.latlng).toEqual([37.9755, 23.7348]);
    expect(anchorMarker.zIndexOffset).toBe(500);
    expect(anchorMarker.icon?.iconAnchor).toEqual([22, 26]);
    expect(anchorMarker.icon?.popupAnchor).toEqual([-8, -26]);
    expect(anchorMarker.title).toContain("posizione stimata");
    expect(anchorMarker.title).toContain("Syntagma Square, Athens");
    const anchorPin = anchorMarker.icon!.html as HTMLButtonElement;
    expect(anchorPin.dataset.anchorApprox).toBe("true");
    expect(anchorPin.getAttribute("aria-label")).toBe("posizione stimata");
    expect(anchorPin.title).toContain("posizione stimata");
    expect(anchorPin.title).toContain("Syntagma Square, Athens");
    expect(anchorPin.className).toContain("border-dashed");
    expect(anchorPin.className).toContain("border-warning");
    expect(anchorPin.className).toContain("ring-surface");
    const anchorPopup = anchorMarker.popup as HTMLElement;
    expect(anchorPopup.textContent).toContain("posizione stimata");
    expect(anchorPopup.querySelector('[data-anchor-popup-address="true"]')?.textContent).toBe(
      "Syntagma Square, Athens",
    );

    // Badge «posizione stimata» usa Chip tone="warning"
    const mapAnchorBadge = h2.querySelector('[data-anchor-approx="true"]')!;
    expect(mapAnchorBadge.textContent).toBe("posizione stimata");
    expect(mapAnchorBadge.className).toContain("bg-warning-soft");
    expect(mapAnchorBadge.className).toContain("text-warning");
    expect(mapAnchorBadge.className).toContain("rounded-control");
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
