import { afterEach, describe, expect, test } from "bun:test";
import "../../../../web/src/core/ui/__tests__/dom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "@/core/ui";
import { OggiView } from "../components/OggiView";
import { PianoView } from "../components/PianoView";
import { RicetteView } from "../components/RicetteView";
import { CorpoView } from "../CorpoPanel";
import { FitnessDraftContext } from "../fitnessDraftContext";

/**
 * Il Nutrizionista è **chat-first** (mappa 12, ticket 231): il pannello legge, la chat
 * scrive. Niente form di scrittura nel pannello; le azioni sono chip che aprono la chat
 * del Nutrizionista con la frase pronta.
 */

const { createRoot } = await import("react-dom/client");

let radice: Root | null = null;
const originalFetch = globalThis.fetch;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface DraftCall {
  text: string;
  agentId: string;
}

function monta(nodo: React.ReactNode, drafts?: DraftCall[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  radice = createRoot(contenitore);
  const tree = drafts ? (
    <FitnessDraftContext.Provider
      value={{
        openChatDraft: (text, agentId) => drafts.push({ text, agentId }),
      }}
    >
      {nodo}
    </FitnessDraftContext.Provider>
  ) : (
    nodo
  );
  act(() =>
    radice!.render(
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <ToastProvider>{tree}</ToastProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    ),
  );
  return contenitore;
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

function clicca(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

function bottonePerTesto(host: HTMLElement, testo: string): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.trim().includes(testo),
    ) ?? null
  );
}

const NUTRITION_STATE = {
  date: "2026-12-22",
  isTrainingDay: true,
  todayTargets: { kcal: 2460, proteinG: 175, carbsG: 260, fatG: 80 },
  todayConsumed: { kcal: 913, proteinG: 48, carbsG: 118, fatG: 28 },
  todayRemaining: { kcal: 1547, proteinG: 127, carbsG: 142, fatG: 52 },
  activePlan: { id: "plan-1", name: "Recomp Mediterranea" },
  todayLogs: [
    {
      id: "log-1",
      date: "2026-12-22",
      mealSlot: "lunch",
      recipeId: null,
      description: "Pasta al pomodoro e cavolfiore",
      adherence: "on_plan",
      kcal: 533,
      proteinG: 20.5,
      carbsG: 75.9,
      fatG: 16.7,
      createdAt: "2026-12-22T12:30:00.000Z",
    },
  ],
  recentCheckins: [],
  latestWeightKg: 93,
  latestBfPct: 18.5,
  weightTrend14dKg: -0.4,
  deficitWeeksEstimate: null,
  recentCheats7d: 0,
};

function mockApi() {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.includes("profile/completeness")) {
      return json({
        profile: null,
        completeness: {
          hasProfile: true,
          complete: true,
          missingRequired: [],
          missingRecommended: [],
        },
        tdeeEstimate: { ok: false },
      });
    }
    if (url.includes("nutrition-state")) return json(NUTRITION_STATE);
    if (url.includes("plans/active")) {
      return json({
        id: "plan-1",
        name: "Recomp Mediterranea",
        active: true,
        trainingDayTargets: { kcal: 2460, proteinG: 175, carbsG: 260, fatG: 80 },
        restDayTargets: { kcal: 2220, proteinG: 175, carbsG: 200, fatG: 80 },
        cheatConfig: { mealsPerWeek: 1, bufferKcalPerMeal: 600 },
        weeklyTemplate: {},
        createdAt: "2026-12-18T10:00:00.000Z",
        updatedAt: "2026-12-18T10:00:00.000Z",
      });
    }
    if (url.includes("fitness/recipes")) {
      return json([
        {
          id: "rec-1",
          name: "Pasta al pomodoro e cavolfiore",
          mealSlot: "lunch",
          ingredients: [
            { foodId: "f-1", name: "Pasta di semola, cotta", grams: 180, scalable: true },
            { foodId: "f-2", name: "Passata di pomodoro", grams: 120, scalable: true },
          ],
          instructions: "Cuoci la pasta, condisci.",
          totalKcal: 533,
          proteinG: 20.5,
          carbsG: 75.9,
          fatG: 16.7,
          prepMinutes: 15,
          tags: [],
          updatedAt: "2026-12-18T10:00:00.000Z",
        },
      ]);
    }
    if (url.includes("fitness/checkins")) return json([]);
    return json([]);
  }) as typeof fetch;
}

describe("Nutrizionista chat-first (ticket 231)", () => {
  test("Oggi: in lettura (pasti senza cestino, resto in programma) e le chip aprono la chat", async () => {
    mockApi();
    const drafts: DraftCall[] = [];
    const host = monta(
      <OggiView onOpenChatDraft={(text, agentId) => drafts.push({ text, agentId })} />,
    );
    await flush();

    // Contenuto in lettura.
    expect(host.textContent).toContain("Pasta al pomodoro e cavolfiore");
    expect(host.textContent).toContain("Restano 1547 kcal e 127 g di proteine.");
    // Nessun form di scrittura né cestini.
    expect(host.querySelectorAll("input, select, textarea")).toHaveLength(0);
    expect(
      [...host.querySelectorAll("button")].some((b) =>
        (b.getAttribute("aria-label") ?? "").startsWith("Elimina"),
      ),
    ).toBe(false);
    // Niente più «Pasto» / «Check-in» come bottoni: sono chip di chat.
    expect(bottonePerTesto(host, "Pasto")).toBeNull();
    expect(bottonePerTesto(host, "Check-in")).toBeNull();

    // Le quattro frasi pronte, tutte per il Nutrizionista.
    for (const [label, prompt] of [
      ["Ho mangiato…", "Ho mangiato: "],
      ["Peso di oggi", "Peso di oggi: "],
      ["Ho sgarato", "Ho fatto uno sgarro: "],
      ["Cosa ceno?", "Cosa posso mangiare a cena?"],
    ] as const) {
      const chip = bottonePerTesto(host, label);
      expect(chip).not.toBeNull();
      clicca(chip!);
      const last = drafts.at(-1)!;
      expect(last.text).toBe(prompt);
      expect(last.agentId).toBe("dietitian");
    }
  });

  test("Oggi senza piano: stato vuoto che porta in chat, con i campi che mancano (nessun form)", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("profile/completeness")) {
        return json({
          profile: null,
          completeness: {
            hasProfile: false,
            complete: false,
            missingRequired: ["sex", "heightCm"],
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
            message: "",
          },
        });
      }
      if (url.includes("nutrition-state")) {
        return json({
          ...NUTRITION_STATE,
          activePlan: null,
          todayTargets: null,
          todayConsumed: { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
          todayRemaining: null,
          todayLogs: [],
          latestWeightKg: null,
          latestBfPct: null,
          weightTrend14dKg: null,
          recentCheats7d: 0,
        });
      }
      if (url.includes("plans/active")) return json(null);
      return json([]);
    }) as typeof fetch;

    const drafts: DraftCall[] = [];
    const host = monta(
      <OggiView onOpenChatDraft={(text, agentId) => drafts.push({ text, agentId })} />,
    );
    await flush();

    expect(host.textContent).toContain("Nessun piano attivo");
    expect(host.textContent).toContain("Il Nutrizionista ti conosce in poche domande");
    expect(host.textContent).toContain("Mancano: sesso, altezza.");
    expect(host.querySelectorAll("input, select, textarea")).toHaveLength(0);

    const inizia = bottonePerTesto(host, "Inizia in chat");
    expect(inizia).not.toBeNull();
    clicca(inizia!);
    expect(drafts.at(-1)).toEqual({
      text: "Ciao! Aiutami a completare il mio profilo fitness per calcolare il TDEE.",
      agentId: "dietitian",
    });
  });

  test("Piano: in lettura con «Modifica in chat» che lascia la frase pronta", async () => {
    mockApi();
    const drafts: DraftCall[] = [];
    const host = monta(
      <PianoView onOpenChatDraft={(text, agentId) => drafts.push({ text, agentId })} />,
    );
    await flush();
    expect(host.textContent).toContain("Recomp Mediterranea");
    expect(host.querySelectorAll("input, select, textarea")).toHaveLength(0);

    const modifica = bottonePerTesto(host, "Modifica in chat");
    expect(modifica).not.toBeNull();
    clicca(modifica!);
    expect(drafts.at(-1)).toEqual({
      text: "Vorrei modificare il mio piano alimentare.",
      agentId: "dietitian",
    });
  });

  test("Ricette: in lettura, nel foglio «Chiedi di registrarla» (niente Logga/Elimina)", async () => {
    mockApi();
    const drafts: DraftCall[] = [];
    const host = monta(
      <RicetteView onOpenChatDraft={(text, agentId) => drafts.push({ text, agentId })} />,
    );
    await flush();

    expect(bottonePerTesto(host, "Logga")).toBeNull();
    const riga = bottonePerTesto(host, "Pasta al pomodoro e cavolfiore");
    expect(riga).not.toBeNull();
    clicca(riga!);
    await flush();

    // Il foglio (ResponsiveSheet) vive in un portale: si cerca nel documento.
    expect(document.body.textContent).toContain("Pasta di semola, cotta");
    expect(
      bottonePerTesto(document.body, "Elimina"),
    ).toBeNull();
    const chiedi = bottonePerTesto(document.body, "Chiedi di registrarla");
    expect(chiedi).not.toBeNull();
    clicca(chiedi!);
    expect(drafts.at(-1)).toEqual({
      text: "Registra la ricetta «Pasta al pomodoro e cavolfiore».",
      agentId: "dietitian",
    });
  });

  test("Corpo: profilo e check-in in lettura, con le chip «Aggiorna il profilo» e «Check-in di oggi»", async () => {
    mockApi();
    const drafts: DraftCall[] = [];
    const host = monta(<CorpoView />, drafts);
    await flush();

    expect(host.querySelectorAll("input, select, textarea")).toHaveLength(0);
    expect(host.textContent).toContain("Nessun profilo ancora");

    clicca(bottonePerTesto(host, "Aggiorna il profilo")!);
    expect(drafts.at(-1)).toEqual({
      text: "Aggiorniamo il mio profilo.",
      agentId: "dietitian",
    });
    clicca(bottonePerTesto(host, "Check-in di oggi")!);
    expect(drafts.at(-1)).toEqual({
      text: "Facciamo il check-in di oggi.",
      agentId: "dietitian",
    });
  });
});
