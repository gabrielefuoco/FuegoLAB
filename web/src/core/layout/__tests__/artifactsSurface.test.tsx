import * as bunTest from "bun:test";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { useState, type ReactNode } from "react";
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ArtifactContentDto, ArtifactDto } from "@fuegolab/shared/artifacts";
import type { ChatSummary } from "@fuegolab/shared/apps";

/*
 * Stesso rimedio di `ui/__tests__/shadcn.test.tsx`: se un test precedente ha importato
 * `@openuidev/react-ui` prima che `dom.ts` registrasse `document`, Radix congela
 * `useLayoutEffect` a no-op e il menu non compare nel DOM. Si ripristina prima di
 * caricare `ArtifactsSurface` (che importa la ricetta dropdown).
 */
const reqDialog = createRequire(import.meta.resolve("@radix-ui/react-dialog"));
const uleDir = fs.realpathSync(
  path.dirname(reqDialog.resolve("@radix-ui/react-use-layout-effect/package.json")),
);
const mockModule = (
  bunTest as unknown as {
    mock?: { module: (id: string, factory: () => unknown) => void };
  }
).mock?.module;
mockModule?.(path.join(uleDir, "dist", "index.mjs"), () => ({ useLayoutEffect }));
mockModule?.(path.join(uleDir, "dist", "index.js"), () => ({ useLayoutEffect }));

const { AuthProvider } = await import("@/core/auth/AuthContext");
const { ThemeProvider } = await import("@/core/theme/ThemeProvider");
const { ToastProvider } = await import("@/core/ui");
const { useArtifactsQuery } = await import("@/core/artifacts/queries");
const { ArtifactsSurface } = await import("@/core/artifacts/ArtifactsSurface");
const { ChatWorkspace } = await import("@/core/chat/ChatWorkspace");

/**
 * La superficie Artefatti (ticket 183): il terzo pannello, non più una scheda dentro la
 * pagina File. Si provano i gesti che contano: la lista dell'istanza raggruppata **per
 * data**, l'apertura di un markdown (il contenuto si legge dal server) e di una pagina HTML
 * (iframe sandbox), il download del file, la rinomina col PATCH e la lista che si rilegge da
 * React Query, l'eliminazione a due tempi, `?artefatto=<id>` come ingresso, e «Modifica in
 * chat» che lascia la bozza nel composer senza inviare.
 */

const ISTANZA = "inst-books-a";

const CHAT: ChatSummary = {
  id: "chat-1",
  appId: "books",
  agentId: "librarian",
  title: "Chat della libreria",
  archived: false,
  lastContextTokens: null,
  pendingCount: 0,
  updatedAt: "2026-12-16T10:00:00.000Z",
};

function artefatto(overrides: Partial<ArtifactDto> = {}): ArtifactDto {
  return {
    id: "a1",
    instanceId: ISTANZA,
    appId: "books",
    path: "briefings/2026-12-16.md",
    kind: "md",
    title: "Il briefing di oggi",
    createdByKind: "agent",
    createdBy: "curatore",
    chatId: "chat-1",
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    ...overrides,
  };
}

const oggiIso = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0).toISOString();
};
const ieriIso = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 10, 0).toISOString();
};

interface Chiamata {
  url: string;
  method: string;
  body?: unknown;
}

const fetchOriginale = globalThis.fetch;
let radice: Root | null = null;
let chiamate: Chiamata[] = [];
let serverArtefatti: ArtifactDto[] = [];
let contenuti: Record<string, ArtifactContentDto> = {};
let chatServer: ChatSummary[] = [];

function rispostaJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function monta(nodo: ReactNode, percorso = "/books/artifacts") {
  const contenitore = document.createElement("div");
  document.body.appendChild(contenitore);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  radice = createRoot(contenitore);
  act(() => {
    radice!.render(
      <MemoryRouter initialEntries={[percorso]}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>{nodo}</ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return contenitore;
}

async function flush(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function attendi(condizione: () => boolean, timeoutMs = 5000): Promise<void> {
  const fine = Date.now() + timeoutMs;
  while (Date.now() < fine) {
    if (condizione()) return;
    await flush(25);
  }
  throw new Error("Timeout in attesa della condizione UI");
}

const clicca = (el: Element) => {
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
};

/**
 * In happy-dom gli eventi `input` e `keydown` non arrivano ai gestori React di questo
 * ambiente: si chiama la prop del nodo (stesso espediente di `widgetAutoRepair.test.tsx`),
 * mentre click e submit passano dal DOM vero.
 */
function propsReact(el: Element): Record<string, (event: never) => void> {
  const chiave = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return chiave
    ? ((el as unknown as Record<string, Record<string, (event: never) => void>>)[chiave] ?? {})
    : {};
}

const premiTasto = (el: Element, key: string) => {
  const onKeyDown = propsReact(el).onKeyDown;
  act(() => {
    onKeyDown?.({ key, preventDefault() {} } as never);
  });
};

function cambiaValore(input: HTMLInputElement, valore: string) {
  const onChange = propsReact(input).onChange;
  act(() => {
    onChange?.({ target: { value: valore } } as never);
  });
}

function inviaForm(input: HTMLInputElement) {
  const form = input.closest("form")!;
  act(() => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function apriMenu(trigger: HTMLElement) {
  act(() => {
    trigger.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        ctrlKey: false,
      }),
    );
  });
}

/** La superficie con l'aperto controllato dalla cornice, come in `AppWorkspace`. */
function SuperficieConQuery() {
  const query = useArtifactsQuery("books", ISTANZA);
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <ArtifactsSurface
      appId="books"
      artifacts={query.data ?? []}
      error={query.error instanceof Error ? query.error.message : null}
      onChanged={() => {}}
      openId={openId}
      onOpenId={setOpenId}
    />
  );
}

beforeEach(() => {
  chiamate = [];
  serverArtefatti = [artefatto()];
  contenuti = {
    a1: { id: "a1", kind: "md", content: "# Il briefing di oggi\n\n- una notizia" },
  };
  chatServer = [CHAT];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    let body: unknown;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    chiamate.push({ url, method, ...(body !== undefined ? { body } : {}) });

    if (url.startsWith("/api/apps/books/artifacts") && method === "GET") {
      return rispostaJson(serverArtefatti);
    }
    const contenuto = /^\/api\/artifacts\/([^/]+)\/content$/.exec(url);
    if (contenuto && method === "GET") {
      const id = decodeURIComponent(contenuto[1]!);
      const found = contenuti[id];
      if (!found) return rispostaJson({ message: "non c'è" }, 404);
      return rispostaJson(found);
    }
    if (url.startsWith("/api/artifacts/") && method === "PATCH") {
      const id = decodeURIComponent(url.split("/").pop() ?? "");
      const title = String((body as { title?: unknown } | undefined)?.title ?? "");
      serverArtefatti = serverArtefatti.map((artifact) =>
        artifact.id === id ? { ...artifact, title } : artifact,
      );
      return rispostaJson(serverArtefatti.find((artifact) => artifact.id === id) ?? null);
    }
    if (url.startsWith("/api/artifacts/") && method === "DELETE") {
      const id = decodeURIComponent(url.split("/").pop() ?? "");
      serverArtefatti = serverArtefatti.filter((artifact) => artifact.id !== id);
      return rispostaJson({ ok: true });
    }
    if (url === "/api/apps/books/chats" && method === "GET") {
      return rispostaJson(chatServer);
    }
    if (url === "/api/apps/books/chats" && method === "POST") {
      const created = { ...CHAT, id: "chat-nuova", title: "Nuova chat" };
      chatServer = [created, ...chatServer];
      return rispostaJson(created);
    }
    if (url.startsWith("/api/chats/") && url.includes("/messages")) {
      return rispostaJson({
        messages: [],
        actions: [],
        activeTurnId: null,
        hasMore: false,
        nextCursor: null,
      });
    }
    if (url.startsWith("/api/chats/") && url.endsWith("/queue")) {
      return rispostaJson({ chatId: "chat-1", paused: false, waiting: 0, items: [] });
    }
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

describe("la lista degli artefatti dell'istanza, per data", () => {
  test("chiede la lista dell'istanza e raggruppa per giorno (oggi, ieri, poi la data)", async () => {
    const vecchio = new Date(2020, 0, 2, 10, 0).toISOString();
    serverArtefatti = [
      artefatto({ id: "a-oggi", title: "Il briefing di oggi", updatedAt: oggiIso() }),
      artefatto({
        id: "a-ieri",
        path: "report/index.html",
        kind: "html",
        title: "Report mensile",
        updatedAt: ieriIso(),
      }),
      artefatto({ id: "a-vecchio", title: "Archivio", updatedAt: vecchio }),
    ];
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);

    expect(
      chiamate.some(
        (c) => c.method === "GET" && c.url === `/api/apps/books/artifacts?instance=${ISTANZA}`,
      ),
    ).toBe(true);
    // I gruppi per data, il più recente in cima.
    const sezioni = [...host.querySelectorAll("section[aria-label]")].map((s) =>
      s.getAttribute("aria-label"),
    );
    expect(sezioni).toEqual(["Oggi", "Ieri", "2 gennaio 2020"]);
    expect(host.querySelector('section[aria-label="Oggi"]')?.textContent).toContain("briefings/2026-12-16.md");
    expect(host.querySelector('section[aria-label="Ieri"]')?.textContent).toContain("Report mensile");
    expect(host.querySelector('section[aria-label="Ieri"]')?.textContent).toContain("Pagina HTML");
    expect(host.querySelector('section[aria-label="Oggi"]')?.textContent).toContain("Markdown");
    expect(host.querySelector('section[aria-label="2 gennaio 2020"]')?.textContent).toContain("Archivio");
  });

  test("apre un markdown: chiede il contenuto e lo rende con il motore della chat", async () => {
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);

    clicca(host.querySelector('button[aria-label="Apri Il briefing di oggi"]')!);
    await attendi(() =>
      chiamate.some((c) => c.method === "GET" && c.url === "/api/artifacts/a1/content"),
    );
    await attendi(() => host.textContent?.includes("una notizia") ?? false);
    expect(host.querySelector("iframe")).toBeNull();
  });

  test("`?artefatto=<id>` apre direttamente il documento (ingresso di notifiche e palette)", async () => {
    const host = monta(<SuperficieConQuery />, "/books/artifacts?artefatto=a1");
    await attendi(() =>
      chiamate.some((c) => c.method === "GET" && c.url === "/api/artifacts/a1/content"),
    );
    await attendi(() => host.textContent?.includes("una notizia") ?? false);
  });

  test("apre una pagina HTML: la mette in un iframe sandbox, senza same-origin", async () => {
    serverArtefatti = [
      artefatto({ id: "a-html", path: "report/index.html", kind: "html", title: "Report" }),
    ];
    contenuti["a-html"] = {
      id: "a-html",
      kind: "html",
      content: "<html><body><h1>Report</h1></body></html>",
    };
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Report") ?? false);

    clicca(host.querySelector('button[aria-label="Apri Report"]')!);
    await attendi(() => host.querySelector("iframe") !== null);
    const frame = host.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("<h1>Report</h1>");
  });

  test("il documento si scarica così com'è, col nome del file nel workspace", async () => {
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);
    clicca(host.querySelector('button[aria-label="Apri Il briefing di oggi"]')!);
    await attendi(() => host.textContent?.includes("una notizia") ?? false);

    const linkCliccati: Element[] = [];
    const protoAncora = Object.getPrototypeOf(document.createElement("a")) as {
      click: () => void;
    };
    const clickOriginale = protoAncora.click;
    const createOriginale = URL.createObjectURL;
    const revokeOriginale = URL.revokeObjectURL;
    let tipoBlob = "";
    protoAncora.click = function (this: Element) {
      linkCliccati.push(this);
    };
    URL.createObjectURL = ((blob: Blob) => {
      tipoBlob = blob.type;
      return "blob:artefatto";
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    try {
      const scarica = host.querySelector(
        'button[aria-label="Scarica Il briefing di oggi"]',
      ) as HTMLButtonElement;
      expect(scarica).not.toBeNull();
      clicca(scarica);
      expect(linkCliccati).toHaveLength(1);
      expect(linkCliccati[0]!.getAttribute("download")).toBe("2026-12-16.md");
      expect(linkCliccati[0]!.getAttribute("href")).toContain("blob:artefatto");
      expect(tipoBlob).toContain("text/markdown");
    } finally {
      protoAncora.click = clickOriginale;
      URL.createObjectURL = createOriginale;
      URL.revokeObjectURL = revokeOriginale;
    }
  });
});

describe("rinomina ed elimina", () => {
  test("dal menu: PATCH col titolo nuovo e la lista si rilegge con React Query", async () => {
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);

    const trigger = host.querySelector(
      'button[aria-label="Azioni per Il briefing di oggi"]',
    ) as HTMLElement;
    expect(trigger).not.toBeNull();
    apriMenu(trigger);
    await attendi(() => document.body.querySelector('[role="menu"]') !== null);

    const rinomina = [...document.body.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes("Rinomina"),
    );
    expect(rinomina).toBeDefined();
    clicca(rinomina!);

    const campo = host.querySelector(
      'input[aria-label="Nuovo titolo per Il briefing di oggi"]',
    ) as HTMLInputElement;
    expect(campo).not.toBeNull();
    cambiaValore(campo, "Titolo nuovo");
    inviaForm(campo);

    await attendi(() =>
      chiamate.some(
        (c) =>
          c.method === "PATCH" &&
          c.url === "/api/artifacts/a1" &&
          (c.body as { title?: string } | undefined)?.title === "Titolo nuovo",
      ),
    );
    await attendi(() => host.textContent?.includes("Titolo nuovo") ?? false);
    expect(host.querySelector('input[aria-label^="Nuovo titolo"]')).toBeNull();
  });

  test("Esc annulla la rinomina senza chiamare il PATCH", async () => {
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);

    const trigger = host.querySelector(
      'button[aria-label="Azioni per Il briefing di oggi"]',
    ) as HTMLElement;
    apriMenu(trigger);
    await attendi(() => document.body.querySelector('[role="menu"]') !== null);
    const rinomina = [...document.body.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes("Rinomina"),
    );
    clicca(rinomina!);

    const campo = host.querySelector(
      'input[aria-label="Nuovo titolo per Il briefing di oggi"]',
    ) as HTMLInputElement;
    cambiaValore(campo, "Non salvato");
    premiTasto(campo, "Escape");

    expect(host.querySelector('input[aria-label^="Nuovo titolo"]')).toBeNull();
    expect(host.textContent).toContain("Il briefing di oggi");
    expect(chiamate.some((c) => c.method === "PATCH")).toBe(false);
  });

  test("elimina chiede conferma due volte prima del DELETE (e il file non si tocca)", async () => {
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);

    const trigger = host.querySelector(
      'button[aria-label="Azioni per Il briefing di oggi"]',
    ) as HTMLElement;
    apriMenu(trigger);
    await attendi(() => document.body.querySelector('[role="menu"]') !== null);

    const elimina = [...document.body.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes("Elimina"),
    )!;
    clicca(elimina);
    expect(chiamate.some((c) => c.method === "DELETE")).toBe(false);

    const conferma = [...document.body.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes("Conferma eliminazione"),
    );
    expect(conferma).toBeDefined();
    clicca(conferma!);

    await attendi(() => chiamate.some((c) => c.method === "DELETE"));
    await attendi(() => !host.textContent?.includes("Il briefing di oggi"));
  });
});

describe("Modifica in chat", () => {
  function Shell() {
    const location = useLocation();
    const query = useArtifactsQuery("books", ISTANZA);
    const [openId, setOpenId] = useState<string | null>(null);
    return (
      <>
        <span data-testid="percorso">{location.pathname}</span>
        <ChatWorkspace
          appId="books"
          agents={[{ id: "librarian", name: "Libraio", description: "Libri" }]}
          activeAgentId="librarian"
          hitlRenderers={{}}
          initialChatId="chat-1"
          toolProvider={{}}
        />
        <ArtifactsSurface
          appId="books"
          artifacts={query.data ?? []}
          error={null}
          onChanged={() => {}}
          openId={openId}
          onOpenId={setOpenId}
        />
      </>
    );
  }

  test("compila il composer con la richiesta e non chiama POST /messages", async () => {
    const host = monta(<Shell />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);
    await attendi(() => host.querySelector("textarea") !== null);

    clicca(host.querySelector('button[aria-label="Apri Il briefing di oggi"]')!);
    await attendi(() =>
      [...host.querySelectorAll("button")].some((b) =>
        b.textContent?.includes("Modifica in chat"),
      ),
    );
    const modifica = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Modifica in chat"),
    )!;
    clicca(modifica);

    const atteso =
      "Aggiorna questo artefatto: Il briefing di oggi\n" +
      "Riferimento artefatto: a1\n" +
      "Percorso: briefings/2026-12-16.md";
    await attendi(() => (host.querySelector("textarea") as HTMLTextAreaElement)?.value === atteso);
    await attendi(
      () => host.querySelector('[data-testid="percorso"]')?.textContent === "/books/chat/chat-1",
    );

    expect(
      chiamate.some((c) => c.method === "POST" && c.url.includes("/messages")),
    ).toBe(false);
    expect(chiamate.some((c) => c.method === "POST" && c.url.endsWith("/chats"))).toBe(false);
  });

  test("senza chat apre una nuova chat e lascia la bozza nel composer, senza inviare", async () => {
    serverArtefatti = [
      artefatto({ id: "a2", chatId: null, title: "Widget senza chat" }),
    ];
    contenuti.a2 = { id: "a2", kind: "md", content: "# Widget senza chat" };
    const host = monta(<Shell />);
    await attendi(() => host.textContent?.includes("Widget senza chat") ?? false);
    await attendi(() => host.querySelector("textarea") !== null);

    clicca(host.querySelector('button[aria-label="Apri Widget senza chat"]')!);
    await attendi(() =>
      [...host.querySelectorAll("button")].some((b) =>
        b.textContent?.includes("Modifica in chat"),
      ),
    );
    clicca(
      [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Modifica in chat"),
      )!,
    );

    await attendi(() => chiamate.some((c) => c.method === "POST" && c.url.endsWith("/chats")));
    const atteso =
      "Aggiorna questo artefatto: Widget senza chat\n" +
      "Riferimento artefatto: a2\n" +
      "Percorso: briefings/2026-12-16.md";
    await attendi(() => (host.querySelector("textarea") as HTMLTextAreaElement)?.value === atteso);
    expect(
      chiamate.some((c) => c.method === "POST" && c.url.includes("/messages")),
    ).toBe(false);
  });
});
