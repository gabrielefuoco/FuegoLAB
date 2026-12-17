import fs from "node:fs";
import path from "node:path";
import { DomUtils, parseDocument } from "htmlparser2";
import { Type, type Static } from "typebox";
import type {
  CustomToolDefinition,
  ToolContext,
} from "@core/registry/types";
import { workspaceDirFor } from "@core/workspace/paths";
import { todayIsoInRome } from "@core/providers/pi/today";
import {
  BriefingValidationError,
  briefingService as defaultBriefingService,
  type BriefingDatabase,
  type BriefingService,
} from "./briefingService";
import { normalizeUrl, parseFeed } from "./feedParser";
import type { FetchLike } from "./fetchJob";
import type { BriefingSourceDto, BriefingSourceKind } from "./types";

/**
 * I tool del Curatore (ticket 185): fonti e item del Briefing. Stanno nel plugin perché
 * leggono `briefing_sources`/`briefing_items` dell'istanza; il resto (leggere i briefing
 * passati, scrivere il file, salvarlo come artefatto, cercare sul web) sono i tool del Core.
 *
 * Tutte le query passano da `BriefingService` filtrato sull'`instanceId` del turno.
 */

const USER_AGENT = "FuegoLAB-Briefing/0.1 (+https://fuegolab.local)";
const DISCOVERY_TIMEOUT_MS = 15_000;
const DEFAULT_ITEMS_LIMIT = 50;
const MAX_ITEMS_LIMIT = 100;
const SUMMARY_MAX_CHARS = 400;

const SourceKindSchema = Type.Union([
  Type.Literal("rss"),
  Type.Literal("youtube"),
]);
const SourceTierSchema = Type.Union([
  Type.Literal("important"),
  Type.Literal("normal"),
]);

const ListSourcesParamsSchema = Type.Object({}, { additionalProperties: false });

const AddSourceParamsSchema = Type.Object(
  {
    url: Type.String({
      minLength: 1,
      maxLength: 2048,
      description:
        "URL da cui ricavare il feed: canale/handle YouTube, sito o blog, oppure un feed RSS/Atom già pronto.",
    }),
    name: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 200,
        description:
          "Nome della fonte. Se manca si propone il titolo del feed (o l'host).",
      }),
    ),
    tier: Type.Optional(
      Type.Union([Type.Literal("important"), Type.Literal("normal")], {
        description:
          "`important` = candidata a finire In evidenza nel briefing; `normal` = passa dal filtro qualità. Default: normal.",
      }),
    ),
    category: Type.Optional(
      Type.String({
        maxLength: 80,
        description: "Etichetta libera facoltativa (raggruppa nel pannello).",
      }),
    ),
    active: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const SetSourceParamsSchema = Type.Object(
  {
    source: Type.String({
      minLength: 1,
      description: "Id oppure nome esatto della fonte da modificare.",
    }),
    tier: Type.Optional(SourceTierSchema),
    active: Type.Optional(Type.Boolean()),
    name: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 200,
        description: "Nuovo nome della fonte (rinomina).",
      }),
    ),
  },
  { additionalProperties: false },
);

const GetItemsParamsSchema = Type.Object(
  {
    since: Type.Optional(
      Type.String({
        description:
          "Data ISO (`YYYY-MM-DD` o datetime): item pubblicati da allora. Se manca, si parte dall'ultimo briefing nel workspace (o dalle ultime 24h).",
      }),
    ),
    sourceId: Type.Optional(
      Type.String({ description: "Solo gli item di questa fonte." }),
    ),
    limit: Type.Optional(
      Type.Number({
        minimum: 1,
        maximum: MAX_ITEMS_LIMIT,
        description: `Numero massimo di item (default ${DEFAULT_ITEMS_LIMIT}, max ${MAX_ITEMS_LIMIT}).`,
      }),
    ),
  },
  { additionalProperties: false },
);

export interface BriefingToolsDeps {
  service?: BriefingService;
  fetchImpl?: FetchLike;
  database?: BriefingDatabase;
  /**
   * Workspace dell'istanza (da cui si leggono i briefing passati in `briefings/`).
   * Default: quello dell'`instanceId` del turno.
   */
  workspaceDir?: string;
  /** Orologio iniettabile (default 24h quando non ci sono briefing passati). */
  now?: () => Date;
}

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    details: {},
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** L'istanza del turno: le fonti del Briefing sono dell'istanza, non dell'utente. */
function requireInstanceId(ctx: ToolContext): string {
  if (!ctx.instanceId) {
    throw new Error(
      "ToolContext senza instanceId: le fonti del Briefing sono di un'istanza, non di un utente.",
    );
  }
  return ctx.instanceId;
}

function compactSource(source: BriefingSourceDto) {
  return {
    id: source.id,
    name: source.name,
    url: source.url,
    kind: source.kind,
    tier: source.tier,
    active: source.active,
    category: source.category,
    lastFetchAt: source.lastFetchAt,
  };
}

// ---------------------------------------------------------------------------
// Discovery del feed (briefing_add_source): nessuna rete nei test, fetchInjectato.
// ---------------------------------------------------------------------------

export type FeedDiscoveryFailureReason =
  | "invalid_url"
  | "unsupported"
  | "no_feed"
  | "fetch_failed"
  | "not_a_feed";

export interface DiscoveredFeed {
  url: string;
  kind: BriefingSourceKind;
  title: string;
  items: number;
  latestPublishedAt: string | null;
}

export type FeedDiscoveryResult =
  | { ok: true; feed: DiscoveredFeed }
  | { ok: false; reason: FeedDiscoveryFailureReason; message: string };

type FetchTextResult =
  | {
      ok: true;
      status: number;
      contentType: string;
      body: string;
      finalUrl: string;
    }
  | { ok: false; message: string };

const DISCOVERY_HEADERS: Record<string, string> = {
  "User-Agent": USER_AGENT,
  Accept:
    "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5",
};

async function fetchText(
  fetchImpl: FetchLike,
  url: string,
): Promise<FetchTextResult> {
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { ...DISCOVERY_HEADERS },
      redirect: "follow",
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });
    const body = await res.text();
    return {
      ok: true,
      status: res.status,
      contentType: res.headers.get("content-type") ?? "",
      body,
      finalUrl: res.url || url,
    };
  } catch (error) {
    return { ok: false, message: errorMessage(error) };
  }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
}

function isYouTubeHost(host: string): boolean {
  const clean = normalizeHost(host);
  return (
    clean === "youtube.com" ||
    clean === "youtu.be" ||
    clean === "youtube-nocookie.com"
  );
}

/** Un feed valido si riconosce dal parser: RSS, Atom o feed XML di canale YouTube. */
function summarizeFeed(
  url: string,
  kind: BriefingSourceKind,
  body: string,
): DiscoveredFeed | null {
  const parsed = parseFeed(body, { baseUrl: url });
  if (parsed.format === "unknown") return null;
  let latest: number | null = null;
  for (const item of parsed.items) {
    const time = item.publishedAt?.getTime() ?? null;
    if (time === null) continue;
    if (latest === null || time > latest) latest = time;
  }
  return {
    url,
    kind,
    title: parsed.title.trim() || hostnameOf(url),
    items: parsed.items.length,
    latestPublishedAt: latest === null ? null : new Date(latest).toISOString(),
  };
}

function youtubeFeedUrl(channelId: string): string {
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
}

function extractChannelId(html: string): string | null {
  const patterns = [
    /"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{8,})"/,
    /[?&]channel_id=(UC[A-Za-z0-9_-]{8,})/,
    /youtube\.com\/channel\/(UC[A-Za-z0-9_-]{8,})/,
    /itemprop="identifier"\s+content="(UC[A-Za-z0-9_-]{8,})"/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(html);
    if (match) return match[1];
  }
  return null;
}

async function validateFeed(
  feedUrl: string,
  kind: BriefingSourceKind,
  fetchImpl: FetchLike,
): Promise<FeedDiscoveryResult> {
  const res = await fetchText(fetchImpl, feedUrl);
  if (!res.ok) {
    return {
      ok: false,
      reason: "fetch_failed",
      message: `Il feed ${feedUrl} non è raggiungibile: ${res.message}.`,
    };
  }
  if (res.status < 200 || res.status >= 300) {
    return {
      ok: false,
      reason: "not_a_feed",
      message: `Il feed ${feedUrl} ha risposto HTTP ${res.status}: non è un feed valido.`,
    };
  }
  const feed = summarizeFeed(feedUrl, kind, res.body);
  if (!feed) {
    return {
      ok: false,
      reason: "not_a_feed",
      message: `${feedUrl} risponde ma non è un feed RSS/Atom/YouTube riconoscibile.`,
    };
  }
  return { ok: true, feed };
}

async function resolveYouTubeChannel(
  pageUrl: string,
  fetchImpl: FetchLike,
): Promise<FeedDiscoveryResult> {
  const page = await fetchText(fetchImpl, pageUrl);
  if (!page.ok) {
    return {
      ok: false,
      reason: "fetch_failed",
      message: `Non riesco a leggere la pagina YouTube ${pageUrl}: ${page.message}.`,
    };
  }
  if (page.status < 200 || page.status >= 300) {
    return {
      ok: false,
      reason: "no_feed",
      message: `La pagina YouTube ${pageUrl} ha risposto HTTP ${page.status}: non posso ricavarne l'id del canale.`,
    };
  }
  const channelId = extractChannelId(page.body);
  if (!channelId) {
    return {
      ok: false,
      reason: "no_feed",
      message:
        `Non ho trovato l'id del canale nella pagina YouTube ${pageUrl}. ` +
        "Incolla l'URL del canale nella forma https://www.youtube.com/channel/UC… oppure il link del suo feed.",
    };
  }
  return validateFeed(youtubeFeedUrl(channelId), "youtube", fetchImpl);
}

async function discoverYouTube(
  url: URL,
  fetchImpl: FetchLike,
): Promise<FeedDiscoveryResult> {
  const host = normalizeHost(url.hostname);
  if (host === "youtu.be") {
    return {
      ok: false,
      reason: "unsupported",
      message:
        "È il link di un video YouTube: serve il canale (es. https://www.youtube.com/@nome oppure …/channel/UC…).",
    };
  }

  const channelMatch = /^\/channel\/(UC[A-Za-z0-9_-]{8,})/i.exec(url.pathname);
  if (channelMatch) {
    return validateFeed(youtubeFeedUrl(channelMatch[1]), "youtube", fetchImpl);
  }

  if (url.pathname === "/feeds/videos.xml") {
    const channelId = url.searchParams.get("channel_id");
    if (channelId) {
      return validateFeed(url.toString(), "youtube", fetchImpl);
    }
    return {
      ok: false,
      reason: "no_feed",
      message:
        "Nel link del feed YouTube manca `channel_id`: incolla l'URL del canale o il feed completo.",
    };
  }

  if (
    url.pathname.startsWith("/watch") ||
    url.pathname.startsWith("/shorts") ||
    url.pathname.startsWith("/playlist") ||
    url.pathname.startsWith("/live")
  ) {
    return {
      ok: false,
      reason: "unsupported",
      message:
        "È il link di un video/playlist YouTube: per seguirlo nel briefing serve il canale (es. https://www.youtube.com/@nome oppure …/channel/UC…).",
    };
  }

  if (
    /^\/(?:@|c\/|user\/)/.test(url.pathname) ||
    /^\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname)
  ) {
    return resolveYouTubeChannel(url.toString(), fetchImpl);
  }

  return {
    ok: false,
    reason: "no_feed",
    message:
      `Non riconosco in ${url.toString()} un canale YouTube: usa https://www.youtube.com/@handle oppure https://www.youtube.com/channel/UC…`,
  };
}

/** I `<link rel="alternate">` RSS/Atom dichiarati dall'HTML della pagina, risolti in assoluto. */
function extractAlternateFeeds(html: string, baseUrl: string): string[] {
  const doc = parseDocument(html);
  const links = DomUtils.findAll(
    (el) => DomUtils.isTag(el) && el.name.toLowerCase() === "link",
    doc.children,
  );
  const out: string[] = [];
  for (const link of links) {
    if (!DomUtils.isTag(link)) continue;
    const rel = (link.attribs.rel ?? "").toLowerCase();
    const type = (link.attribs.type ?? "").toLowerCase();
    const href = link.attribs.href;
    if (!href) continue;
    if (!rel.split(/\s+/).includes("alternate")) continue;
    const looksLikeFeedType =
      type.includes("rss") || type.includes("atom") || type.includes("xml");
    if (!looksLikeFeedType) continue;
    try {
      const absolute = new URL(href, baseUrl).toString();
      if (!out.includes(absolute)) out.push(absolute);
    } catch {
      // href malformato: si ignora, si passa al probing.
    }
  }
  return out;
}

async function discoverGeneric(
  url: string,
  fetchImpl: FetchLike,
): Promise<FeedDiscoveryResult> {
  const page = await fetchText(fetchImpl, url);
  if (!page.ok) {
    return {
      ok: false,
      reason: "fetch_failed",
      message: `Non riesco a raggiungere ${url}: ${page.message}.`,
    };
  }
  if (page.status < 200 || page.status >= 300) {
    return {
      ok: false,
      reason: "no_feed",
      message: `${url} ha risposto HTTP ${page.status}: da qui non ricavo un feed.`,
    };
  }

  // L'URL è già un feed (RSS/Atom): si valida con questa stessa chiamata.
  const direct = summarizeFeed(page.finalUrl, "rss", page.body);
  if (direct) return { ok: true, feed: direct };

  const tried: string[] = [];

  // 1. `<link rel="alternate" type="application/rss+xml|atom+xml">` nella pagina.
  for (const alternate of extractAlternateFeeds(page.body, page.finalUrl)) {
    if (tried.includes(alternate)) continue;
    tried.push(alternate);
    const res = await fetchText(fetchImpl, alternate);
    if (!res.ok || res.status < 200 || res.status >= 300) continue;
    const feed = summarizeFeed(alternate, "rss", res.body);
    if (feed) return { ok: true, feed };
  }

  // 2. Probing dei percorsi canonici sull'origine.
  const origin = new URL(page.finalUrl).origin;
  for (const probePath of ["/feed", "/rss"]) {
    const candidate = `${origin}${probePath}`;
    if (tried.includes(candidate)) continue;
    tried.push(candidate);
    const res = await fetchText(fetchImpl, candidate);
    if (!res.ok || res.status < 200 || res.status >= 300) continue;
    const feed = summarizeFeed(candidate, "rss", res.body);
    if (feed) return { ok: true, feed };
  }

  const triedNote = tried.length > 0 ? ` Ho provato: ${tried.join(", ")}.` : "";
  return {
    ok: false,
    reason: "no_feed",
    message:
      `Nessun feed trovato su ${page.finalUrl}: la pagina non dichiara un <link rel="alternate"> RSS/Atom ` +
      `e /feed, /rss non restituiscono un feed valido.${triedNote}`,
  };
}

/**
 * Dato un URL qualsiasi, ricava il feed e lo valida **con una chiamata sola** (quella che
 * porta il contenuto del feed): canale/handle YouTube → feed XML nativo; sito → `<link
 * rel="alternate">` oppure probing `/feed`, `/rss`; un feed già pronto si usa così com'è.
 * Se non c'è un feed, dice chiaramente perché (`reason` + `message`).
 */
export async function discoverFeed(
  input: { url: string },
  fetchImpl: FetchLike = fetch,
): Promise<FeedDiscoveryResult> {
  const raw = input.url.trim();
  const normalized = normalizeUrl(raw);
  if (!normalized) {
    return {
      ok: false,
      reason: "invalid_url",
      message: `«${raw}» non è un URL http(s) valido.`,
    };
  }
  const parsed = new URL(normalized);
  if (isYouTubeHost(parsed.hostname)) {
    return discoverYouTube(parsed, fetchImpl);
  }
  return discoverGeneric(parsed.toString(), fetchImpl);
}

// ---------------------------------------------------------------------------
// Item nuovi: dall'ultimo briefing (file `briefings/AAAA-MM-GG.md`) o da una data.
// ---------------------------------------------------------------------------

const BRIEFING_FILE = /^(\d{4}-\d{2}-\d{2})\.md$/;

/** La data (UTC) dell'ultimo briefing nel workspace, letta dai nomi dei file. */
/** Le date `YYYY-MM-DD` dei briefing nel workspace, in ordine crescente. */
export function listBriefingDates(workspaceDir: string | undefined): string[] {
  if (!workspaceDir) return [];
  const dir = path.join(workspaceDir, "briefings");
  let names: string[];
  try {
    if (!fs.existsSync(dir)) return [];
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const dates: string[] = [];
  for (const name of names) {
    const match = BRIEFING_FILE.exec(name);
    if (match) dates.push(match[1]);
  }
  return dates.sort();
}

export function lastBriefingDate(workspaceDir: string | undefined): string | null {
  const dates = listBriefingDates(workspaceDir);
  return dates.length > 0 ? dates[dates.length - 1] : null;
}

/** `YYYY-MM-DD` → mezzanotte UTC; datetime ISO → così com'è. `null` se non è una data. */
export function parseSinceDate(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const date = new Date(`${trimmed}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

function resolveItemsWindow(params: {
  since?: string;
  workspaceDir?: string;
  now: Date;
}):
  | {
      ok: true;
      publishedSince: Date;
      basis: "since" | "last-briefing" | "last-24h";
      lastBriefing: string | null;
    }
  | { ok: false; message: string } {
  if (params.since !== undefined) {
    const parsed = parseSinceDate(params.since);
    if (!parsed) {
      return {
        ok: false,
        message: `Data «${params.since}» non valida: usa \`YYYY-MM-DD\` oppure una data ISO.`,
      };
    }
    return {
      ok: true,
      publishedSince: parsed,
      basis: "since",
      lastBriefing: lastBriefingDate(params.workspaceDir),
    };
  }

  // La base `last-briefing` è il briefing più recente **precedente a oggi**: se oggi il
  // briefing esiste già (seconda generazione, «Genera adesso», `POST /routines/:id/run`),
  // usare quello di oggi vorrebbe dire `since = oggi 00:00` e una finestra vuota — il
  // briefing buono del mattino verrebbe sovrascritto con «Niente di rilevante oggi».
  // Collaudo dal vivo, 2026-12-17.
  const todayKey = todayIsoInRome(params.now);
  const todayBriefing = lastBriefingDate(params.workspaceDir);
  const lastBriefing =
    todayBriefing === null
      ? null
      : todayBriefing < todayKey
        ? todayBriefing
        : (listBriefingDates(params.workspaceDir).filter((date) => date < todayKey).pop() ?? null);
  if (lastBriefing) {
    const parsed = parseSinceDate(lastBriefing);
    if (parsed) {
      return {
        ok: true,
        publishedSince: parsed,
        basis: "last-briefing",
        lastBriefing,
      };
    }
  }

  return {
    ok: true,
    publishedSince: new Date(params.now.getTime() - 24 * 3_600_000),
    basis: "last-24h",
    lastBriefing: null,
  };
}

function compactSummary(summary: string | null): string | null {
  if (!summary) return null;
  const trimmed = summary.trim();
  if (!trimmed) return null;
  return trimmed.length > SUMMARY_MAX_CHARS
    ? `${trimmed.slice(0, SUMMARY_MAX_CHARS)}…`
    : trimmed;
}

function findSourceForUpdate(
  sources: BriefingSourceDto[],
  reference: string,
): { source?: BriefingSourceDto; error?: string } {
  const wanted = reference.trim();
  const byId = sources.find((source) => source.id === wanted);
  if (byId) return { source: byId };
  const lower = wanted.toLowerCase();
  const byName = sources.filter(
    (source) => source.name.trim().toLowerCase() === lower,
  );
  if (byName.length === 1) return { source: byName[0] };
  if (byName.length > 1) {
    return {
      error: `Ci sono ${byName.length} fonti chiamate «${wanted}»: usa l'id (${byName
        .map((source) => source.id)
        .join(", ")}).`,
    };
  }
  const names = sources.map((source) => `«${source.name}» (${source.id})`);
  return {
    error:
      names.length > 0
        ? `Fonte «${wanted}» non trovata. Fonti dell'istanza: ${names.join(", ")}.`
        : `Fonte «${wanted}» non trovata: l'istanza non ha ancora fonti.`,
  };
}

export function createBriefingTools(
  ctx: ToolContext,
  deps: BriefingToolsDeps = {},
): CustomToolDefinition[] {
  const service = deps.service ?? defaultBriefingService;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());
  const instanceId = () => requireInstanceId(ctx);

  const workspaceDirForTurn = (): string | undefined => {
    if (deps.workspaceDir) return deps.workspaceDir;
    const id = ctx.instanceId;
    if (!id) return undefined;
    try {
      return workspaceDirFor(id);
    } catch {
      return undefined;
    }
  };

  return [
    {
      name: "briefing_list_sources",
      label: "Guardo le fonti del briefing...",
      description:
        "Elenca le fonti del Briefing dell'istanza: nome, url, kind (rss/youtube), tier (important/normal), active, categoria e ultimo fetch riuscito. Usalo prima di aggiungere una fonte, per evitare doppioni.",
      parameters: ListSourcesParamsSchema,
      async execute() {
        const sources = service.listSources(instanceId());
        return textResult({
          status: "ok",
          total: sources.length,
          active: sources.filter((source) => source.active).length,
          sources: sources.map(compactSource),
        });
      },
    },

    {
      name: "briefing_add_source",
      label: "Cerco il feed della fonte...",
      description:
        "Aggiunge una fonte al Briefing partendo da un URL: canale o handle YouTube (→ feed XML nativo), sito/blog (→ <link rel=\"alternate\"> oppure probing /feed, /rss) o un feed RSS/Atom già pronto. Valida il feed con una chiamata, propone il nome dal titolo del feed e salva la fonte. Se non trova un feed lo dice chiaramente (reason + message). Il tier lo decide l'utente o l'agente: `important` = candidata a In evidenza, `normal` = default.",
      parameters: AddSourceParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof AddSourceParamsSchema>,
      ) {
        const discovered = await discoverFeed({ url: params.url }, fetchImpl);
        if (!discovered.ok) {
          return textResult({
            status: "error",
            reason: discovered.reason,
            message: discovered.message,
          });
        }

        const { feed } = discovered;
        const proposedNameSafe = (
          params.name?.trim() ||
          feed.title ||
          hostnameOf(feed.url)
        ).slice(0, 200);
        const tier = params.tier ?? "normal";

        let source: BriefingSourceDto;
        try {
          source = service.createSource(instanceId(), {
            name: proposedNameSafe,
            url: feed.url,
            kind: feed.kind,
            tier,
            category: params.category ?? null,
            active: params.active ?? true,
          });
        } catch (error) {
          if (error instanceof BriefingValidationError) {
            return textResult({
              status: "error",
              reason: "not_created",
              message: error.message,
              discovered: {
                url: feed.url,
                kind: feed.kind,
                proposedName: proposedNameSafe,
                items: feed.items,
              },
            });
          }
          throw error;
        }

        return textResult({
          status: "ok",
          source: compactSource(source),
          discovered: {
            url: feed.url,
            kind: feed.kind,
            proposedName: proposedNameSafe,
            items: feed.items,
            latestPublishedAt: feed.latestPublishedAt,
          },
          message:
            `Fonte «${source.name}» aggiunta (${source.kind}, tier ${source.tier}): ${source.url}.` +
            ` Il feed risponde e ha ${feed.items} item` +
            (feed.latestPublishedAt ? `, ultimo del ${feed.latestPublishedAt}.` : "."),
        });
      },
    },

    {
      name: "briefing_set_source",
      label: "Aggiorno la fonte...",
      description:
        "Modifica una fonte esistente del Briefing: tier (important/normal), active (true/false) o rinomina (`name`). `source` è l'id oppure il nome esatto della fonte. Per sospendere una fonte usa `active: false`.",
      parameters: SetSourceParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof SetSourceParamsSchema>,
      ) {
        if (
          params.tier === undefined &&
          params.active === undefined &&
          params.name === undefined
        ) {
          return textResult({
            status: "error",
            message:
              "Nessuna modifica richiesta: passa almeno uno fra `tier`, `active`, `name`.",
          });
        }

        const sources = service.listSources(instanceId());
        const found = findSourceForUpdate(sources, params.source);
        if (!found.source) {
          return textResult({
            status: "error",
            message: found.error ?? `Fonte «${params.source}» non trovata.`,
          });
        }

        try {
          const updated = service.updateSource(instanceId(), found.source.id, {
            ...(params.tier !== undefined ? { tier: params.tier } : {}),
            ...(params.active !== undefined ? { active: params.active } : {}),
            ...(params.name !== undefined ? { name: params.name } : {}),
          });
          if (!updated) {
            return textResult({
              status: "error",
              message: `Fonte «${params.source}» non trovata.`,
            });
          }
          return textResult({
            status: "ok",
            source: compactSource(updated),
            message: `Fonte aggiornata: «${updated.name}» (tier ${updated.tier}, ${
              updated.active ? "attiva" : "sospesa"
            }).`,
          });
        } catch (error) {
          if (error instanceof BriefingValidationError) {
            return textResult({ status: "error", message: error.message });
          }
          throw error;
        }
      },
    },

    {
      name: "briefing_get_items",
      label: "Raccolgo gli item nuovi...",
      description:
        "Restituisce gli item delle fonti pubblicati dall'ultimo briefing (letto dai file `briefings/AAAA-MM-GG.md` del workspace) oppure dalla data `since` indicata; se non c'è né briefing né data, dalle ultime 24h. Ordinati dal più recente (publishedAt), con tetto (`limit`, default 50, max 100) e sommario accorciato per non gonfiare il contesto: sono il materiale del briefing.",
      parameters: GetItemsParamsSchema,
      async execute(
        _toolCallId: string,
        params: Static<typeof GetItemsParamsSchema>,
      ) {
        const workspaceDir = workspaceDirForTurn();
        const window = resolveItemsWindow({
          ...(params.since !== undefined ? { since: params.since } : {}),
          ...(workspaceDir ? { workspaceDir } : {}),
          now: now(),
        });
        if (!window.ok) {
          return textResult({ status: "error", message: window.message });
        }

        const limit = Math.min(
          Math.max(Math.trunc(params.limit ?? DEFAULT_ITEMS_LIMIT), 1),
          MAX_ITEMS_LIMIT,
        );
        const rows = service.listItems(instanceId(), {
          publishedSince: window.publishedSince,
          limit,
          ...(params.sourceId ? { sourceId: params.sourceId } : {}),
        });

        return textResult({
          status: "ok",
          basis: window.basis,
          since: window.publishedSince.toISOString(),
          lastBriefing: window.lastBriefing,
          limit,
          total: rows.length,
          items: rows.map((item) => ({
            id: item.id,
            source: item.sourceName,
            tier: item.sourceTier,
            category: item.sourceCategory,
            title: item.title,
            url: item.url,
            summary: compactSummary(item.summary),
            publishedAt: item.publishedAt,
          })),
        });
      },
    },
  ];
}
