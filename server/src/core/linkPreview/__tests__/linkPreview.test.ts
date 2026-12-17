import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import {
  createLinkPreviewFetcher,
  extractOpenGraph,
  isBlockedHostname,
  normalizePreviewUrl,
  type LinkPreview,
} from "../fetcher";
import { createLinkPreviewRoutes } from "../routes";

const PUBLIC_LOOKUP = async () => [{ address: "93.184.216.34", family: 4 }];

function appWith(
  deps: Parameters<typeof createLinkPreviewRoutes>[0],
): Hono {
  const app = new Hono();
  app.route("/api", createLinkPreviewRoutes(deps));
  return app;
}

function htmlResponse(
  head: string,
  init: ResponseInit = { status: 200 },
): Response {
  return new Response(
    `<!doctype html><html><head>${head}</head><body><p>corpo</p></body></html>`,
    {
      ...init,
      headers: { "content-type": "text/html; charset=utf-8", ...(init.headers ?? {}) },
    },
  );
}

function encodeUrl(url: string): string {
  return `/api/link-preview?url=${encodeURIComponent(url)}`;
}

describe("link preview: OpenGraph, rotta e cache", () => {
  test("estrae titolo/descrizione/immagine/sito, risolve l'immagine relativa e mette in cache", async () => {
    const calls: string[] = [];
    let nowMs = 1_000_000;
    const app = appWith({
      now: () => nowMs,
      cacheTtlMs: 1_000,
      lookup: PUBLIC_LOOKUP,
      fetchImpl: async (input) => {
        calls.push(String(input));
        return htmlResponse(`
          <meta property="og:title" content="Un titolo &amp; altro">
          <meta property="og:description" content="  Descrizione   con spazi  ">
          <meta property="og:image" content="/img/cover.png">
          <meta property="og:site_name" content="Esempio">
          <title>Fallback</title>
        `);
      },
    });

    const url = "https://example.com/articolo?x=1#frammento";
    const first = await app.request(encodeUrl(url));
    expect(first.status).toBe(200);
    const body = (await first.json()) as { preview: LinkPreview };
    expect(body.preview).toEqual({
      url: "https://example.com/articolo?x=1",
      title: "Un titolo & altro",
      description: "Descrizione con spazi",
      image: "https://example.com/img/cover.png",
      siteName: "Esempio",
    });
    expect(calls).toEqual(["https://example.com/articolo?x=1"]);

    // Stessa richiesta entro il TTL: cache, nessun secondo fetch.
    const second = await app.request(encodeUrl(url));
    expect(((await second.json()) as { preview: LinkPreview }).preview.title).toBe(
      "Un titolo & altro",
    );
    expect(calls).toHaveLength(1);

    // Dopo il TTL si rifà il fetch.
    nowMs += 1_001;
    const third = await app.request(encodeUrl(url));
    expect(third.status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  test("un url mancante o malformato è 400 VALIDATION", async () => {
    const app = appWith({ fetchImpl: async () => htmlResponse("") });
    const missing = await app.request("/api/link-preview");
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { code: string }).code).toBe("VALIDATION");
  });

  test("fallback: title, twitter card e pagina senza metadati", () => {
    const withTitle = extractOpenGraph(
      "<html><head><title>Solo titolo</title></head><body /></html>",
      "https://example.com/",
    );
    expect(withTitle?.title).toBe("Solo titolo");
    expect(withTitle?.description).toBeNull();

    const twitter = extractOpenGraph(
      '<meta name="twitter:title" content="Tw"><meta name="twitter:image" content="//cdn.example.com/a.jpg">',
      "https://example.com/post",
    );
    expect(twitter?.title).toBe("Tw");
    expect(twitter?.image).toBe("https://cdn.example.com/a.jpg");

    expect(extractOpenGraph("<html><body>niente</body></html>", "https://example.com/")).toBeNull();
  });
});

describe("link preview: difese anti-SSRF", () => {
  const blockedUrls = [
    "http://127.0.0.1/",
    "http://127.1/",
    "http://localhost/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fc00::1]/",
    "http://[fe80::1]/",
    "http://10.0.0.5/segreti",
    "http://172.16.4.2/",
    "http://192.168.1.10/",
    "http://169.254.169.254/latest/meta-data",
    "http://100.64.0.1/",
    "http://0.0.0.0/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://printer/",
    "ftp://example.com/file",
    "https://user:pass@example.com/",
    "https://example.com:8443/",
  ];

  test("host bloccati e IP privati non arrivano mai al fetch", async () => {
    let fetchCalls = 0;
    const app = appWith({
      lookup: PUBLIC_LOOKUP,
      fetchImpl: async () => {
        fetchCalls += 1;
        return htmlResponse('<meta property="og:title" content="x">');
      },
    });

    for (const url of blockedUrls) {
      const res = await app.request(encodeUrl(url));
      expect(res.status).toBe(200);
      expect(((await res.json()) as { preview: unknown }).preview).toBeNull();
    }
    expect(fetchCalls).toBe(0);
  });

  test("un hostname che risolve a un IP privato viene rifiutato (DNS)", async () => {
    let fetchCalls = 0;
    const app = appWith({
      lookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "10.0.0.7", family: 4 },
      ],
      fetchImpl: async () => {
        fetchCalls += 1;
        return htmlResponse('<meta property="og:title" content="x">');
      },
    });
    const res = await app.request(encodeUrl("http://misto.example/"));
    expect(((await res.json()) as { preview: unknown }).preview).toBeNull();
    expect(fetchCalls).toBe(0);
  });

  test("un redirect verso un IP privato viene bloccato prima di seguirlo", async () => {
    const calls: string[] = [];
    const app = appWith({
      lookup: PUBLIC_LOOKUP,
      fetchImpl: async (input) => {
        calls.push(String(input));
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/admin" },
        });
      },
    });
    const res = await app.request(encodeUrl("https://example.com/start"));
    expect(((await res.json()) as { preview: unknown }).preview).toBeNull();
    expect(calls).toEqual(["https://example.com/start"]);
  });

  test("un redirect verso un hostname privato viene rivalidato con DNS", async () => {
    const calls: string[] = [];
    const app = appWith({
      lookup: async (hostname) =>
        hostname === "interno.example"
          ? [{ address: "192.168.0.2", family: 4 }]
          : [{ address: "93.184.216.34", family: 4 }],
      fetchImpl: async (input) => {
        calls.push(String(input));
        return new Response(null, {
          status: 301,
          headers: { location: "https://interno.example/pagina" },
        });
      },
    });
    const res = await app.request(encodeUrl("https://example.com/start"));
    expect(((await res.json()) as { preview: unknown }).preview).toBeNull();
    expect(calls).toHaveLength(1);
  });

  test("i redirect sono limitati: al massimo maxRedirects passi", async () => {
    const calls: string[] = [];
    const app = appWith({
      lookup: PUBLIC_LOOKUP,
      maxRedirects: 2,
      fetchImpl: async (input) => {
        calls.push(String(input));
        return new Response(null, {
          status: 302,
          headers: { location: "/ancora" },
        });
      },
    });
    const res = await app.request(encodeUrl("https://example.com/inizio"));
    expect(((await res.json()) as { preview: unknown }).preview).toBeNull();
    expect(calls).toHaveLength(3);
  });

  test("normalizePreviewUrl/isBlockedHostname: casi limite", () => {
    expect(isBlockedHostname("127.0.0.1")).toBe(true);
    expect(isBlockedHostname("example.com")).toBe(false);
    expect(normalizePreviewUrl("javascript:alert(1)")).toBeNull();
    expect(normalizePreviewUrl("https://example.com/ok#frag")).toBe(
      "https://example.com/ok",
    );
  });
});

describe("link preview: timeout, botte e fallimenti silenziosi", () => {
  test("un sito che non risponde scade nel timeout e ritorna preview null", async () => {
    const app = appWith({
      timeoutMs: 30,
      lookup: PUBLIC_LOOKUP,
      fetchImpl: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (!signal) return;
          signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    });
    const res = await app.request(encodeUrl("https://lentissimo.example/"));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { preview: unknown }).preview).toBeNull();
  });

  test("un body oltre il limite viene scartato (anche senza content-length)", async () => {
    const big = `<meta property="og:title" content="ok">${"x".repeat(500)}`;
    const fetcher = createLinkPreviewFetcher({
      maxBytes: 100,
      lookup: PUBLIC_LOOKUP,
      fetchImpl: async () => {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(big.slice(0, 200)));
            controller.enqueue(encoder.encode(big.slice(200)));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      },
    });
    expect(await fetcher.fetchPreview("https://example.com/grande")).toBeNull();
  });

  test("content-type non HTML, status errore e body vuoto danno null", async () => {
    const fetcher = createLinkPreviewFetcher({
      lookup: PUBLIC_LOOKUP,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/binario")) {
          return new Response("binario", {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          });
        }
        if (url.endsWith("/404")) {
          return new Response("not found", { status: 404 });
        }
        return htmlResponse("");
      },
    });
    expect(await fetcher.fetchPreview("https://example.com/binario")).toBeNull();
    expect(await fetcher.fetchPreview("https://example.com/404")).toBeNull();
    expect(await fetcher.fetchPreview("https://example.com/vuota")).toBeNull();
  });

  test("un URL non valido ritorna null senza fetch", async () => {
    let fetchCalls = 0;
    const fetcher = createLinkPreviewFetcher({
      lookup: PUBLIC_LOOKUP,
      fetchImpl: async () => {
        fetchCalls += 1;
        return htmlResponse('<meta property="og:title" content="x">');
      },
    });
    expect(await fetcher.fetchPreview("non-un-url")).toBeNull();
    expect(await fetcher.fetchPreview("file:///etc/passwd")).toBeNull();
    expect(fetchCalls).toBe(0);
  });
});
