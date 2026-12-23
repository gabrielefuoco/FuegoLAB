import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
// Il DOM prima di React (vedi `dom.ts`).
import "../../../../web/src/core/ui/__tests__/dom";

/**
 * I pannelli di Fitness seguono l'agente attivo (mappa 12, ticket 230): dentro il **guscio
 * vero** (`AppWorkspace`), con il **manifest vero** (`fitnessManifest`: `gym-coach` →
 * `Palestra`, `dietitian` → `Nutrizione`), cambiando agente nel rail il pannello passa da
 * **Palestra** (Allenamento · Storico · Metriche · Corpo) a **Nutrizione** (Oggi · Piano ·
 * Ricette · Corpo) e viceversa, e lo slug dell'URL segue l'agente.
 *
 * Come `web/src/core/layout/__tests__/agentPanel.test.tsx`: il guscio è quello vero, i dati
 * arrivano da un fetch finto sulle rotte `/api/fitness/*`. `Corpo` è la stessa vista nei
 * due pannelli (una sola componente).
 */

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, useLocation } = await import("react-router-dom");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { AuthProvider } = await import("@/core/auth/AuthContext");
const { ThemeProvider } = await import("@/core/theme/ThemeProvider");
const { ToastProvider, TooltipProvider } = await import("@/core/ui");
const { AppWorkspace } = await import("@/core/layout/AppWorkspace");
const { fitnessManifest } = await import("../manifest");
const { fitnessHitlRenderers } = await import("../hitl/fitnessHitlRenderers");

let radice: Root | null = null;
let percorsoCorrente = "";
const fetchOriginale = globalThis.fetch;

function SondaPercorso() {
  percorsoCorrente = useLocation().pathname;
  return null;
}

function rispostaJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const NOW = "2026-12-22T10:00:00.000Z";

/** Le rotte finte: le stesse che chiamano i due pannelli e la cornice. */
function installaFetchFinto() {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const url = raw.replace(/^https?:\/\/[^/]+/, "");

    // ── Coack: sessione, schede, catalogo, metriche, storico ───────────────────
    if (url.startsWith("/api/fitness/workouts/active")) return rispostaJson(null);
    if (url.startsWith("/api/fitness/workouts")) return rispostaJson([]);
    if (url.startsWith("/api/fitness/templates")) return rispostaJson([]);
    if (url.startsWith("/api/fitness/exercises")) return rispostaJson([]);
    if (url.startsWith("/api/fitness/metrics")) {
      return rispostaJson({ windowDays: 28, exercises: [], muscleGroups: [] });
    }

    // ── Corpo: profilo e check-in ───────────────────────────────────────────────
    if (url.startsWith("/api/fitness/profile/completeness")) {
      return rispostaJson({
        profile: {
          userId: "u-1",
          sex: "m",
          birthYear: 1990,
          heightCm: 178,
          currentWeightKg: 93,
          estimatedBfPct: 18.5,
          targetBfPct: null,
          targetWeightKg: null,
          avgDailySteps: 8000,
          workActivity: "light",
          weeklyWorkouts: 4,
          avgWorkoutMinutes: 75,
          estimatedTdeeKcal: 2715,
          goalType: "recomp",
          updatedAt: NOW,
        },
        completeness: {
          hasProfile: true,
          complete: true,
          missingRequired: [],
          missingRecommended: [],
          nextFieldToAsk: null,
          canEstimateTdee: true,
          tdeeFormulaAvailable: "katch_mcardle",
          summary: "",
        },
        tdeeEstimate: {
          ok: true,
          formula: "katch_mcardle",
          lbmKg: 75.8,
          bmrKcal: 1796,
          workNeatKcal: 200,
          stepsNeatKcal: 220,
          workoutAvgDailyKcal: 320,
          tefKcal: 240,
          tdeeKcal: 2715,
        },
      });
    }
    if (url.startsWith("/api/fitness/checkins")) {
      return rispostaJson([
        {
          id: "ci-1",
          date: "2026-12-22",
          weightKg: 93,
          bfPct: 18.5,
          waistCm: null,
          energyLevel: 4,
          notes: "Peso a digiuno",
          createdAt: NOW,
        },
      ]);
    }

    // ── Nutrizione: stato, piano, ricette ───────────────────────────────────────
    if (url.startsWith("/api/fitness/nutrition-state")) {
      return rispostaJson({
        date: "2026-12-22",
        isTrainingDay: true,
        todayTargets: { kcal: 2460, proteinG: 175, carbsG: 260, fatG: 80 },
        todayConsumed: { kcal: 913, proteinG: 48, carbsG: 118, fatG: 28 },
        todayRemaining: { kcal: 1547, proteinG: 127, carbsG: 142, fatG: 52 },
        activePlan: null,
        todayLogs: [],
        recentCheckins: [],
        latestWeightKg: 93,
        latestBfPct: 18.5,
        weightTrend14dKg: -0.4,
        deficitWeeksEstimate: null,
        recentCheats7d: 0,
      });
    }
    if (url.startsWith("/api/fitness/plans/active")) return rispostaJson(null);
    if (url.startsWith("/api/fitness/recipes")) return rispostaJson([]);

    // ── Il resto della cornice (chat, artefatti, istanze) ────────────────────────
    if (url.includes("/chats")) return rispostaJson([]);
    if (url.includes("/artifacts")) return rispostaJson([]);
    if (url.includes("/instances")) return rispostaJson({ instances: [] });
    return rispostaJson(null);
  }) as unknown as typeof fetch;
}

function monta(nodo: ReactNode, percorso = "/fitness/a/gym-coach"): HTMLElement {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  radice = createRoot(contenitore);
  act(() => {
    radice!.render(
      <MemoryRouter initialEntries={[percorso]}>
        <SondaPercorso />
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>
                <TooltipProvider>{nodo}</TooltipProvider>
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return contenitore;
}

async function flush(ms = 25): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 5000): Promise<void> {
  const fine = Date.now() + timeoutMs;
  while (Date.now() < fine) {
    if (condizione()) return;
    await flush();
  }
  throw new Error("Timeout in attesa della condizione UI");
}

function clicca(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

/** La striscia del rail (desktop): i bottoni con cui si cambia agente. */
function bottoneAgente(host: HTMLElement, nome: string): HTMLButtonElement | null {
  return host.querySelector<HTMLButtonElement>(
    `aside button[aria-label="Parla con ${nome}"]`,
  );
}

/** Il bottone della pillola delle superfici con quell'etichetta. */
function tabSuperficie(host: HTMLElement, label: string): HTMLButtonElement | null {
  const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]');
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    ) ?? null
  );
}

/** Le linguette interne a un pannello (`role=tablist` con l'etichetta del pannello). */
function linguettaPannello(
  host: HTMLElement,
  pannello: string,
  etichetta: string,
): HTMLButtonElement | null {
  const tablist = host.querySelector(`[role="tablist"][aria-label="${pannello}"]`);
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) =>
        b.getAttribute("aria-label") === etichetta ||
        b.textContent?.trim().startsWith(etichetta) === true,
    ) ?? null
  );
}

beforeEach(() => {
  percorsoCorrente = "";
  installaFetchFinto();
  if (typeof HTMLElement.prototype.scrollTo !== "function") {
    HTMLElement.prototype.scrollTo = () => {};
  }
  if (typeof Element !== "undefined") {
    const proto = Element.prototype as unknown as Record<string, unknown>;
    if (typeof proto.hasPointerCapture !== "function") proto.hasPointerCapture = () => false;
    if (typeof proto.setPointerCapture !== "function") proto.setPointerCapture = () => {};
    if (typeof proto.releasePointerCapture !== "function") proto.releasePointerCapture = () => {};
    if (typeof proto.scrollIntoView !== "function") proto.scrollIntoView = () => {};
  }
});

afterEach(() => {
  globalThis.fetch = fetchOriginale;
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
});

describe("pannelli di Fitness nel guscio: il pannello segue l'agente attivo (230)", () => {
  test("Coach → Palestra (4 sezioni), Nutrizionista → Nutrizione (4 sezioni, Corpo condiviso)", async () => {
    // Il manifest vero dichiara due pannelli distinti, con le etichette dei due agenti.
    const byId = new Map(fitnessManifest.agents.map((agent) => [agent.id, agent]));
    expect(byId.get("gym-coach")!.panel?.label).toBe("Palestra");
    expect(byId.get("dietitian")!.panel?.label).toBe("Nutrizione");
    expect(byId.get("gym-coach")!.panel?.component).not.toBe(
      byId.get("dietitian")!.panel?.component,
    );

    const host = monta(
      <AppWorkspace
        manifest={fitnessManifest}
        hitlRenderers={fitnessHitlRenderers}
      />,
    );
    await attendi(() => bottoneAgente(host, "Coach") !== null);
    await attendi(() => bottoneAgente(host, "Nutrizionista") !== null);

    // ── Con `gym-coach` attivo: il pannello è Palestra ──────────────────────────
    clicca(bottoneAgente(host, "Coach")!);
    await attendi(() => tabSuperficie(host, "Palestra") !== null);
    expect(tabSuperficie(host, "Nutrizione")).toBeNull();
    clicca(tabSuperficie(host, "Palestra")!);

    await attendi(() => linguettaPannello(host, "Palestra", "Allenamento") !== null);
    for (const sezione of ["Allenamento", "Storico", "Metriche", "Corpo"]) {
      expect(linguettaPannello(host, "Palestra", sezione)).not.toBeNull();
    }
    // Le tab del pannello sono una barra sola (UnderlineTabs, D7): quella del guscio non c'è.
    const tablist = host.querySelectorAll('[role="tablist"][aria-label="Palestra"]');
    expect(tablist).toHaveLength(1);
    await attendi(() =>
      host.textContent?.includes("Nessun allenamento programmato o salvato.") ?? false,
    );

    // Storico: vuoto ma presente.
    clicca(linguettaPannello(host, "Palestra", "Storico")!);
    await attendi(() => host.textContent?.includes("Nessun allenamento completato") ?? false);

    // Metriche: la sezione risponde.
    clicca(linguettaPannello(host, "Palestra", "Metriche")!);
    await attendi(() =>
      host.textContent?.includes("e1RM, tabella 1–10 RM, stalli e fatica ACWR") ?? false,
    );

    // Corpo: profilo e check-in in lettura (la stessa vista del pannello Nutrizione).
    clicca(linguettaPannello(host, "Palestra", "Corpo")!);
    await attendi(() => host.textContent?.includes("178 cm") ?? false);
    expect(host.textContent).toContain("93 kg");
    expect(host.textContent).toContain("Ricomposizione");
    expect(host.textContent).toContain("2715 kcal");
    expect(host.textContent).toContain("Peso a digiuno");
    expect(linguettaPannello(host, "Palestra", "Metriche")).not.toBeNull();

    // ── Cambiando agente nel rail: il pannello diventa Nutrizione ───────────────
    clicca(bottoneAgente(host, "Nutrizionista")!);
    await attendi(() => tabSuperficie(host, "Nutrizione") !== null);
    expect(tabSuperficie(host, "Palestra")).toBeNull();
    clicca(tabSuperficie(host, "Nutrizione")!);

    await attendi(() => linguettaPannello(host, "Nutrizione", "Oggi") !== null);
    for (const sezione of ["Oggi", "Piano", "Ricette", "Corpo"]) {
      expect(linguettaPannello(host, "Nutrizione", sezione)).not.toBeNull();
    }
    // Le sezioni del Coach non ci sono più.
    expect(linguettaPannello(host, "Nutrizione", "Metriche")).toBeNull();
    expect(linguettaPannello(host, "Nutrizione", "Allenamento")).toBeNull();
    await attendi(() => host.textContent?.includes("Target di oggi") ?? false);
    expect(host.textContent).toContain("Nessun pasto registrato oggi.");
    // Attribuzione delle fonti del catalogo alimenti (CREA/OFF, ticket 238).
    expect(host.textContent).toContain("Open Food Facts (ODbL)");

    // Piano: nessun piano attivo.
    clicca(linguettaPannello(host, "Nutrizione", "Piano")!);
    await attendi(() =>
      host.textContent?.includes("Nessun piano alimentare attivo.") ?? false,
    );

    // Ricette: nessuna ricetta.
    clicca(linguettaPannello(host, "Nutrizione", "Ricette")!);
    await attendi(() =>
      host.textContent?.includes("Nessuna ricetta salvata.") ?? false,
    );

    // Corpo: la stessa vista condivisa, qui nel pannello Nutrizione.
    clicca(linguettaPannello(host, "Nutrizione", "Corpo")!);
    await attendi(() => host.textContent?.includes("178 cm") ?? false);
    expect(host.textContent).toContain("Peso a digiuno");

    // L'URL porta l'agente attivo e il suo pannello: `/fitness/a/dietitian/nutrizione`.
    await attendi(() => percorsoCorrente === "/fitness/a/dietitian/nutrizione");
    expect(percorsoCorrente).toBe("/fitness/a/dietitian/nutrizione");

    // ── E si torna indietro: il Coach riprende il suo pannello ──────────────────
    clicca(bottoneAgente(host, "Coach")!);
    await attendi(() => tabSuperficie(host, "Palestra") !== null);
    expect(tabSuperficie(host, "Nutrizione")).toBeNull();
    clicca(tabSuperficie(host, "Palestra")!);
    await attendi(() => percorsoCorrente === "/fitness/a/gym-coach/palestra");
    expect(percorsoCorrente).toBe("/fitness/a/gym-coach/palestra");
    expect(linguettaPannello(host, "Palestra", "Allenamento")).not.toBeNull();
  });
});
