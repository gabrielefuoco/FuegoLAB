import { createHash } from "node:crypto";

/**
 * Funzioni pure dell'helper `ytm-login` (ticket 197): filtro dei cookie, cookie header,
 * SAPISIDHASH, sonda `ytcfg`, payload del segreto `session`, lettura del file header per
 * il ripiego `--manual`.
 *
 * Stanno qui, senza Playwright né rete, così si testano in CI. La parte browser vive in
 * `scripts/ytm-login.ts` ed è l'unica che non si può provare senza una finestra vera.
 */

export const YTM_LOGIN_URL =
  "https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&prompt=select_account&continue=https%3A%2F%2Fmusic.youtube.com%2F";
export const YTM_ORIGIN = "https://music.youtube.com";
export const YTM_COOKIE_NAME = "__Secure-3PAPISID";

export interface CookieLike {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
}

export interface YtcfgProbe {
  LOGGED_IN?: unknown;
  DELEGATED_SESSION_ID?: unknown;
  DATASYNC_ID?: unknown;
  SESSION_INDEX?: unknown;
  VISITOR_DATA?: unknown;
  INNERTUBE_CLIENT_VERSION?: unknown;
}

export interface YtmSessionPayload {
  cookie: string;
  authorization: string;
  "x-goog-authuser": string;
  origin: string;
  dataSyncId?: string;
  authUser?: string;
  visitorData?: string;
  clientVersion?: string;
  capturedAt: string;
}

export class YtmLoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YtmLoginError";
  }
}

/** `true` solo per domini `youtube.com`/`music.youtube.com` (mai `.google.com`). */
export function isYoutubeDomain(domain: string): boolean {
  const normalized = (domain || "").trim().toLowerCase().replace(/^\./, "");
  return (
    normalized === "youtube.com" ||
    normalized === "music.youtube.com" ||
    normalized.endsWith(".youtube.com")
  );
}

/**
 * Tiene solo i cookie dei domini YouTube, ordinati per (dominio, nome), senza duplicati
 * per nome: è lo stesso filtro di `ytm auth` (i cookie di .google.com sono Gmail/Drive).
 */
export function filterYoutubeCookies(
  cookies: readonly CookieLike[],
): CookieLike[] {
  const relevant = cookies
    .filter(
      (cookie) =>
        typeof cookie?.name === "string" &&
        typeof cookie?.value === "string" &&
        isYoutubeDomain(cookie.domain),
    )
    .sort((a, b) => {
      const domainCompare = a.domain.localeCompare(b.domain);
      return domainCompare !== 0
        ? domainCompare
        : a.name.localeCompare(b.name);
    });
  const chosen: CookieLike[] = [];
  const seen = new Set<string>();
  for (const cookie of relevant) {
    if (seen.has(cookie.name)) continue;
    seen.add(cookie.name);
    chosen.push(cookie);
  }
  return chosen;
}

export function hasPapisid(cookies: readonly CookieLike[]): boolean {
  return cookies.some(
    (cookie) => cookie.name === YTM_COOKIE_NAME && cookie.value.trim().length > 0,
  );
}

export function papisidFromCookies(cookies: readonly CookieLike[]): string | null {
  return (
    cookies.find(
      (cookie) => cookie.name === YTM_COOKIE_NAME && cookie.value.trim().length > 0,
    )?.value.trim() ?? null
  );
}

export function buildCookieHeader(cookies: readonly CookieLike[]): string {
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

/** `SAPISIDHASH <ts>_<sha1(ts sapisid origin)>`, come lo calcola il CLI. */
export function sapisidHash(
  sapisid: string,
  origin: string,
  timestampSeconds: number,
): string {
  const stamp = String(Math.trunc(timestampSeconds));
  const digest = createHash("sha1")
    .update(`${stamp} ${sapisid} ${origin}`)
    .digest("hex");
  return `SAPISIDHASH ${stamp}_${digest}`;
}

/** Interpreta i valori che `ytcfg` può dare per `LOGGED_IN` (boolean/string/number). */
export function probeLoggedIn(probe: YtcfgProbe | null | undefined): boolean {
  if (!probe) return false;
  const value = probe.LOGGED_IN;
  return value === true || value === "true" || value === 1 || value === "1";
}

function optionalString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return undefined;
}

export interface BuildSessionPayloadInput {
  cookies: readonly CookieLike[];
  probe?: YtcfgProbe | null;
  origin?: string;
  now?: Date;
}

/**
 * Costruisce il payload del segreto `session` dal cookie jar e dalla sonda `ytcfg`.
 * Tiene solo i domini YouTube; se manca `__Secure-3PAPISID` o `LOGGED_IN` non è vero,
 * rifiuta senza stampare valori di cookie.
 */
export function buildSessionPayloadFromCookies(
  input: BuildSessionPayloadInput,
): YtmSessionPayload {
  const now = input.now ?? new Date();
  const origin = input.origin?.trim() || YTM_ORIGIN;
  const cookies = filterYoutubeCookies(input.cookies);
  const papisid = papisidFromCookies(cookies);
  if (!papisid) {
    throw new YtmLoginError(
      "Nessun cookie __Secure-3PAPISID fra i cookie YouTube: il login non è attivo.",
    );
  }
  if (input.probe && !probeLoggedIn(input.probe)) {
    throw new YtmLoginError(
      "La sonda ytcfg dice LOGGED_IN falso: il login Google non è attivo in questa pagina.",
    );
  }
  const timestamp = Math.floor(now.getTime() / 1000);
  const payload: YtmSessionPayload = {
    cookie: buildCookieHeader(cookies),
    authorization: sapisidHash(papisid, origin, timestamp),
    "x-goog-authuser": "0",
    origin,
    capturedAt: now.toISOString(),
  };
  const probe = input.probe ?? undefined;
  const dataSyncId =
    optionalString(probe?.DATASYNC_ID) ?? optionalString(probe?.DELEGATED_SESSION_ID);
  if (dataSyncId) payload.dataSyncId = dataSyncId;
  const authUser = optionalString(probe?.SESSION_INDEX);
  if (authUser) payload.authUser = authUser;
  const visitorData = optionalString(probe?.VISITOR_DATA);
  if (visitorData) payload.visitorData = visitorData;
  const clientVersion = optionalString(probe?.INNERTUBE_CLIENT_VERSION);
  if (clientVersion) payload.clientVersion = clientVersion;
  return payload;
}

export function buildYtcfgProbeScript(): string {
  return `(() => {
    const ytcfg = window.ytcfg;
    const read = (key) => {
      try {
        if (ytcfg && typeof ytcfg.get === "function") return ytcfg.get(key);
      } catch (_) {}
      try {
        if (ytcfg && ytcfg.data_ && Object.prototype.hasOwnProperty.call(ytcfg.data_, key)) {
          return ytcfg.data_[key];
        }
      } catch (_) {}
      return undefined;
    };
    return {
      LOGGED_IN: read("LOGGED_IN"),
      DELEGATED_SESSION_ID: read("DELEGATED_SESSION_ID"),
      DATASYNC_ID: read("DATASYNC_ID"),
      SESSION_INDEX: read("SESSION_INDEX"),
      VISITOR_DATA: read("VISITOR_DATA"),
      INNERTUBE_CLIENT_VERSION: read("INNERTUBE_CLIENT_VERSION"),
    };
  })()`;
}

/** Parsa un blocco di header (`nome: valore`) o una cURL copiata da DevTools. */
export function parseHeaderFileText(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (/curl/i.test(text) && /-H|--cookie/.test(text)) {
    for (const match of text.matchAll(/-H\s+['"]([^'"]+)['"]/g)) {
      const raw = match[1];
      if (!raw || !raw.includes(":")) continue;
      const index = raw.indexOf(":");
      headers[raw.slice(0, index).trim().toLowerCase()] =
        raw.slice(index + 1).trim();
    }
    for (const match of text.matchAll(/--cookie\s+['"]([^'"]+)['"]/g)) {
      if (match[1]) headers.cookie = match[1].trim();
    }
    return headers;
  }
  let current: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line[0] !== " " && line[0] !== "\t" && line.includes(":")) {
      const index = line.indexOf(":");
      current = line.slice(0, index).trim().toLowerCase();
      headers[current] = line.slice(index + 1).trim();
    } else if (current) {
      headers[current] += ` ${line.trim()}`;
    }
  }
  return headers;
}

function papisidFromCookieHeader(header: string): string | null {
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${YTM_COOKIE_NAME}=`)) continue;
    const value = trimmed.slice(YTM_COOKIE_NAME.length + 1).trim();
    if (value) return value;
  }
  return null;
}

export interface BuildManualSessionInput {
  origin?: string;
  now?: Date;
}

/**
 * Ripiego `--manual`: dal blocco header/cURL incollato costruisce lo stesso payload.
 * L'`authorization` viene ricalcolata dal cookie, come fa `ytm auth --from-file`.
 */
export function buildManualSessionPayload(
  headerText: string,
  options: BuildManualSessionInput = {},
): YtmSessionPayload {
  const headers = parseHeaderFileText(headerText);
  const cookie = headers.cookie?.trim() ?? "";
  if (!cookie) {
    throw new YtmLoginError(
      "Nel file non c'è l'header cookie: deve essere una richiesta a /browse di music.youtube.com.",
    );
  }
  const papisid = papisidFromCookieHeader(cookie);
  if (!papisid) {
    throw new YtmLoginError(
      "Nel cookie non c'è __Secure-3PAPISID: copia la richiesta POST /browse giusta da music.youtube.com.",
    );
  }
  const now = options.now ?? new Date();
  const origin = headers.origin || headers["x-origin"] || options.origin || YTM_ORIGIN;
  return {
    cookie,
    authorization: sapisidHash(papisid, origin, Math.floor(now.getTime() / 1000)),
    "x-goog-authuser": headers["x-goog-authuser"]?.trim() || "0",
    origin,
    capturedAt: now.toISOString(),
  };
}

export const MANUAL_STEPS = `Come prendere la sessione a mano (nessun browser pilotato):

1. Apri music.youtube.com con l'account giusto.
2. F12 -> scheda Network -> filtra "browse" -> clicca una canzone qualsiasi.
3. Trova la richiesta POST a /browse e copia gli header:
     cookie            (deve contenere __Secure-3PAPISID)
     authorization     (opzionale: viene ricalcolata)
     x-goog-authuser   (0)
     origin            (https://music.youtube.com)
   In alternativa: click destro -> Copy as cURL e incolla tutto in un file.
4. Salva il blocco in un file di testo (nome: valore per riga, oppure la cURL).
5. Lancia:
     bun run ytm-login -- --instance <nome|id> --manual --file <file>

Togli i cookie di google.com se il file li contiene: a YouTube Music non servono.
Lo script NON stampa mai cookie o header: li manda al server come segreto dell'istanza.`;

export interface LoginInstanceLike {
  id: string;
  name: string;
  appId?: string;
}

/** Traduce `--instance <nome|id>` nell'id dell'istanza Media (come fa la CLI). */
export function resolveInstanceId(
  instances: readonly LoginInstanceLike[],
  raw: string,
): LoginInstanceLike {
  const wanted = raw.trim();
  if (!wanted) throw new YtmLoginError("--instance non può essere vuoto.");
  const byId = instances.find((instance) => instance.id === wanted);
  if (byId) return byId;
  const byName = instances.filter((instance) => instance.name === wanted);
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) {
    throw new YtmLoginError(
      `Nome istanza ambiguo: "${wanted}" corrisponde a ${byName.length} istanze (${byName
        .map((instance) => instance.id)
        .join(", ")}). Usa l'id dell'istanza.`,
    );
  }
  throw new YtmLoginError(
    `Istanza "${wanted}" non trovata fra le tue istanze Media. Elencale con \`fuego instances --app media\`.`,
  );
}
