import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
// Il DOM prima di React (vedi `dom.ts`).
import "../../../../web/src/core/ui/__tests__/dom";

/**
 * Il **pannello dell'agente `file-editor`** (ticket 208): dentro il guscio vero
 * (`AppWorkspace` + `filesManifest`), la pillola mostra «File» e il pannello monta il
 * browser del workspace del core (`WorkspaceFilesView`) sull'**istanza attiva**.
 *
 * Come `mediaRailPanels.test.tsx`: il guscio è quello vero, i dati arrivano da un fetch
 * finto; la regola dell'istanza attiva (`useActiveFilesInstance` → `useActiveInstance` del
 * core) si prova sia dentro il guscio sia direttamente, con due istanze e l'id nell'URL.
 */

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, useLocation } = await import("react-router-dom");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { AuthProvider } = await import("@/core/auth/AuthContext");
const { ThemeProvider } = await import("@/core/theme/ThemeProvider");
const { ToastProvider, TooltipProvider } = await import("@/core/ui");
const { ANON_USER, instancesKeys } = await import("@/core/data");
const { AppWorkspace } = await import("@/core/layout/AppWorkspace");
const { FilesPanel } = await import("../FilesPanel");
const { filesManifest } = await import("../manifest");

type InstanceDto = import("@/core/instances").InstanceDto;

let radice: Root | null = null;
let percorsoCorrente = "";
const fetchOriginale = globalThis.fetch;
let chiamate: string[] = [];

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

const NOW = "2026-12-18T09:00:00.000Z";

function istanza(id: string, nome: string): InstanceDto {
  return {
    id,
    appId: "files",
    name: nome,
    role: "owner",
    agents: [{ agentId: "file-editor", name: null, sort: 0 }],
    createdAt: NOW,
  };
}

/** Le rotte finte: workspace, usage e il resto della cornice. */
function installaFetchFinto(options: { erroreElenco?: boolean } = {}) {
  chiamate = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const url = raw.replace(/^https?:\/\/[^/]+/, "");
    chiamate.push(url);

    if (url.startsWith("/api/workspace/usage?")) {
      return rispostaJson({ bytes: 2048, mb: 0.1, files: 2, partial: false });
    }
    if (url.startsWith("/api/workspace?")) {
      if (options.erroreElenco) {
        return rispostaJson({ message: "cartella illeggibile" }, 500);
      }
      return rispostaJson({
        path: "",
        entries: [
          { name: "inbox", path: "inbox", type: "dir", size: 0, modifiedAt: NOW },
          {
            name: "relazione.md",
            path: "relazione.md",
            type: "file",
            size: 512,
            modifiedAt: NOW,
          },
        ],
      });
    }

    if (url.includes("/chats")) return rispostaJson([]);
    if (url.includes("/artifacts")) return rispostaJson([]);
    if (url.includes("/instances")) {
      return rispostaJson({
        instances: [istanza("inst-a", "File di casa"), istanza("inst-b", "File di lavoro")],
      });
    }
    return rispostaJson(null);
  }) as unknown as typeof fetch;
}

function clientConIstanze(istanze: InstanceDto[]): InstanceType<typeof QueryClient> {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(instancesKeys.byApp(ANON_USER, "files"), istanze);
  return client;
}

function monta(
  nodo: ReactNode,
  percorso = "/files/a/file-editor/file",
  client?: InstanceType<typeof QueryClient>,
): HTMLElement {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  const queryClient = client ?? clientConIstanze([]);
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

function tabSuperficie(host: HTMLElement, label: string): HTMLButtonElement | null {
  const tablist = host.querySelector('[role="tablist"][aria-label="Superficie"]');
  if (!tablist) return null;
  return (
    [...tablist.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label,
    ) ?? null
  );
}

/** La query del workspace chiamata dal pannello, con la sua query string. */
function chiamataWorkspace(): URLSearchParams | null {
  const url = chiamate.find((c) => c.startsWith("/api/workspace?"));
  return url ? new URLSearchParams(url.slice(url.indexOf("?") + 1)) : null;
}

beforeEach(() => {
  percorsoCorrente = "";
  installaFetchFinto();
  if (typeof HTMLElement.prototype.scrollTo !== "function") {
    HTMLElement.prototype.scrollTo = () => {};
  }
  const proto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof proto.hasPointerCapture !== "function") proto.hasPointerCapture = () => false;
  if (typeof proto.setPointerCapture !== "function") proto.setPointerCapture = () => {};
  if (typeof proto.releasePointerCapture !== "function") proto.releasePointerCapture = () => {};
  if (typeof proto.scrollIntoView !== "function") proto.scrollIntoView = () => {};
});

afterEach(() => {
  act(() => radice?.unmount());
  radice = null;
  document.body.innerHTML = "";
  globalThis.fetch = fetchOriginale;
});

describe("FilesPanel — il pannello dell'agente file-editor", () => {
  test("nel guscio: la pillola ha «File» e il pannello mostra i file del workspace dell'istanza", async () => {
    const host = monta(
      <AppWorkspace manifest={filesManifest} hitlRenderers={{}} />,
      "/files/a/file-editor",
      clientConIstanze([istanza("inst-a", "File di casa")]),
    );
    await attendi(() => host.querySelector('button[aria-label="Impostazioni"]') !== null);

    const pillola = tabSuperficie(host, "File");
    expect(pillola).not.toBeNull();
    clicca(pillola!);

    await attendi(() => host.textContent?.includes("relazione.md") ?? false);
    // Il workspace è quello dell'istanza attiva, dell'agente file-editor, app files.
    const q = chiamataWorkspace();
    expect(q?.get("appId")).toBe("files");
    expect(q?.get("agentId")).toBe("file-editor");
    expect(q?.get("instanceId")).toBe("inst-a");
    expect(host.textContent).toContain("inbox");
    // L'URL dice istanza, agente e superficie del pannello: `/files/i/<id>/a/<agente>/file`.
    expect(percorsoCorrente).toBe("/files/i/inst-a/a/file-editor/file");
  });

  test("con l'id nell'URL (`/files/i/<id>/…`) il pannello usa quell'istanza, non la prima", async () => {
    const client = clientConIstanze([
      istanza("inst-a", "File di casa"),
      istanza("inst-b", "File di lavoro"),
    ]);
    monta(
      <FilesPanel />,
      "/files/i/inst-b/a/file-editor/file",
      client,
    );
    await attendi(() => chiamataWorkspace() !== null);

    expect(chiamataWorkspace()?.get("instanceId")).toBe("inst-b");
  });

  test("senza istanze il pannello lo dice, senza chiamare il workspace", async () => {
    const host = monta(<FilesPanel />, "/files/a/file-editor/file", clientConIstanze([]));
    await flush(40);

    expect(host.textContent).toContain("Nessuna istanza di File");
    expect(chiamate.some((c) => c.startsWith("/api/workspace"))).toBe(false);
  });
});
