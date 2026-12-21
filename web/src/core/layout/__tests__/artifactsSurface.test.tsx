import * as bunTest from "bun:test";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import "@/core/ui/__tests__/dom";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { useEffect, useState, type ReactNode } from "react";
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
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
    date: "2026-12-16T10:00:00.000Z",
    tags: [],
    status: null,
    order: null,
    frontmatter: {},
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

/**
 * La superficie con l'aperto controllato dalla cornice, come in `AppWorkspace`:
 * la sorgente di verità è l'URL (`?artefatto=`), lo stato lo segue.
 */
function SuperficieConQuery() {
  const query = useArtifactsQuery("books", ISTANZA);
  const location = useLocation();
  const navigate = useNavigate();
  const daUrl = new URLSearchParams(location.search).get("artefatto");
  const [openId, setOpenId] = useState<string | null>(daUrl);
  useEffect(() => setOpenId(daUrl), [daUrl]);
  const apri = (id: string | null) => {
    const params = new URLSearchParams(location.search);
    if (id) params.set("artefatto", id);
    else params.delete("artefatto");
    const search = params.toString();
    const target = `${location.pathname}${search ? `?${search}` : ""}`;
    if (`${location.pathname}${location.search}` === target) return;
    navigate(target, { replace: id === null });
  };
  return (
    <ArtifactsSurface
      appId="books"
      artifacts={query.data ?? []}
      error={query.error instanceof Error ? query.error.message : null}
      onChanged={() => {}}
      openId={openId}
      onOpenId={apri}
    />
  );
}

/**
 * La superficie **con la chat montata dietro**, come in `AppWorkspace`: la bozza lasciata
 * da «Modifica in chat» o da «Chiedi all'agente» finisce nel composer, senza inviare.
 */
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

describe("la lista degli artefatti dell'istanza, per cartella", () => {
  test("chiede la lista dell'istanza e raggruppa per cartella (cartelle in ordine, radice in fondo)", async () => {
    serverArtefatti = [
      artefatto({ id: "a-oggi", title: "Il briefing di oggi", updatedAt: oggiIso() }),
      artefatto({
        id: "a-ieri",
        path: "report/index.html",
        kind: "html",
        title: "Report mensile",
        updatedAt: ieriIso(),
      }),
      artefatto({ id: "a-vecchio", path: "archivio/vecchio.md", title: "Archivio", updatedAt: "2020-01-02T10:00:00.000Z" }),
    ];
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);

    expect(
      chiamate.some(
        (c) => c.method === "GET" && c.url === `/api/apps/books/artifacts?instance=${ISTANZA}`,
      ),
    ).toBe(true);
    // I gruppi per cartella, con nome leggibile in ordine alfabetico.
    const sezioni = [...host.querySelectorAll("section[aria-label]")].map((s) =>
      s.getAttribute("aria-label"),
    );
    expect(sezioni).toEqual(["Archivio", "Briefings", "Report"]);
    expect(host.querySelector('section[aria-label="Briefings"]')?.textContent).toContain("Il briefing di oggi");
    expect(host.querySelector('section[aria-label="Briefings"]')?.textContent).not.toContain(".md");
    expect(host.querySelector('section[aria-label="Briefings"]')?.textContent).not.toContain("Markdown");
    expect(host.querySelector('section[aria-label="Report"]')?.textContent).toContain("Report mensile");
    expect(host.querySelector('section[aria-label="Report"]')?.textContent).not.toContain("Pagina HTML");
    expect(host.querySelector('section[aria-label="Archivio"]')?.textContent).toContain("Archivio");
  });

  test("una cartella si chiude e si riapre dal suo titolo", async () => {
    serverArtefatti = [
      artefatto({ id: "a1", title: "Il briefing di oggi" }),
      artefatto({ id: "a2", path: "report/index.html", kind: "html", title: "Report mensile" }),
    ];
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Report mensile") ?? false);

    const bottone = host.querySelector(
      'button[aria-label="Apri o chiudi la cartella Report"]',
    ) as HTMLButtonElement;
    expect(bottone.getAttribute("aria-expanded")).toBe("true");
    // L'intestazione della cartella è un bersaglio comodo, non una riga alta 14px.
    expect(bottone.className).toContain("tap-target");
    clicca(bottone);
    expect(host.querySelector('section[aria-label="Report"]')?.textContent).not.toContain(
      "Report mensile",
    );
    expect(
      host
        .querySelector('button[aria-label="Apri o chiudi la cartella Report"]')
        ?.getAttribute("aria-expanded"),
    ).toBe("false");
    clicca(host.querySelector('button[aria-label="Apri o chiudi la cartella Report"]')!);
    expect(host.querySelector('section[aria-label="Report"]')?.textContent).toContain(
      "Report mensile",
    );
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
      const trigger = host.querySelector(
        'button[aria-label="Altre azioni"]',
      ) as HTMLElement;
      expect(trigger).not.toBeNull();
      apriMenu(trigger);
      await attendi(() => document.body.querySelector('[role="menu"]') !== null);
      const scarica = [...document.body.querySelectorAll('[role="menuitem"]')].find((el) =>
        el.textContent?.includes("Scarica"),
      );
      expect(scarica).toBeDefined();
      clicca(scarica!);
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

describe("la libreria: filtri per proprietà, ordinamento, scheda", () => {
  function treArtefatti() {
    serverArtefatti = [
      artefatto({
        id: "l1",
        path: "lezioni/01-intro.md",
        title: "Prima lezione",
        date: "2026-12-01T00:00:00.000Z",
        tags: ["studio", "ia"],
        status: "bozza",
        order: 1,
      }),
      artefatto({
        id: "l2",
        path: "lezioni/02-fonti.md",
        title: "Seconda lezione",
        date: "2026-12-02T00:00:00.000Z",
        tags: ["studio"],
        status: "pubblicata",
        order: 2,
      }),
      artefatto({
        id: "l3",
        path: "lezioni/03-finale.md",
        title: "Terza lezione",
        date: "2026-12-03T00:00:00.000Z",
        tags: ["extra"],
        status: "bozza",
        order: 3,
      }),
      artefatto({
        id: "b1",
        path: "briefings/2026-12-16.md",
        title: "Briefing",
        date: "2026-12-16T00:00:00.000Z",
        tags: ["ia"],
        status: "pubblicata",
      }),
    ];
  }

  const tabDi = (host: HTMLElement, label: string): HTMLButtonElement =>
    [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) =>
      tab.textContent?.startsWith(label),
    ) as HTMLButtonElement;

  const bottoneTesto = (root: ParentNode, testo: string): HTMLButtonElement =>
    [...root.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === testo,
    ) as HTMLButtonElement;

  const bottoneFiltri = (host: HTMLElement): HTMLButtonElement =>
    [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.getAttribute("aria-haspopup") === "dialog" && b.textContent?.includes("Filtri"),
    ) as HTMLButtonElement;

  const opzioneFiltro = (legendLabel: string, optionLabel: string): HTMLButtonElement => {
    const dialog = document.body.querySelector('[role="dialog"]')!;
    const fieldset = [...dialog.querySelectorAll("fieldset")].find(
      (fs) => fs.querySelector("legend")?.textContent?.trim() === legendLabel,
    )!;
    return [...fieldset.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.querySelector("span")?.textContent?.trim() === optionLabel,
    ) as HTMLButtonElement;
  };

  test("filtra per status: solo le bozze, e «Tutte» rimette tutto", async () => {
    treArtefatti();
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Prima lezione") ?? false);

    const bozzeTab = tabDi(host, "Bozze");
    clicca(bozzeTab);
    expect(host.textContent).toContain("Prima lezione");
    expect(host.textContent).toContain("Terza lezione");
    expect(host.textContent).not.toContain("Seconda lezione");
    expect(host.textContent).not.toContain("Briefing");
    expect(bozzeTab.getAttribute("aria-selected")).toBe("true");

    clicca(tabDi(host, "Tutte"));
    expect(host.textContent).toContain("Seconda lezione");
    expect(host.textContent).toContain("Briefing");
  });

  test("filtra per tag nello sheet Filtri: più tag = il documento deve averli tutti", async () => {
    treArtefatti();
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Prima lezione") ?? false);

    clicca(bottoneFiltri(host));
    await attendi(() => document.body.querySelector('[role="dialog"]') !== null);
    clicca(opzioneFiltro("Tag", "studio"));
    clicca(bottoneTesto(document.body.querySelector('[role="dialog"]')!, "Applica"));
    await attendi(() => !host.textContent?.includes("Briefing"));
    expect(host.textContent).toContain("Prima lezione");
    expect(host.textContent).toContain("Seconda lezione");
    expect(host.textContent).not.toContain("Terza lezione");

    clicca(bottoneFiltri(host));
    await attendi(() => document.body.querySelector('[role="dialog"]') !== null);
    clicca(opzioneFiltro("Tag", "ia"));
    clicca(bottoneTesto(document.body.querySelector('[role="dialog"]')!, "Applica"));
    await attendi(() => !host.textContent?.includes("Seconda lezione"));
    expect(host.textContent).toContain("Prima lezione");
    expect(bottoneFiltri(host).textContent).toContain("2");
  });

  test("nessun risultato: lo dice e «Azzera i filtri» riporta la libreria intera", async () => {
    treArtefatti();
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Prima lezione") ?? false);

    // Pubblicata + studio + ia: nessun artefatto ha tutte e tre le cose.
    clicca(tabDi(host, "Pubblicate"));
    clicca(bottoneFiltri(host));
    await attendi(() => document.body.querySelector('[role="dialog"]') !== null);
    clicca(opzioneFiltro("Tag", "studio"));
    clicca(opzioneFiltro("Tag", "ia"));
    clicca(bottoneTesto(document.body.querySelector('[role="dialog"]')!, "Applica"));
    await attendi(() => host.textContent?.includes("Nessun artefatto corrisponde ai filtri") ?? false);
    expect(host.querySelector("section[aria-label]")).toBeNull();

    clicca(bottoneTesto(host, "Azzera i filtri"));
    expect(host.textContent).toContain("Prima lezione");
    expect(host.textContent).toContain("Briefing");
  });

  test("ordina per data (default) o per order nello sheet Filtri", async () => {
    treArtefatti();
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Prima lezione") ?? false);

    const titoliLezioni = () =>
      [...host.querySelectorAll('section[aria-label="Lezioni"] button[aria-label^="Apri"] span.text-title')].map(
        (el) => el.textContent,
      );
    // Per data: il più recente prima.
    expect(titoliLezioni()).toEqual(["Terza lezione", "Seconda lezione", "Prima lezione"]);

    clicca(bottoneFiltri(host));
    await attendi(() => document.body.querySelector('[role="dialog"]') !== null);
    clicca(opzioneFiltro("Ordina per", "Ordine"));
    clicca(bottoneTesto(document.body.querySelector('[role="dialog"]')!, "Applica"));
    await attendi(
      () => JSON.stringify(titoliLezioni()) === JSON.stringify(["Prima lezione", "Seconda lezione", "Terza lezione"]),
    );
    expect(titoliLezioni()).toEqual(["Prima lezione", "Seconda lezione", "Terza lezione"]);
  });

  test("nello sheet Dettagli si vedono file e proprietà del frontmatter (standard e dell'app)", async () => {
    serverArtefatti = [
      artefatto({
        id: "l1",
        path: "lezioni/01-intro.md",
        title: "Prima lezione",
        date: "2026-12-01T00:00:00.000Z",
        tags: ["studio", "ia"],
        status: "bozza",
        order: 1,
        frontmatter: {
          title: "Prima lezione",
          date: "2026-12-01",
          tags: ["studio", "ia"],
          status: "bozza",
          order: 1,
          corso: "diritto",
        },
      }),
    ];
    contenuti.l1 = {
      id: "l1",
      kind: "md",
      content:
        "---\ntitle: Prima lezione\ntags: [studio, ia]\nstatus: bozza\norder: 1\ncorso: diritto\n---\n\n# Prima lezione\n\nTesto con una notizia",
    };
    const host = monta(<SuperficieConQuery />);
    await attendi(() => host.textContent?.includes("Prima lezione") ?? false);

    clicca(host.querySelector('button[aria-label="Apri Prima lezione"]')!);
    await attendi(() => host.textContent?.includes("Testo con una notizia") ?? false);

    // Il frontmatter non si legge come prosa e il box proprietà non sta in pagina.
    expect(host.querySelector('section[aria-label="Proprietà"]')).toBeNull();
    expect(host.textContent ?? "").not.toContain("tags: [studio, ia]");
    expect(host.textContent ?? "").not.toContain("---");

    // Le proprietà e il file stanno nel menu ⋯ → Dettagli.
    const trigger = host.querySelector('button[aria-label="Altre azioni"]') as HTMLElement;
    apriMenu(trigger);
    await attendi(() => document.body.querySelector('[role="menu"]') !== null);
    const dettagli = [...document.body.querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent?.includes("Dettagli"),
    )!;
    clicca(dettagli);
    await attendi(() => document.body.querySelector('[role="dialog"]') !== null);

    const testo = document.body.querySelector('[role="dialog"]')!.textContent ?? "";
    expect(testo).toContain("lezioni/01-intro.md");
    expect(testo).toContain("1 dicembre 2026");
    expect(testo).toContain("Bozza");
    expect(testo).toContain("studio");
    expect(testo).toContain("ia");
    expect(testo).toContain("corso");
    expect(testo).toContain("diritto");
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

describe("selezione in un artefatto → chiedi all'agente (ticket 203)", () => {
  const DOCUMENTO = [
    "---",
    "title: Il briefing di oggi",
    "tags: [studio]",
    "---",
    "",
    "# Il briefing di oggi",
    "",
    "## Le fonti",
    "",
    "Questa fonte parla di una cosa importante.",
    "",
    "## Le decisioni",
    "",
    "Un'altra riga da leggere.",
  ].join("\n");

  function seleziona(paragrafo: Element) {
    act(() => {
      const range = document.createRange();
      range.selectNodeContents(paragrafo);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      paragrafo.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
    });
  }

  function bottoneDi(testo: string): HTMLButtonElement {
    return [...document.body.querySelectorAll('[role="toolbar"] button')].find(
      (b) => b.textContent?.trim() === testo,
    ) as HTMLButtonElement;
  }

  test("selezionando un passaggio compare l'azione discreta e «Spiega» lascia la bozza nel composer", async () => {
    contenuti.a1 = { id: "a1", kind: "md", content: DOCUMENTO };
    const host = monta(<Shell />);
    await attendi(() => host.textContent?.includes("Il briefing di oggi") ?? false);
    await attendi(() => host.querySelector("textarea") !== null);

    clicca(host.querySelector('button[aria-label="Apri Il briefing di oggi"]')!);
    await attendi(() => host.textContent?.includes("Questa fonte parla") ?? false);

    // Prima della selezione non c'è nessuna azione.
    expect(document.body.querySelector('[role="toolbar"]')).toBeNull();

    const paragrafo = [...host.querySelectorAll("p")].find((p) =>
      p.textContent?.includes("Questa fonte parla"),
    )!;
    seleziona(paragrafo);

    const toolbar = document.body.querySelector('[role="toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar!.textContent).toContain("Spiega");
    expect(toolbar!.textContent).toContain("Chiedi all'agente");

    act(() => {
      bottoneDi("Spiega").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    const atteso = [
      "Spiega questo passaggio:",
      "",
      "> Questa fonte parla di una cosa importante.",
      "",
      "Artefatto: Il briefing di oggi — briefings/2026-12-16.md",
      "Sezione: Le fonti",
    ].join("\n");
    await attendi(
      () => (host.querySelector("textarea") as HTMLTextAreaElement)?.value === atteso,
    );
    await attendi(
      () =>
        host.querySelector('[data-testid="percorso"]')?.textContent === "/books/chat/chat-1",
    );
    // La bozza si vede e si può correggere: nessun turno parte da solo.
    expect(chiamate.some((c) => c.method === "POST" && c.url.includes("/messages"))).toBe(false);
    expect(document.body.querySelector('[role="toolbar"]')).toBeNull();
  });

  test("«Chiedi all'agente» su un artefatto senza chat apre una chat nuova, sempre senza inviare", async () => {
    serverArtefatti = [artefatto({ id: "a2", chatId: null, title: "Lezione" })];
    contenuti.a2 = {
      id: "a2",
      kind: "md",
      content: "# Lezione\n\n## Prima parte\n\nIl passaggio da capire.",
    };
    const host = monta(<Shell />);
    await attendi(() => host.textContent?.includes("Lezione") ?? false);
    await attendi(() => host.querySelector("textarea") !== null);

    clicca(host.querySelector('button[aria-label="Apri Lezione"]')!);
    await attendi(() => host.textContent?.includes("Il passaggio da capire") ?? false);

    const paragrafo = [...host.querySelectorAll("p")].find((p) =>
      p.textContent?.includes("Il passaggio da capire"),
    )!;
    seleziona(paragrafo);
    expect(document.body.querySelector('[role="toolbar"]')).not.toBeNull();
    act(() => {
      bottoneDi("Chiedi all'agente").dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });

    await attendi(() => chiamate.some((c) => c.method === "POST" && c.url.endsWith("/chats")));
    const atteso = [
      "Chiedi all'agente su questo passaggio:",
      "",
      "> Il passaggio da capire.",
      "",
      "Artefatto: Lezione — briefings/2026-12-16.md",
      "Sezione: Prima parte",
    ].join("\n");
    await attendi(
      () => (host.querySelector("textarea") as HTMLTextAreaElement)?.value === atteso,
    );
    expect(chiamate.some((c) => c.method === "POST" && c.url.includes("/messages"))).toBe(false);
  });

  test("una pagina HTML non ha l'azione di selezione: sta in un iframe sandbox", async () => {
    serverArtefatti = [
      artefatto({ id: "h1", path: "report/index.html", kind: "html", title: "Report" }),
    ];
    contenuti.h1 = {
      id: "h1",
      kind: "html",
      content: "<html><body><h1>Report</h1><p>Testo dentro la pagina.</p></body></html>",
    };
    const host = monta(<Shell />);
    await attendi(() => host.textContent?.includes("Report") ?? false);
    await attendi(() => host.querySelector("textarea") !== null);

    clicca(host.querySelector('button[aria-label="Apri Report"]')!);
    await attendi(() => host.querySelector("iframe") !== null);
    expect(host.querySelector('[role="toolbar"]')).toBeNull();
    expect(host.querySelector("iframe")!.getAttribute("sandbox")).toBe("");
  });

  test("la data nella riga piatta dell'artefatto sta in text-data sotto il titolo", async () => {
    serverArtefatti = [
      artefatto({
        id: "a1",
        title: "TCP e UDP",
        path: "studio/reti/01-tcp-udp.md",
        tags: ["reti", "protocolli"],
        updatedAt: "2026-12-17T10:00:00.000Z",
      }),
    ];
    const host = monta(<Shell />);
    await attendi(() => host.textContent?.includes("TCP e UDP") ?? false);
    const dateLine = [...host.querySelectorAll("p")].find((p) =>
      p.textContent?.includes("2026"),
    )!;
    expect(dateLine.className.split(/\s+/)).toContain("text-data");
    expect(dateLine.textContent?.trim()).toBe("16 dicembre 2026");
  });
});
