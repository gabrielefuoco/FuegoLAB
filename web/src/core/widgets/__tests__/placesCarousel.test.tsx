import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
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

beforeEach(() => {
  resetDomUrl();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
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

describe("PlacesCarousel OpenUI widget", () => {
  const SPEC = [
    'root = PlacesCarousel("Colazione francese in centro — Vienna", "Innere Stadt (1010 Wien)", "Giorno 1|Giorno 2|Giorno 3", [PlaceCard("PARÉMI", 4.6, "7,50–9 €", "7:30–18 mar–sab", "Bäckerstraße 10", "Boulangerie dietro Stephansdom", 48.2086, 16.3757), PlaceCard("Kaffeeküche", 0, "", "7–19 lun–ven", "Schottentor Passage 8", "Caffè Tribeka", 48.2131, 16.3612)])',
  ].join("\n");

  test("parsa e rende card con foto, voto, prezzo, giorni; click giorno + Chiedi all'agente emette l'azione", async () => {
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
    // rating === 0 non mostra il badge stella sulla seconda card
    expect(host.textContent).not.toContain("★ 0.0");

    // URL foto richiesto (include name, address e coordinate valide)
    const paremiImg = host.querySelector('img[alt="PARÉMI"]') as HTMLImageElement;
    expect(paremiImg).not.toBeNull();
    expect(paremiImg.getAttribute("src")).toBe(
      "/api/places/photo?name=PAR%C3%89MI&address=B%C3%A4ckerstra%C3%9Fe%2010&lat=48.2086&lng=16.3757&i=0",
    );

    // Click su Giorno 2 della prima card -> mostra barra azione in fondo
    expect(host.textContent).not.toContain("Chiedi all'agente");
    const paremiCard = paremiImg.closest("article")!;
    const day2Btn = [...paremiCard.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Giorno 2",
    )!;
    act(() => day2Btn.click());
    await flush(10);

    expect(day2Btn.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("Aggiungi PARÉMI come tappa al Giorno 2");

    // Click su «Chiedi all'agente» -> emette azione utente esatta
    const askBtn = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Chiedi all'agente"),
    )!;
    act(() => askBtn.click());

    expect(actions.length).toBe(1);
    expect(actions[0]?.type).toBe("continue_conversation");
    expect(actions[0]?.humanFriendlyMessage).toBe(
      "Aggiungi «PARÉMI» (Bäckerstraße 10, ore 7:30–18 mar–sab) come tappa al Giorno 2",
    );
  });

  test("fallback foto su onError sostituisce img con tile di ripiego e funziona anche dentro Card", async () => {
    const errors: string[] = [];
    const insideCardSpec = [
      'root = Card([head, places])',
      'head = CardHeader("Locali", "Selezione")',
      'places = PlacesCarousel("Caffè", "Centro", "Giorno 1", [PlaceCard("PARÉMI", 4.6, "8 €", "8–18", "Bäckerstraße 10", "Boulangerie", 48.2086, 16.3757)])',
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

    // Simula errore HTTP/rete sull'immagine (404)
    act(() => {
      img.dispatchEvent(new Event("error"));
    });
    await flush(10);

    expect(host.querySelector('img[alt="PARÉMI"]')).toBeNull();
    expect(host.querySelector('[data-place-photo-fallback="true"]')).not.toBeNull();
  });

  test("BUG-5 / N3: nasconde footerHint senza giorni e non duplica il conteggio nel sottotitolo", async () => {
    const errors: string[] = [];
    const edgeSpec = [
      'root = PlacesCarousel("Colazioni a Lisbona", "Baixa e Alfama · 2 posti", "", [PlaceCard("Fábrica da Nata", 4.7, "€", "8–23", "Praça dos Restauradores", "Pastel de nata", 38.715, -9.142), PlaceCard("Copenhagen Coffee Lab", 4.5, "€€", "8–18", "Rua Nova da Piedade 10", "Specialty coffee", 38.714, -9.151)])',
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
    // N3: nessun «2 posti · 2 posti»
    expect(host.textContent).toContain("Baixa e Alfama · 2 posti");
    expect(host.textContent).not.toContain("2 posti · 2 posti");
    // BUG-5: nessun footer hint quando days è vuoto
    expect(host.textContent).not.toContain("Tocca un giorno");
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

    // Fallback onError continua a funzionare anche con URL senza coordinate
    act(() => {
      withAddress.dispatchEvent(new Event("error"));
    });
    await flush(10);
    expect(host.querySelector('img[alt="PARÉMI"]')).toBeNull();
    expect(host.querySelector('[data-place-photo-fallback="true"]')).not.toBeNull();
  });
});
