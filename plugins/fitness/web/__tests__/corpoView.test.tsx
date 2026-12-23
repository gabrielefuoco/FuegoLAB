import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { CorpoView } from "../CorpoPanel";

/**
 * La vista **Corpo** (ticket 230): una sola componente nei due pannelli, in lettura —
 * profilo e check-in. Niente form, niente bottoni di scrittura: quelli arrivano col
 * chat-first (231) e con i moduli (236).
 */

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function monta(nodo: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  act(() =>
    radice!.render(
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <ToastProvider>{nodo}</ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return contenitore;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = originalFetch;
});

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

describe("CorpoView (condivisa, in lettura)", () => {
  test("profilo vuoto e nessun check-in: due messaggi, nessun bottone di scrittura", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("profile/completeness")) {
        return json({
          profile: null,
          completeness: {
            hasProfile: false,
            complete: false,
            missingRequired: ["sex"],
            missingRecommended: [],
            nextFieldToAsk: "sex",
            canEstimateTdee: false,
            tdeeFormulaAvailable: null,
            summary: "",
          },
          tdeeEstimate: {
            ok: false,
            reason: "missing_profile",
            missingFields: ["sex"],
            message: "Profilo mancante",
          },
        });
      }
      if (url.includes("fitness/checkins")) return json([]);
      return json([]);
    }) as typeof fetch;

    const host = monta(<CorpoView />);
    await flush();

    expect(host.textContent).toContain("Nessun profilo ancora");
    expect(host.textContent).toContain("Nessun check-in registrato.");
    // Chat-first (ticket 231): nessun campo di scrittura; gli unici bottoni sono le chip
    // che aprono la chat con la frase pronta.
    expect(host.querySelectorAll("input, select, textarea")).toHaveLength(0);
    const bottoni = [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(bottoni).toEqual(["Aggiorna il profilo", "Check-in di oggi"]);
  });

  test("errore: stato con Riprova, non una schermata vuota", async () => {
    globalThis.fetch = (async () =>
      json({ message: "Errore server" }, 500)) as unknown as typeof fetch;

    const host = monta(<CorpoView />);
    await flush();

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Impossibile caricare i dati del corpo",
    );
    expect(host.textContent).toContain("Riprova");
  });
});
