import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { clearArtifactDraft, getArtifactDraft } from "@/core/artifacts/chatDraft";
import type { WidgetAction } from "../types";

function resetDomUrl() {
  (window as unknown as { happyDOM?: { setURL: (url: string) => void } }).happyDOM?.setURL(
    "http://localhost:3000/",
  );
}
resetDomUrl();

const { AuthProvider } = await import("@/core/auth/AuthContext");
const { ThemeProvider } = await import("@/core/theme/ThemeProvider");
const { default: OpenUIRenderer } = await import("../OpenUIRenderer");

let root: Root | null = null;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  resetDomUrl();
  clearArtifactDraft();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
  clearArtifactDraft();
});

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await flush(25);
    if (predicate()) return;
  }
  throw new Error("Timeout in attesa della condizione UI");
}

describe("PlacesCarousel OpenUI widget (D16 / T14)", () => {
  const SPEC = [
    'root = PlacesCarousel("Colazione francese in centro — Vienna", "Innere Stadt (1010 Wien)", "", [PlaceCard("PARÉMI", 4.6, "7,50–9 €", "7:30–18 mar–sab", "Bäckerstraße 10", "Boulangerie dietro Stephansdom", 48.2086, 16.3757), PlaceCard("Kaffeeküche", 0, "", "7–19 lun–ven", "Schottentor Passage 8", "Caffè Tribeka", 48.2131, 16.3612)])',
  ].join("\n");

  const LEGACY_DAYS_SPEC = [
    'root = PlacesCarousel("Colazione francese in centro — Vienna", "Innere Stadt (1010 Wien)", "Giorno 1|Giorno 2|Giorno 3", [PlaceCard("PARÉMI", 4.6, "7,50–9 €", "7:30–18 mar–sab", "Bäckerstraße 10", "Boulangerie dietro Stephansdom", 48.2086, 16.3757)])',
  ].join("\n");

  test("parsa terzo argomento vuoto (T15), mostra Maps ↗ e Menziona in chat (scrive nel draft senza inviare)", async () => {
    const errors: string[] = [];
    const actions: WidgetAction[] = [];
    let successCount = 0;

    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <AuthProvider>
          <ThemeProvider>
            <OpenUIRenderer
              response={SPEC}
              onAction={(event) => actions.push(event as WidgetAction)}
              onParseError={(msg) => errors.push(msg)}
              onParseSuccess={() => {
                successCount += 1;
              }}
            />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await waitFor(() => host.querySelector('img[alt="PARÉMI"]') !== null);

    expect(errors).toEqual([]);
    expect(successCount >= 1).toBe(true);
    expect(host.textContent).toContain("Colazione francese in centro — Vienna");
    expect(host.textContent).toContain("2 posti");
    expect(host.textContent).toContain("PARÉMI");
    expect(host.textContent).toContain("★ 4.6");
    expect(host.textContent).toContain("7,50–9 €");
    expect(host.textContent).toContain("Bäckerstraße 10");
    expect(host.textContent).toContain("7:30–18 mar–sab");
    expect(host.textContent).toContain("Kaffeeküche");
    expect(host.textContent).not.toContain("★ 0.0");

    // Niente chip-giorno né barra azione né footerHint
    expect(host.textContent).not.toContain("Chiedi all'agente");
    expect(host.textContent).not.toContain("Tocca un giorno");
    expect(host.querySelector('[role="region"]')).toBeNull();

    // Link Maps esterno sulla prima card
    const paremiImg = host.querySelector('img[alt="PARÉMI"]') as HTMLImageElement;
    expect(paremiImg.getAttribute("src")).toBe(
      "/api/places/photo?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010&lat=48.2086&lng=16.3757&i=0",
    );
    const paremiCard = paremiImg.closest("article")!;
    const mapsLink = paremiCard.querySelector(
      'a[href^="https://www.google.com/maps/search/"]',
    ) as HTMLAnchorElement;
    expect(mapsLink).not.toBeNull();
    expect(mapsLink.getAttribute("target")).toBe("_blank");
    expect(mapsLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(mapsLink.getAttribute("href")).toBe(
      "https://www.google.com/maps/search/?api=1&query=PAR%C3%89MI%2C%20B%C3%A4ckerstra%C3%9Fe%2010",
    );

    // Click su «Menziona in chat» -> scrive nel draft del core, NON emette azioni di invio
    const mentionBtn = [...paremiCard.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Menziona in chat"),
    ) as HTMLButtonElement;
    expect(mentionBtn).not.toBeNull();
    act(() => mentionBtn.click());
    await flush(10);

    expect(actions).toEqual([]);
    expect(getArtifactDraft()?.text).toBe(
      "Aggiungi PARÉMI, Bäckerstraße 10 al giorno __ alle __",
    );
  });

  test("accetta anche messaggi legacy con days popolato ma non renderizza chip-giorno", async () => {
    const errors: string[] = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <AuthProvider>
          <ThemeProvider>
            <OpenUIRenderer
              response={LEGACY_DAYS_SPEC}
              onParseError={(msg) => errors.push(msg)}
            />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await waitFor(() => host.querySelector('img[alt="PARÉMI"]') !== null);

    expect(errors).toEqual([]);
    expect(host.textContent).not.toContain("Giorno 1");
    expect(host.textContent).not.toContain("Giorno 2");
    expect(host.textContent).not.toContain("Giorno 3");
    expect(host.textContent).not.toContain("Chiedi all'agente");
  });

  test("fallback foto su onError sostituisce img con tile di ripiego e funziona anche dentro Card", async () => {
    const errors: string[] = [];
    const insideCardSpec = [
      'root = Card([head, places])',
      'head = CardHeader("Locali", "Selezione")',
      'places = PlacesCarousel("Caffè", "Centro", "", [PlaceCard("PARÉMI", 4.6, "8 €", "8–18", "Bäckerstraße 10", "Boulangerie", 48.2086, 16.3757)])',
    ].join("\n");

    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <AuthProvider>
          <ThemeProvider>
            <OpenUIRenderer
              response={insideCardSpec}
              onParseError={(msg) => errors.push(msg)}
            />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await waitFor(() => host.querySelector('img[alt="PARÉMI"]') !== null);

    expect(errors).toEqual([]);
    const img = host.querySelector('img[alt="PARÉMI"]') as HTMLImageElement;
    expect(img).not.toBeNull();

    act(() => {
      img.dispatchEvent(new Event("error"));
    });
    await flush(10);

    expect(host.querySelector('img[alt="PARÉMI"]')).toBeNull();
    expect(host.querySelector('[data-place-photo-fallback="true"]')).not.toBeNull();
  });

  test("non duplica il conteggio nel sottotitolo e gestisce Menziona senza indirizzo", async () => {
    const errors: string[] = [];
    const edgeSpec = [
      'root = PlacesCarousel("Colazioni a Lisbona", "Baixa e Alfama · 2 posti", "", [PlaceCard("Fábrica da Nata", 4.7, "€", "8–23", "", "Pastel de nata", 38.715, -9.142), PlaceCard("Copenhagen Coffee Lab", 4.5, "€€", "8–18", "Rua Nova da Piedade 10", "Specialty coffee", 38.714, -9.151)])',
    ].join("\n");

    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <AuthProvider>
          <ThemeProvider>
            <OpenUIRenderer
              response={edgeSpec}
              onParseError={(msg) => errors.push(msg)}
            />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await waitFor(() => host.querySelector('img[alt="Fábrica da Nata"]') !== null);

    expect(errors).toEqual([]);
    expect(host.textContent).toContain("Baixa e Alfama · 2 posti");
    expect(host.textContent).not.toContain("2 posti · 2 posti");

    const firstCard = host.querySelector('img[alt="Fábrica da Nata"]')!.closest("article")!;
    const mentionBtn = [...firstCard.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Menziona in chat"),
    ) as HTMLButtonElement;
    act(() => mentionBtn.click());
    expect(getArtifactDraft()?.text).toBe("Aggiungi Fábrica da Nata al giorno __ alle __");
  });

  test("lat=0,lng=0 omette le coordinate e usa name+address oppure solo name; onError mantiene il fallback", async () => {
    const errors: string[] = [];
    const noCoordsSpec = [
      'root = PlacesCarousel("Vienna", "Senza coordinate", "", [PlaceCard("PARÉMI", 4.6, "8 €", "8–18", "Bäckerstraße 10, 1010 Wien", "Boulangerie", 0, 0), PlaceCard("Kaffeeküche", 0, "", "", "", "Caffè", 0, 0)])',
    ].join("\n");

    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <AuthProvider>
          <ThemeProvider>
            <OpenUIRenderer
              response={noCoordsSpec}
              onParseError={(msg) => errors.push(msg)}
            />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await waitFor(() => host.querySelector('img[alt="PARÉMI"]') !== null);

    expect(errors).toEqual([]);
    const withAddress = host.querySelector('img[alt="PARÉMI"]') as HTMLImageElement;
    expect(withAddress.getAttribute("src")).toBe(
      "/api/places/photo?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010%2C%201010%20Wien&i=0",
    );

    const nameOnly = host.querySelector('img[alt="Kaffeeküche"]') as HTMLImageElement;
    expect(nameOnly.getAttribute("src")).toBe(
      "/api/places/photo?name=Kaffeek%C3%BCche&i=0",
    );

    act(() => {
      withAddress.dispatchEvent(new Event("error"));
    });
    await flush(10);
    expect(host.querySelector('img[alt="PARÉMI"]')).toBeNull();
    expect(host.querySelector('[data-place-photo-fallback="true"]')).not.toBeNull();
  });

  test("griglia container query 2/3/4 colonne con @container sull'antenato, mai sulla griglia stessa", async () => {
    const errors: string[] = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <AuthProvider>
          <ThemeProvider>
            <OpenUIRenderer response={SPEC} onParseError={(msg) => errors.push(msg)} />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await waitFor(() => host.querySelector('[data-places-grid="true"]') !== null);

    expect(errors).toEqual([]);
    expect(host.querySelectorAll("button button")).toHaveLength(0);

    const container = host.querySelector('[data-places-carousel-container="true"]')!;
    const grid = host.querySelector('[data-places-grid="true"]')!;
    expect(container.className.split(/\s+/)).toContain("@container");
    expect(grid.className.split(/\s+/)).not.toContain("@container");

    const gridClasses = grid.className.split(/\s+/);
    expect(gridClasses).toContain("@[560px]:grid");
    expect(gridClasses).toContain("@[560px]:grid-cols-2");
    expect(gridClasses).toContain("@[760px]:grid-cols-3");
    expect(gridClasses).toContain("@[1200px]:grid-cols-4");
    expect(gridClasses).toContain("@[560px]:overflow-visible");
    expect(gridClasses).toContain("@[560px]:pb-0");

    const scrollHint = [...host.querySelectorAll("span")].find((s) =>
      s.textContent?.includes("scorri"),
    )!;
    expect(scrollHint.className.split(/\s+/)).toContain("@[560px]:hidden");
  });

  test("click su foto apre PhotoViewer con più foto da /api/places/photos, navigazione e ripristino focus alla chiusura", async () => {
    const calls: Array<{ url: string; credentials?: RequestCredentials }> = [];
    const photosPayload = [
      {
        url: "/api/places/photo?name=PAR%C3%89MI&i=0",
        largeUrl: "/api/places/photo?name=PAR%C3%89MI&i=0&large=1",
      },
      {
        url: "/api/places/photo?name=PAR%C3%89MI&i=1",
        largeUrl: "/api/places/photo?name=PAR%C3%89MI&i=1&large=1",
      },
      {
        url: "/api/places/photo?name=PAR%C3%89MI&i=2",
        largeUrl: "/api/places/photo?name=PAR%C3%89MI&i=2&large=1",
      },
    ];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), credentials: init?.credentials });
      return new Response(JSON.stringify({ photos: photosPayload }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <AuthProvider>
          <ThemeProvider>
            <OpenUIRenderer response={SPEC} />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await waitFor(() => host.querySelector('img[alt="PARÉMI"]') !== null);

    const photoTrigger = host.querySelector(
      'button[aria-label="Apri le foto di PARÉMI"]',
    ) as HTMLButtonElement;
    photoTrigger.focus();
    act(() => {
      photoTrigger.click();
    });

    await waitFor(() => document.body.querySelector('[role="dialog"]') !== null);
    expect(calls).toEqual([
      {
        url: "/api/places/photos?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010&lat=48.2086&lng=16.3757&limit=10",
        credentials: "include",
      },
    ]);

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 3");
    expect((dialog.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe(
      photosPayload[0]!.largeUrl,
    );
    expect((dialog.querySelector("img") as HTMLImageElement).getAttribute("alt")).toBe(
      "PARÉMI, foto 1",
    );

    const nextBtn = dialog.querySelector('button[aria-label="Foto successiva"]') as HTMLButtonElement;
    act(() => nextBtn.click());
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("2 / 3");

    const closeBtn = dialog.querySelector('button[aria-label="Chiudi"]') as HTMLButtonElement;
    act(() => closeBtn.click());
    await waitFor(() => document.body.querySelector('[role="dialog"]') === null);
    await flush(10);
    expect(document.activeElement).toBe(photoTrigger);
  });

  test("click su titolo omette (0,0) e apre PhotoViewer; fallback su lista vuota o errore fetch", async () => {
    const requestedUrls: string[] = [];
    let mode: "empty" | "error" = "empty";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      if (mode === "empty") {
        return new Response(JSON.stringify({ photos: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error("rete non raggiungibile");
    }) as typeof fetch;

    const specZeroCoords = [
      'root = PlacesCarousel("Vienna", "Centro", "", [PlaceCard("PARÉMI", 4.6, "8 €", "8–18", "Bäckerstraße 10, 1010 Wien", "Boulangerie", 0, 0)])',
    ].join("\n");

    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <AuthProvider>
          <ThemeProvider>
            <OpenUIRenderer response={specZeroCoords} />
          </ThemeProvider>
        </AuthProvider>,
      );
    });
    await waitFor(() => host.querySelector('img[alt="PARÉMI"]') !== null);

    const titleBtn = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "PARÉMI",
    ) as HTMLButtonElement;
    titleBtn.focus();
    act(() => titleBtn.click());

    await waitFor(() => document.body.querySelector('[role="dialog"]') !== null);
    expect(requestedUrls).toEqual([
      "/api/places/photos?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010%2C%201010%20Wien&limit=10",
    ]);
    let dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 1");
    expect((dialog.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe(
      "/api/places/photo?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010%2C%201010%20Wien&i=0",
    );

    act(() => {
      (dialog.querySelector('button[aria-label="Chiudi"]') as HTMLButtonElement).click();
    });
    await waitFor(() => document.body.querySelector('[role="dialog"]') === null);

    mode = "error";
    act(() => titleBtn.click());
    await waitFor(() => document.body.querySelector('[role="dialog"]') !== null);
    dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-photoviewer-counter="true"]')!.textContent).toBe("1 / 1");
    expect((dialog.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe(
      "/api/places/photo?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010%2C%201010%20Wien&i=0",
    );
  });
});
