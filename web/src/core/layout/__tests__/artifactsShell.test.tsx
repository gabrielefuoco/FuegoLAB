import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FlaskConical } from "lucide-react";
import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { AuthProvider } from "@/core/auth/AuthContext";
import { ThemeProvider } from "@/core/theme/ThemeProvider";
import { ToastProvider, TooltipProvider } from "@/core/ui";
import { ANON_USER, artifactsKeys } from "@/core/data";
import { AppWorkspace } from "../AppWorkspace";
import type { FrontendAppManifest } from "@/core/registry/types";

/**
 * La cornice col terzo pannello **Artefatti** e i **File** nelle impostazioni (ticket 183):
 *
 * - `/prova/artifacts` apre la superficie dalla barra e dall'URL; il vecchio `/prova/file`
 *   ricade sulla chat;
 * - il battito di presenza manda `artifactId` **solo** quando un artefatto è aperto nella
 *   superficie: con la lista aperta, su un'altra superficie o con l'app chiusa la notifica
 *   di 182 nasce (`beatCoversTarget` lato server);
 * - i File si raggiungono dalle impostazioni a pagina intera, senza diventare una superficie.
 */

const APP = "prova";

const fetchOriginale = globalThis.fetch;
let radice: Root | null = null;
let percorsoCorrente = "";
let chiamate: Array<{ url: string; method: string }> = [];
let battiti: Array<Record<string, unknown>> = [];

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

function manifest(overrides: Partial<FrontendAppManifest> = {}): FrontendAppManifest {
  return {
    id: APP,
    name: "Prova",
    tagline: "App di prova",
    basePath: "/prova",
    icon: FlaskConical,
    accent: "fuego",
    layout: "focus",
    frame: "core",
    hasPanel: true,
    defaultInstanceName: "Loft",
    capabilities: { tablePrefix: "prova_", routePrefix: "/prova", ui: false },
    agents: [
      { id: "curator", name: "Curatore", description: "Ordina", workspace: true },
    ],
    RootComponent: () => null,
    ...overrides,
  } as FrontendAppManifest;
}

function artefatto(overrides: Partial<ArtifactDto> = {}): ArtifactDto {
  return {
    id: "a1",
    instanceId: "inst-1",
    appId: APP,
    path: "briefings/2026-12-16.md",
    kind: "md",
    title: "Il briefing di oggi",
    createdByKind: "agent",
    createdBy: "curator",
    chatId: null,
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    date: "2026-12-16T10:00:00.000Z",
    tags: [],
    status: null,
    order: null,
    frontmatter: {},
    ...overrides,
  };
}

function monta(
  nodo: ReactNode,
  percorso = "/prova",
  client?: InstanceType<typeof QueryClient>,
): HTMLElement {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  const queryClient =
    client ??
    new QueryClient({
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

/** Un client con gli artefatti già in cache: senza sessione l'istanza è vuota, la lista no. */
function clientConArtefatti(artifacts: ArtifactDto[]): InstanceType<typeof QueryClient> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(artifactsKeys.byInstance(ANON_USER, APP, ""), artifacts);
  return client;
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

const clicca = (el: Element) => {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

function tabSuperficie(host: HTMLElement, label: string): HTMLButtonElement | null {
  const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]');
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    ) ?? null
  );
}

function bottonePerTesto(radiceEl: Element, testo: string): HTMLButtonElement | null {
  return (
    [...radiceEl.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes(testo),
    ) ?? null
  );
}

beforeEach(() => {
  percorsoCorrente = "";
  chiamate = [];
  battiti = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    chiamate.push({ url, method });
    if (url === "/api/presence" && method === "POST") {
      battiti.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return rispostaJson({ ok: true });
    }
    if (url.startsWith("/api/v1/instances")) return rispostaJson({ instances: [] });
    if (url.startsWith(`/api/apps/${APP}/artifacts`)) return rispostaJson([]);
    if (url.startsWith(`/api/apps/${APP}/chats`)) return rispostaJson([]);
    if (url.startsWith("/api/artifacts/") && url.endsWith("/content")) {
      return rispostaJson({ id: "a1", kind: "md", content: "# Titolo\n\ncorpo del documento" });
    }
    if (url.includes("/messages")) {
      return rispostaJson({
        messages: [],
        actions: [],
        activeTurnId: null,
        hasMore: false,
        nextCursor: null,
      });
    }
    if (url.includes("/queue")) {
      return rispostaJson({ chatId: "c1", paused: false, waiting: 0, items: [] });
    }
    if (url.startsWith("/api/notifications/preferences")) {
      return rispostaJson({
        preferences: [
          { type: "mention", enabled: true },
          { type: "artifact", enabled: true },
          { type: "hitl", enabled: true },
          { type: "member", enabled: true },
          { type: "agent", enabled: true },
        ],
      });
    }
    if (url.startsWith("/api/routines")) return rispostaJson({ routines: [] });
    if (url.startsWith("/api/workspace/usage")) {
      return rispostaJson({ bytes: 0, mb: 0, files: 0, partial: false });
    }
    if (url.startsWith("/api/workspace?")) return rispostaJson({ path: "", entries: [] });
    if (url.startsWith("/api/skills")) return rispostaJson({ skills: [], warnings: [] });
    return rispostaJson(null);
  }) as unknown as typeof fetch;
});

afterEach(async () => {
  globalThis.fetch = fetchOriginale;
  await act(async () => {
    radice?.unmount();
  });
  radice = null;
  document.body.innerHTML = "";
});

describe("la superficie Artefatti nella cornice (ticket 183)", () => {
  test("`/prova/artifacts` apre il terzo pannello dall'URL; la barra non ha più «File»", async () => {
    const host = monta(
      <AppWorkspace
        manifest={manifest()}
        hitlRenderers={{}}
        panel={{ label: "Fonti", content: <div data-testid="shared-panel">Fonti</div> }}
      />,
      "/prova/artifacts",
      clientConArtefatti([artefatto()]),
    );
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);

    const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]')!;
    const etichette = [...tablist.querySelectorAll('button[role="tab"]')].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim(),
    );
    expect(etichette).toEqual(["Chat", "Fonti", "Artefatti"]);
    expect(tabSuperficie(host, "File")).toBeNull();
    expect(tabSuperficie(host, "Artefatti")?.getAttribute("aria-selected")).toBe("true");
    // L'URL è la navigazione: siamo rimasti su /prova/artifacts.
    expect(percorsoCorrente).toBe("/prova/artifacts");
  });

  test("la chiusura dalla barra: da Artefatti si torna alla chat, e l'URL lo dice", async () => {
    const host = monta(
      <AppWorkspace manifest={manifest()} hitlRenderers={{}} />,
      "/prova/artifacts",
      clientConArtefatti([artefatto()]),
    );
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);

    clicca(tabSuperficie(host, "Chat")!);
    await attendi(() => percorsoCorrente === "/prova/a/curator");
    expect(tabSuperficie(host, "Chat")?.getAttribute("aria-selected")).toBe("true");
    expect(host.textContent).not.toContain("Il briefing di oggi");
  });

  test("i vecchi deep link `/prova/file` e `/prova/file/artefatti` ricadono sulla chat", async () => {
    for (const legacy of ["/prova/file", "/prova/file/artefatti"]) {
      const host = monta(
        <AppWorkspace manifest={manifest()} hitlRenderers={{}} />,
        legacy,
        clientConArtefatti([artefatto()]),
      );
      await flush(60);
      expect(tabSuperficie(host, "Chat")?.getAttribute("aria-selected")).toBe("true");
      expect(host.textContent).not.toContain("Il briefing di oggi");
      await act(async () => {
        radice?.unmount();
      });
      radice = null;
      document.body.innerHTML = "";
    }
  });
});

describe("presenza: la notifica di 182 tace solo se guardi quell'artefatto", () => {
  test("lista aperta: il battito non manda `artifactId` (la notifica nasce)", async () => {
    const host = monta(
      <AppWorkspace manifest={manifest()} hitlRenderers={{}} />,
      "/prova/artifacts",
      clientConArtefatti([artefatto()]),
    );
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);
    await attendi(() => battiti.length > 0);

    expect(battiti.every((b) => b.artifactId === undefined)).toBe(true);
    // Sulla superficie Artefatti la chat è nascosta: niente `chatId` nel battito.
    expect(battiti.every((b) => b.chatId === undefined)).toBe(true);
  });

  test("artefatto aperto: il battito porta `artifactId` (e niente chatId)", async () => {
    const host = monta(
      <AppWorkspace manifest={manifest()} hitlRenderers={{}} />,
      "/prova/artifacts",
      clientConArtefatti([artefatto()]),
    );
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);
    expect(battiti.every((b) => b.artifactId === undefined)).toBe(true);

    clicca(host.querySelector('button[aria-label="Apri Il briefing di oggi"]')!);
    await attendi(() => host.textContent?.includes("corpo del documento") ?? false);
    await attendi(() => battiti.some((b) => b.artifactId === "a1"));

    const conArtefatto = battiti.filter((b) => b.artifactId === "a1");
    expect(conArtefatto.length > 0).toBe(true);
    for (const beat of conArtefatto) {
      expect(beat.appId).toBe(APP);
      expect("chatId" in beat).toBe(false);
    }

    // Tornando alla chat l'artefatto non è più «guardato»: il battito smette di nominarlo.
    clicca(tabSuperficie(host, "Chat")!);
    await attendi(() => percorsoCorrente === "/prova/a/curator");
    await attendi(() => battiti[battiti.length - 1]?.artifactId === undefined);
    expect(battiti[battiti.length - 1]?.artifactId).toBe(undefined);
  });

  test("`?artefatto=<id>` (dalla notifica) apre il documento e manda subito `artifactId`", async () => {
    const host = monta(
      <AppWorkspace manifest={manifest()} hitlRenderers={{}} />,
      "/prova/artifacts?artefatto=a1",
      clientConArtefatti([artefatto()]),
    );
    await attendi(() => host.textContent?.includes("corpo del documento") ?? false);
    await attendi(() => battiti.some((b) => b.artifactId === "a1"));
  });
});

describe("i File del workspace sono nelle impostazioni, a pagina intera", () => {
  test("dalle impostazioni si apre la pagina File e si torna indietro; l'URL non cambia", async () => {
    const host = monta(
      <AppWorkspace manifest={manifest()} hitlRenderers={{}} />,
      "/prova",
    );
    await attendi(() => host.querySelector('button[aria-label="Impostazioni"]') !== null);

    clicca(host.querySelector('button[aria-label="Impostazioni"]')!);
    await attendi(() => document.body.querySelector('[role="dialog"]') !== null);
    const dialog = document.body.querySelector('[role="dialog"]')!;
    const rigaFile = bottonePerTesto(dialog, "File, skill e artefatti");
    expect(rigaFile).not.toBeNull();
    clicca(rigaFile!);

    await attendi(() => document.body.textContent?.includes("File e skill") ?? false);
    await attendi(() => chiamate.some((c) => c.url.startsWith("/api/workspace?")));
    expect(document.body.textContent).toContain("Workspace dell'agente");
    // I File non sono una superficie: l'URL resta quello della chat.
    expect(percorsoCorrente).toBe("/prova");
    expect(tabSuperficie(host, "File")).toBeNull();

    // Il tasto indietro riporta alle impostazioni.
    clicca(document.body.querySelector('button[aria-label="Torna alle impostazioni"]')!);
    await attendi(() => document.body.querySelector('[role="dialog"]') !== null);
    expect(document.body.textContent).not.toContain("File e skill");
  });
});
