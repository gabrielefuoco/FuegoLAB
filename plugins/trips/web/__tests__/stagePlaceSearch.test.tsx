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
import type { TripDay, TripStage } from "../../types";
import type { StageFormValues } from "../components/StageEditSheet";

// Stesso rimedio di `tripsView.test.tsx`: Radix congela `useLayoutEffect` se un test
// precedente ha importato React prima che `dom.ts` registrasse `document`.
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
const { StageEditSheet } = await import("../components/StageEditSheet");

/**
 * Il campo Luogo della tappa: autocompletamento sulla rotta
 * `GET /api/trips/places/search` (proxy Places), debounce, lista di suggerimenti e
 * coordinate che finiscono nel form quando si sceglie un suggerimento.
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

async function attendi(condizione: () => boolean, timeoutMs = 4000): Promise<void> {
  const scadenza = Date.now() + timeoutMs;
  while (Date.now() < scadenza) {
    if (condizione()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error("Condizione non raggiunta");
}

/** Scrive in un input controllato da React (setter nativo + evento `input`). */
function scrivi(input: HTMLInputElement, valore: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, valore);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function invia(form: HTMLFormElement) {
  act(() => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function makeDay(): TripDay {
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
  };
}

function makeStage(over: Partial<TripStage> = {}): TripStage {
  return {
    id: "s1",
    dayId: "d1",
    sortOrder: 0,
    timeSlot: null,
    icon: null,
    activityTitle: "Wawel",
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

const SUGGERIMENTI = {
  results: [
    {
      name: "Castello del Wawel",
      address: "Wawel 5, 31-001 Cracovia, Polonia",
      lat: 50.0546,
      lng: 19.9354,
      placeId: "place-wawel",
    },
    {
      name: "Sukiennice",
      address: "Rynek Główny, Cracovia, Polonia",
      lat: 50.0617,
      lng: 19.9373,
      placeId: "place-sukiennice",
    },
  ],
};

function placesFinto(risposta: () => Response): { chiamate: string[] } {
  const chiamate: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    chiamate.push(String(input));
    return risposta();
  }) as typeof fetch;
  return { chiamate };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function campoLuogo(): HTMLInputElement {
  const input = document.body.querySelector<HTMLInputElement>('input[role="combobox"]');
  if (!input) throw new Error("Campo Luogo non trovato");
  return input;
}

function campo(giaContent: string): HTMLInputElement {
  const trovato = [...document.body.querySelectorAll<HTMLInputElement>("input")].find(
    (input) => input.placeholder === giaContent,
  );
  if (!trovato) throw new Error(`Campo con placeholder «${giaContent}» non trovato`);
  return trovato;
}

function montaFoglio(onSubmit: (values: StageFormValues) => void, stage: TripStage | null = null) {
  return monta(
    <StageEditSheet
      open
      stage={stage}
      dayId="d1"
      instanceId="viaggio-a"
      days={[makeDay()]}
      busy={false}
      onClose={() => {}}
      onSubmit={onSubmit}
      onDelete={() => {}}
    />,
  );
}

describe("campo Luogo della tappa: autocompletamento Places", () => {
  test("digitando arrivano i suggerimenti; sceglierne uno compila il luogo e porta lat/lng", async () => {
    const { chiamate } = placesFinto(() => jsonResponse(SUGGERIMENTI));
    const inviati: StageFormValues[] = [];
    montaFoglio((values) => inviati.push(values));

    scrivi(campoLuogo(), "Wawel");

    await attendi(() => document.body.querySelector('[role="listbox"]') !== null);
    expect(chiamate).toHaveLength(1);
    expect(chiamate[0]).toContain("/api/trips/places/search?");
    expect(chiamate[0]).toContain("instance=viaggio-a");
    expect(chiamate[0]).toContain("q=Wawel");

    const opzioni = [...document.body.querySelectorAll('[role="option"]')];
    expect(opzioni).toHaveLength(2);
    expect(opzioni[0]!.textContent).toContain("Castello del Wawel");
    expect(opzioni[0]!.textContent).toContain("Wawel 5, 31-001 Cracovia, Polonia");
    expect(
      document.body.querySelector('[role="listbox"]')?.getAttribute("aria-label"),
    ).toBe("Suggerimenti per il luogo");
    expect(campoLuogo().getAttribute("aria-expanded")).toBe("true");

    // Click sul suggerimento: il campo si riempie con l'indirizzo, la lista si chiude.
    act(() => {
      opzioni[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(campoLuogo().value).toBe("Wawel 5, 31-001 Cracovia, Polonia");
    await attendi(() => document.body.querySelector('[role="listbox"]') === null);
    expect(document.body.querySelectorAll('[role="option"]')).toHaveLength(0);
    // Nessuna seconda ricerca: l'indirizzo scelto non si ricerca di nuovo.
    expect(chiamate).toHaveLength(1);

    scrivi(campo("Es. Castello del Wawel"), "Castello del Wawel");
    invia(document.body.querySelector<HTMLFormElement>("#trip-stage-form")!);

    expect(inviati).toHaveLength(1);
    expect(inviati[0]).toEqual({
      activityTitle: "Castello del Wawel",
      timeSlot: "",
      icon: "",
      locationAddress: "Wawel 5, 31-001 Cracovia, Polonia",
      description: "",
      subSteps: [],
      dayId: "d1",
      lat: 50.0546,
      lng: 19.9354,
      placeChanged: false,
    });
  });

  test("scrivendo a mano senza scegliere: nessun suggerimento, il form resta salvabile", async () => {
    placesFinto(() => jsonResponse({ results: [] }));
    const inviati: StageFormValues[] = [];
    montaFoglio((values) => inviati.push(values));

    scrivi(campoLuogo(), "Un posto che non esiste");
    await attendi(() => document.body.textContent?.includes("Nessun posto trovato") === true);
    expect(document.body.querySelector('[role="listbox"]')).toBeNull();

    scrivi(campo("Es. Castello del Wawel"), "Tappa a caso");
    invia(document.body.querySelector<HTMLFormElement>("#trip-stage-form")!);

    expect(inviati).toHaveLength(1);
    expect(inviati[0]).toEqual({
      activityTitle: "Tappa a caso",
      timeSlot: "",
      icon: "",
      locationAddress: "Un posto che non esiste",
      description: "",
      subSteps: [],
      dayId: "d1",
      lat: null,
      lng: null,
      placeChanged: true,
    });
  });

  test("errore di rete discreto: «Ricerca posti non disponibile», niente crash", async () => {
    globalThis.fetch = (async () => {
      throw new Error("rete giù");
    }) as typeof fetch;
    const inviati: StageFormValues[] = [];
    montaFoglio((values) => inviati.push(values));

    scrivi(campoLuogo(), "Wawel");
    await attendi(
      () => document.body.textContent?.includes("Ricerca posti non disponibile") === true,
    );
    expect(document.body.querySelector('[role="option"]')).toBeNull();

    // La tappa si salva comunque: il server geocodifica (o la salva senza coordinate).
    scrivi(campo("Es. Castello del Wawel"), "Wawel");
    invia(document.body.querySelector<HTMLFormElement>("#trip-stage-form")!);
    expect(inviati).toHaveLength(1);
  });

  test("meno di 2 caratteri: nessuna chiamata alla ricerca", async () => {
    const { chiamate } = placesFinto(() => jsonResponse(SUGGERIMENTI));
    montaFoglio(() => {});

    scrivi(campoLuogo(), "W");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(chiamate).toHaveLength(0);
    expect(document.body.querySelector('[role="listbox"]')).toBeNull();
  });

  test("tappa esistente con coordinate: nessuna ricerca, il luogo non tocca le coordinate", async () => {
    const { chiamate } = placesFinto(() => jsonResponse(SUGGERIMENTI));
    const inviati: StageFormValues[] = [];
    montaFoglio(
      (values) => inviati.push(values),
      makeStage({
        locationAddress: "Wawel 5, Cracovia",
        lat: 50.0546,
        lng: 19.9354,
      }),
    );

    expect(campoLuogo().value).toBe("Wawel 5, Cracovia");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(chiamate).toHaveLength(0);

    invia(document.body.querySelector<HTMLFormElement>("#trip-stage-form")!);
    expect(inviati[0]).toEqual({
      activityTitle: "Wawel",
      timeSlot: "",
      icon: "",
      locationAddress: "Wawel 5, Cracovia",
      description: "",
      subSteps: [],
      dayId: "d1",
      lat: 50.0546,
      lng: 19.9354,
      placeChanged: false,
    });
  });
});
