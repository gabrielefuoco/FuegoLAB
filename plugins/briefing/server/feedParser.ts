import { DomUtils, parseDocument } from "htmlparser2";

/**
 * Normalizzazione dei feed del Briefing (ticket 184): RSS 2.0, Atom e il feed XML dei
 * canali YouTube sono tutti lo stesso `ParsedFeedItem`.
 *
 * Il parsing XML non è a mano: `htmlparser2` in `xmlMode`gestisce CDATA, entità, tag
 * self-closing, namespace (`media:description`, `yt:videoId`) e feed sporchi senza
 * lanciare. Qui c'è solo la lettura dei campi e la pulizia del sommario.
 */

export type ParsedFeedFormat = "rss" | "atom" | "unknown";

export interface ParsedFeedItem {
  /** Identità dell'entry nel feed: `guid` (RSS), `id` (Atom/YouTube), altrimenti l'URL. */
  guid: string;
  /** URL normalizzato (senza `utm_*` né fragment), risolto contro il feed se relativo. */
  url: string;
  title: string;
  summary: string;
  publishedAt: Date | null;
}

export interface ParsedFeed {
  format: ParsedFeedFormat;
  title: string;
  items: ParsedFeedItem[];
}

export interface ParseFeedOptions {
  /** URL del feed: serve a risolvere i link relativi. */
  baseUrl?: string;
  /** Tetto del sommario in caratteri (default 1200, come la skill rss-feed). */
  summaryMaxLength?: number;
}

type Element = ReturnType<typeof DomUtils.findAll>[number];

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  middot: "·",
  bull: "•",
  euro: "€",
};

/** Decodifica entità XML/HTML comuni e numeriche (senza dipendere da un DOM). */
export function decodeEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g,
    (match, body: string) => {
      if (body.startsWith("#x") || body.startsWith("#X")) {
        const code = Number.parseInt(body.slice(2), 16);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (body.startsWith("#")) {
        const code = Number.parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? match;
    },
  );
}

/**
 * Toglie HTML e script da un sommario, decodifica le entità e compatta gli spazi.
 * È lo stesso lavoro di `clean_html_text` della skill rss-feed: il modello legge testo,
 * non markup.
 */
export function cleanHtmlText(
  input: string | null | undefined,
  maxLength = 1200,
): string {
  if (!input) return "";
  let text = String(input);
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ");
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<[^>]*>/g, " ");
  text = decodeEntities(text);
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLength) {
    text = `${text.slice(0, maxLength)}…`;
  }
  return text;
}

/**
 * URL canonico per la deduplica: niente `utm_*` (e niente fragment), host normalizzato
 * da `URL`, parametri restanti nell'ordine originale. `null` se non è un URL http(s).
 */
export function normalizeUrl(
  raw: string | null | undefined,
  baseUrl?: string,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const kept: Array<[string, string]> = [];
  for (const [key, value] of url.searchParams) {
    if (key.toLowerCase().startsWith("utm_")) continue;
    kept.push([key, value]);
  }
  url.search = "";
  for (const [key, value] of kept) {
    url.searchParams.append(key, value);
  }
  url.hash = "";
  return url.toString();
}

const ISO_WITHOUT_TZ =
  /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;
const RFC2822_WITHOUT_TZ =
  /^(?:[A-Za-z]{3},\s*)?\d{1,2}\s+[A-Za-z]{3}\s+\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s+[A-Z]{2,5})?$/;

/**
 * Data di pubblicazione tollerante: ISO 8601, RFC 2822 e le forme sporche dei feed
 * reali (`2024-12-10 09:00:00`, `Tue, 10 Dec 2024 09:00:00`). Senza fuso si assume UTC,
 * mai l'ora locale del server. `null` se non si riesce a leggere.
 */
export function parseFeedDate(
  raw: string | null | undefined,
): Date | null {
  if (!raw) return null;
  let value = String(raw).trim();
  if (!value) return null;

  if (ISO_WITHOUT_TZ.test(value)) {
    value = value.includes("T")
      ? `${value}Z`
      : value.includes(" ")
        ? `${value.replace(" ", "T")}Z`
        : `${value}T00:00:00Z`;
  } else if (RFC2822_WITHOUT_TZ.test(value)) {
    // Solo se non c'è già un fuso (GMT/UTC/+0200...). Le forme con fuso le legge Date.parse.
    if (!/(?:GMT|UTC|UT|[+-]\d{4}|[+-]\d{2}:?\d{2})\s*$/i.test(value)) {
      value = `${value} GMT`;
    }
  }

  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms);
}

function tagName(node: { name?: string }): string {
  return (node.name ?? "").toLowerCase();
}

function directChildren(element: Element, names: readonly string[]): Element[] {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const out: Element[] = [];
  for (const child of element.children) {
    if (DomUtils.isTag(child) && wanted.has(tagName(child))) out.push(child);
  }
  return out;
}

/** Prima occorrenza (figlia diretta, poi discendente) fra i nomi dati, nell'ordine dei nomi. */
function findFirst(element: Element, names: readonly string[]): Element | null {
  for (const name of names.map((entry) => entry.toLowerCase())) {
    for (const child of element.children) {
      if (DomUtils.isTag(child) && tagName(child) === name) return child;
    }
  }
  for (const name of names.map((entry) => entry.toLowerCase())) {
    const found = DomUtils.findOne(
      (candidate) => tagName(candidate) === name,
      element.children,
    );
    if (found) return found;
  }
  return null;
}

function textOf(element: Element | null): string {
  if (!element) return "";
  const parts: string[] = [];
  const walk = (node: Element["children"][number]): void => {
    if (typeof node !== "object" || node === null) return;
    if (DomUtils.isTag(node)) {
      const name = tagName(node);
      // Un feed sporco può incollare <script>/<style> veri dentro <description>:
      // si salta tutto il sottoalbero, non solo i tag.
      if (name === "script" || name === "style") return;
      for (const child of node.children) walk(child);
      return;
    }
    const nodeType = (node as { type?: unknown }).type;
    if (nodeType === "comment" || nodeType === "directive") return;
    const withChildren = node as { children?: unknown };
    if (Array.isArray(withChildren.children)) {
      for (const child of withChildren.children as Element["children"]) {
        walk(child);
      }
      return;
    }
    const withData = node as { data?: unknown };
    if (typeof withData.data === "string") parts.push(withData.data);
  };
  for (const child of element.children) walk(child);
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function findText(element: Element, names: readonly string[]): string {
  return textOf(findFirst(element, names));
}

function atomLink(entry: Element): string {
  const links = directChildren(entry, ["link"]);
  let fallback = "";
  for (const link of links) {
    const href = link.attribs?.href?.trim();
    if (!href) {
      const text = textOf(link);
      if (text) {
        fallback ||= text;
      }
      continue;
    }
    const rel = (link.attribs?.rel ?? "alternate").trim().toLowerCase();
    if (rel === "alternate" || rel === "") return href;
    // `rel="self"`, `enclosure`, ...: solo ripiego se non c'è un alternate.
    if (!fallback && /^https?:\/\//i.test(href)) fallback = href;
  }
  return fallback || textOf(links[0] ?? null);
}

function parseEntry(
  entry: Element,
  format: "rss" | "atom",
  options: { baseUrl?: string; summaryMaxLength: number },
): ParsedFeedItem | null {
  // Il titolo non è HTML da ripulire (un `<` letterale è testo): si decodificano le
  // entità e si compattano gli spazi, senza togliere tag.
  const title = decodeEntities(
    findText(entry, ["title", "media:title"]),
  )
    .replace(/\s+/g, " ")
    .trim();

  let rawLink: string;
  let rawGuid: string;
  let rawSummary: string;
  let rawDate: string;

  if (format === "atom") {
    rawLink = atomLink(entry);
    rawGuid = findText(entry, ["id", "yt:videoid"]);
    const videoId = findText(entry, ["yt:videoid"]);
    if (!rawLink && videoId) {
      rawLink = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    }
    rawSummary = findText(entry, ["summary", "media:description", "content"]);
    rawDate = findText(entry, ["published", "updated", "issued", "created"]);
  } else {
    rawLink = findText(entry, ["link", "atom:link"]);
    if (!rawLink) {
      const atomLinkEl = directChildren(entry, ["link"]).find(
        (candidate) => candidate.attribs?.href,
      );
      rawLink = atomLinkEl?.attribs?.href ?? "";
    }
    rawGuid = findText(entry, ["guid", "id"]);
    rawSummary = findText(entry, [
      "description",
      "content:encoded",
      "summary",
      "media:description",
    ]);
    rawDate = findText(entry, ["pubdate", "published", "dc:date", "updated", "date"]);
  }

  // Se il link manca, un guid che è un URL fa da link (RSS con guid isPermaLink).
  if (!rawLink && /^https?:\/\//i.test(rawGuid.trim())) rawLink = rawGuid.trim();

  const url = normalizeUrl(rawLink, options.baseUrl);
  if (!url) return null;

  const guid = rawGuid.trim() || url;
  const publishedAt = parseFeedDate(rawDate);
  const summary = cleanHtmlText(rawSummary, options.summaryMaxLength);

  return {
    guid,
    url,
    title: title || url,
    summary,
    publishedAt,
  };
}

/**
 * Legge un feed RSS 2.0, Atom o YouTube XML. Restituisce `format: "unknown"` con zero
 * item se il documento non è un feed riconoscibile (il job lo segnala come errore).
 */
export function parseFeed(
  xml: string | Uint8Array,
  options: ParseFeedOptions = {},
): ParsedFeed {
  const text =
    typeof xml === "string" ? xml : new TextDecoder("utf-8").decode(xml);
  const doc = parseDocument(text, {
    xmlMode: true,
    decodeEntities: true,
    lowerCaseTags: false,
    lowerCaseAttributeNames: false,
  });

  const root = DomUtils.findOne(
    (element) => {
      const name = tagName(element);
      return name === "rss" || name === "feed" || name === "rdf:rdf";
    },
    doc.children,
  );
  if (!root) return { format: "unknown", title: "", items: [] };

  const format: "rss" | "atom" =
    tagName(root) === "feed" ? "atom" : "rss";
  const entryName = format === "atom" ? "entry" : "item";
  const entries = DomUtils.findAll(
    (element) => tagName(element) === entryName,
    root.children,
  );

  const parseOptions = {
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    summaryMaxLength: options.summaryMaxLength ?? 1200,
  };

  const items: ParsedFeedItem[] = [];
  for (const entry of entries) {
    const item = parseEntry(entry, format, parseOptions);
    if (item) items.push(item);
  }

  return {
    format,
    title: findText(root, ["title"]),
    items,
  };
}
