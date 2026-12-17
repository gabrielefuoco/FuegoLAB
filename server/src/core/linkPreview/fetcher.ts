import { isIP } from "node:net";

/**
 * Fetcher **lato server** delle anteprime OpenGraph (ticket 181).
 *
 * Il browser non parla mai con il sito remoto: chiede `GET /api/link-preview?url=…`
 * al nostro server, che scarica la pagina con cache, timeout, limite di byte e difese
 * anti-SSRF (niente loopback/private/link-local, host bloccati, redirect rivalidati).
 * Ogni fallimento è silenzioso: `null`, e nel renderer resta il link di sempre.
 */

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
}

export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface DnsAddress {
  address: string;
  family: number;
}

export type LookupHost = (hostname: string) => Promise<readonly DnsAddress[]>;

export interface LinkPreviewFetcherOptions {
  fetchImpl?: FetchLike;
  lookup?: LookupHost;
  now?: () => number;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  cacheTtlMs?: number;
  negativeCacheTtlMs?: number;
  cacheMaxEntries?: number;
}

export interface LinkPreviewFetcher {
  fetchPreview(rawUrl: string): Promise<LinkPreview | null>;
}

const DEFAULT_TIMEOUT_MS = 4_000;
const DEFAULT_MAX_BYTES = 256 * 1024;
const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000;
const DEFAULT_NEGATIVE_CACHE_TTL_MS = 60 * 1000;
const DEFAULT_CACHE_MAX_ENTRIES = 200;

const BLOCKED_EXACT_HOSTS = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "metadata.google.internal.",
  "instance-data",
  "host.docker.internal",
  "gateway.docker.internal",
]);

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

function cleanHostname(hostname: string): string {
  return hostname
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .replace(/\.$/, "")
    .toLowerCase();
}

function ipv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    nums.push(value);
  }
  return nums as [number, number, number, number];
}

function isPrivateIpv4Parts(a: number, b: number, c: number, d: number): boolean {
  void c;
  void d;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local / metadata cloud
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

function isPrivateIpv4(host: string): boolean {
  const octets = ipv4Octets(host);
  if (!octets) return true;
  return isPrivateIpv4Parts(...octets);
}

function parseIpv6Groups(host: string): number[] | null {
  let input = host.toLowerCase();
  if (!input.includes(":")) return null;

  if (input.includes(".")) {
    const lastColon = input.lastIndexOf(":");
    if (lastColon === -1) return null;
    const v4 = ipv4Octets(input.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    input = `${input.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = input.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const parse = (part: string): number => {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return Number.NaN;
    return Number.parseInt(part, 16);
  };

  if (halves.length === 2) {
    const total = left.length + right.length;
    if (total > 7) return null;
    const groups = [
      ...left.map(parse),
      ...new Array<number>(8 - total).fill(0),
      ...right.map(parse),
    ];
    return groups.every(Number.isFinite) ? groups : null;
  }

  if (left.length !== 8) return null;
  const groups = left.map(parse);
  return groups.every(Number.isFinite) ? groups : null;
}

function isBlockedIpv6(host: string): boolean {
  const raw = host.split("%")[0] ?? host;
  const groups = parseIpv6Groups(raw);
  if (!groups) return true;
  const g0 = groups[0]!;
  const g1 = groups[1]!;
  // ::, ::1, IPv4-compatible e IPv4-mapped: tutti bloccati (il mapped può nascondere 127.x).
  if (groups.slice(0, 5).every((g) => g === 0)) return true;
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentazione
  if (g0 === 0x0064 && g1 === 0xff9b) return true; // NAT64
  // Solo global unicast 2000::/3: tutto il resto è riservato/non instradabile.
  return (g0 & 0xe000) !== 0x2000;
}

/** `true` se l'host non è un nome pubblico risolvibile o è un IP privato/riservato. */
export function isBlockedHostname(hostname: string): boolean {
  const host = cleanHostname(hostname);
  if (!host) return true;
  if (host.includes("%")) return true;
  if (BLOCKED_EXACT_HOSTS.has(host)) return true;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;

  const version = isIP(host);
  if (version === 4) return isPrivateIpv4(host);
  if (version === 6) return isBlockedIpv6(host);
  // Un nome senza punto è una ricerca LAN/NetBIOS, non un sito pubblico.
  if (!host.includes(".")) return true;
  return false;
}

/** Normalizza e valida un URL di pagina: http/https, porta standard, niente credenziali/frammenti. */
export function normalizePreviewUrl(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port) {
    const isDefaultPort =
      (url.protocol === "http:" && url.port === "80") ||
      (url.protocol === "https:" && url.port === "443");
    if (!isDefaultPort) return null;
  }
  if (!url.hostname) return null;
  if (isBlockedHostname(url.hostname)) return null;
  url.hash = "";
  return url.toString();
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (full, entity: string) => {
    if (entity.startsWith("#")) {
      const hex = entity[1]?.toLowerCase() === "x";
      const code = hex
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
      return full;
    }
    return named[entity.toLowerCase()] ?? full;
  });
}

function normalizeText(value: string | undefined | null, maxLength: number): string | null {
  if (!value) return null;
  const cleaned = decodeHtmlEntities(value).replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.length > maxLength
    ? `${cleaned.slice(0, Math.max(1, maxLength - 1))}…`
    : cleaned;
}

function parseMetaAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const body = tag
    .replace(/^<meta\b/i, "")
    .replace(/\/?>$/, "");
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    const key = match[1]!.toLowerCase();
    if (key in attrs) continue;
    attrs[key] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return attrs;
}

function resolveHttpUrl(raw: string | undefined | null, baseUrl: string): string | null {
  const value = normalizeText(raw, 2_000);
  if (!value) return null;
  try {
    const resolved = new URL(value, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    if (resolved.username || resolved.password) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

/** Estrae i metadati OpenGraph (con fallback Twitter Card / `<title>` / description). */
export function extractOpenGraph(html: string, baseUrl: string): LinkPreview | null {
  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  const scope = head ? head[1]! : html;

  const metas: Record<string, string> = {};
  const metaRe = /<meta\b[^>]*>/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaRe.exec(scope)) !== null) {
    const attrs = parseMetaAttributes(metaMatch[0]);
    const key = (attrs.property ?? attrs.name ?? attrs.itemprop ?? "").toLowerCase();
    const content = attrs.content;
    if (!key || content === undefined) continue;
    if (!(key in metas)) metas[key] = content;
  }

  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(scope)?.[1] ?? null;
  const title = normalizeText(
    metas["og:title"] ?? metas["twitter:title"] ?? titleTag,
    300,
  );
  const description = normalizeText(
    metas["og:description"] ?? metas["twitter:description"] ?? metas["description"],
    600,
  );
  const image = resolveHttpUrl(
    metas["og:image"] ??
      metas["og:image:url"] ??
      metas["og:image:secure_url"] ??
      metas["twitter:image"] ??
      metas["twitter:image:src"],
    baseUrl,
  );
  const siteName = normalizeText(
    metas["og:site_name"] ?? metas["application-name"],
    150,
  );

  if (!title && !description && !image) return null;
  return { url: baseUrl, title, description, image, siteName };
}

async function defaultLookupHost(hostname: string): Promise<readonly DnsAddress[]> {
  const dns = await import("node:dns/promises");
  return dns.lookup(hostname, { all: true, verbatim: true });
}

async function readTextWithLimit(
  res: Response,
  maxBytes: number,
  controller: AbortController,
): Promise<string | null> {
  const rawLength = res.headers.get("content-length");
  if (rawLength !== null) {
    const declared = Number(rawLength);
    if (!Number.isFinite(declared) || declared < 0 || declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
  }

  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxBytes) return null;
    return new TextDecoder().decode(bytes);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        controller.abort();
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export function createLinkPreviewFetcher(
  options: LinkPreviewFetcherOptions = {},
): LinkPreviewFetcher {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const lookup = options.lookup ?? defaultLookupHost;
  const now = options.now ?? (() => Date.now());
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const negativeCacheTtlMs =
    options.negativeCacheTtlMs ?? DEFAULT_NEGATIVE_CACHE_TTL_MS;
  const cacheMaxEntries = options.cacheMaxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;

  const cache = new Map<string, { value: LinkPreview | null; expiresAt: number }>();

  const pruneCache = (currentTime: number): void => {
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= currentTime) cache.delete(key);
    }
    while (cache.size >= cacheMaxEntries) {
      const first = cache.keys().next().value as string | undefined;
      if (first === undefined) break;
      cache.delete(first);
    }
  };

  async function hostIsAllowed(url: URL): Promise<boolean> {
    const host = cleanHostname(url.hostname);
    if (isBlockedHostname(host)) return false;
    if (isIP(host)) return true; // già verificato pubblico da isBlockedHostname

    let addresses: readonly DnsAddress[];
    try {
      addresses = await lookup(host);
    } catch {
      return false;
    }
    if (addresses.length === 0) return false;
    return addresses.every(({ address }) => {
      const cleaned = cleanHostname(address);
      const version = isIP(cleaned);
      if (version === 4) return !isPrivateIpv4(cleaned);
      if (version === 6) return !isBlockedIpv6(cleaned);
      return false;
    });
  }

  async function fetchUncached(startUrl: string): Promise<LinkPreview | null> {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(timeoutMs),
    ]);

    try {
      let currentUrl = startUrl;
      for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(currentUrl);
        } catch {
          return null;
        }
        if (!(await hostIsAllowed(parsedUrl))) return null;

        const res = await fetchImpl(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal,
          headers: {
            accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
            "user-agent": "FuegoLAB-LinkPreview/1.0",
          },
        });

        if (res.status >= 300 && res.status < 400) {
          await res.body?.cancel().catch(() => {});
          if (redirects >= maxRedirects) {
            controller.abort();
            return null;
          }
          const location = res.headers.get("location");
          if (!location) {
            controller.abort();
            return null;
          }
          let resolved: string | null = null;
          try {
            resolved = normalizePreviewUrl(new URL(location, currentUrl).toString());
          } catch {
            resolved = null;
          }
          if (!resolved) {
            controller.abort();
            return null;
          }
          currentUrl = resolved;
          continue;
        }

        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          controller.abort();
          return null;
        }

        const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
        if (
          contentType &&
          !contentType.includes("text/html") &&
          !contentType.includes("application/xhtml+xml")
        ) {
          await res.body?.cancel().catch(() => {});
          controller.abort();
          return null;
        }

        const html = await readTextWithLimit(res, maxBytes, controller);
        if (html === null) {
          controller.abort();
          return null;
        }
        return extractOpenGraph(html, currentUrl);
      }
      return null;
    } catch {
      controller.abort();
      return null;
    }
  }

  return {
    async fetchPreview(rawUrl: string): Promise<LinkPreview | null> {
      const normalized = normalizePreviewUrl(rawUrl);
      if (!normalized) return null;

      const currentTime = now();
      const cached = cache.get(normalized);
      if (cached) {
        if (cached.expiresAt > currentTime) return cached.value;
        cache.delete(normalized);
      }

      const value = await fetchUncached(normalized);
      const expiresAt =
        currentTime + (value ? cacheTtlMs : negativeCacheTtlMs);
      pruneCache(currentTime);
      cache.set(normalized, { value, expiresAt });
      return value;
    },
  };
}
