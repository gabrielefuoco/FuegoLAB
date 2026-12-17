import fs from "node:fs";
import { YAML } from "bun";
import {
  ARTIFACT_TITLE_MAX,
  isArtifactStatus,
  stripArtifactFrontmatter,
  type ArtifactKind,
  type ArtifactStatus,
} from "@fuegolab/shared/artifacts";
import { deriveArtifactTitle } from "./document";

/**
 * Le **proprietà** di un artefatto (ticket 202): il frontmatter YAML in testa al file,
 * stile Obsidian.
 *
 * L'agente le scrive nel file, il Core le legge al momento della registrazione e ne tiene
 * una **copia indicizzata** nella riga (`title`, `date`, `tags`, `status`, `order` come
 * colonne, il resto in JSON). Il file comanda: la riga è un indice, non una seconda verità.
 *
 * Tre regole, tutte qui:
 * - **tolleranza** sulle proprietà: un `date` storto o uno `status` sconosciuto non
 *   impediscono di registrare l'artefatto — quella proprietà resta `null` e si vede nella
 *   scheda dal frontmatter grezzo;
 * - **rigore** sulla forma: YAML che non parsa (o un blocco aperto e mai chiuso) è un
 *   errore chiaro al tool, e l'artefatto **non** nasce a metà;
 * - niente YAML che esplode: un blocco enorme o profondissimo viene rifiutato, non letto.
 */

/** Oltre questa taglia il frontmatter non è più frontmatter: è un file sbagliato. */
const FRONTMATTER_YAML_MAX = 32_000;
/** E oltre questa, il JSON che finirebbe in riga è troppo per una colonna di indice. */
const FRONTMATTER_JSON_MAX = 16_000;
/** Oltre questa taglia del file non si legge il frontmatter: si registra senza proprietà. */
const FRONTMATTER_FILE_MAX = 5 * 1024 * 1024;
const TAGS_MAX = 32;
const TAG_MAX = 48;
const DEPTH_MAX = 8;

export class InvalidArtifactFrontmatterError extends Error {
  readonly code = "INVALID_ARTIFACT_FRONTMATTER" as const;
  constructor(message: string) {
    super(message);
    this.name = "InvalidArtifactFrontmatterError";
  }
}

/** Le cinque proprietà standard, ripulite, più il frontmatter grezzo. */
export interface ArtifactProperties {
  title: string | null;
  date: Date | null;
  tags: string[];
  status: ArtifactStatus | null;
  order: number | null;
  /** Il frontmatter grezzo, JSON-safe: standard + proprietà delle app. */
  raw: Record<string, unknown>;
}

export interface ParsedArtifactFrontmatter {
  /** `false` = il documento non ha (o non ha un blocco chiuso) frontmatter. */
  present: boolean;
  properties: ArtifactProperties;
  /** Il documento senza il blocco frontmatter: quello che una persona legge. */
  body: string;
}

const FRONTMATTER_OPEN = /^\uFEFF?---[ \t]*\r?\n/;
const FRONTMATTER_BLOCK =
  /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

export function emptyArtifactProperties(): ArtifactProperties {
  return { title: null, date: null, tags: [], status: null, order: null, raw: {} };
}

/** Ripulisce il titolo dichiarato nel frontmatter: stringa o numero, spazi compattati. */
function cleanTitle(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const trimmed = String(value).replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  return trimmed.length > ARTIFACT_TITLE_MAX
    ? `${trimmed.slice(0, ARTIFACT_TITLE_MAX - 1)}…`
    : trimmed;
}

/**
 * La data del frontmatter. Accetta `2026-12-16`, un ISO con ora (`2026-12-16T09:00:00Z`) o
 * un `Date` (se il parser YAML ne produce uno). Tutto il resto — una data storta, un numero,
 * un oggetto — diventa `null`: la proprietà si ignora, l'artefatto si registra lo stesso.
 */
export function parseArtifactDate(value: unknown): Date | null {
  let parsed: Date | null = null;
  if (value instanceof Date) parsed = value;
  else if (typeof value === "string" && value.trim()) {
    const candidate = /^\d{4}-\d{2}-\d{2}$/.test(value.trim())
      ? `${value.trim()}T00:00:00.000Z`
      : value.trim();
    const date = new Date(candidate);
    if (!Number.isNaN(date.getTime())) parsed = date;
  }
  if (!parsed || Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getUTCFullYear();
  if (year < 1900 || year > 2200) return null;
  return parsed;
}

/** I tag: una lista, oppure una stringa (`"a, b"` o `"a"`). Ripuliti, unici, con un tetto. */
export function parseArtifactTags(value: unknown): string[] {
  const source: unknown[] = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const out: string[] = [];
  for (const item of source) {
    if (typeof item !== "string" && typeof item !== "number") continue;
    const tag = String(item).trim().slice(0, TAG_MAX);
    if (!tag || out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= TAGS_MAX) break;
  }
  return out;
}

/** Lo `status`: `bozza` o `pubblicata` (senza badare alle maiuscole). Altro → `null`. */
export function parseArtifactStatus(value: unknown): ArtifactStatus | null {
  if (typeof value !== "string") return null;
  const lowered = value.trim().toLowerCase();
  return isArtifactStatus(lowered) ? lowered : null;
}

/** L'`order`: un numero finito, o una stringa numerica. Altro → `null`. */
export function parseArtifactOrder(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim().replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Un valore YAML ridotto a qualcosa che `JSON.stringify` sa scrivere (Date → ISO, ecc.). */
function toJsonSafe(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (value instanceof Date) return value.toISOString();
  if (depth >= DEPTH_MAX) return String(value);
  if (Array.isArray(value)) return value.map((item) => toJsonSafe(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = toJsonSafe(item, depth + 1);
    }
    return out;
  }
  return String(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Legge il frontmatter YAML in testa a un documento markdown.
 *
 * - nessun `---` iniziale → niente frontmatter, `body` è il documento intero;
 * - `---` aperto e mai chiuso, YAML invalido, o YAML che non è una mappa → 
 *   `InvalidArtifactFrontmatterError` con un messaggio che dice cosa correggere;
 * - proprietà mancanti o storte → quella proprietà è `null`/vuota, il resto si legge.
 */
export function parseArtifactFrontmatter(content: string): ParsedArtifactFrontmatter {
  if (!FRONTMATTER_OPEN.test(content)) {
    return { present: false, properties: emptyArtifactProperties(), body: content };
  }
  const match = FRONTMATTER_BLOCK.exec(content);
  if (!match) {
    throw new InvalidArtifactFrontmatterError(
      "il frontmatter si apre con `---` ma non si chiude: serve una riga `---` dopo le proprietà",
    );
  }
  const yamlText = match[1] ?? "";
  const body = content.slice(match[0].length);
  if (yamlText.length > FRONTMATTER_YAML_MAX) {
    throw new InvalidArtifactFrontmatterError(
      `il frontmatter è troppo lungo (${yamlText.length} caratteri, il tetto è ${FRONTMATTER_YAML_MAX})`,
    );
  }
  let parsed: unknown = null;
  if (yamlText.trim() !== "") {
    try {
      parsed = YAML.parse(yamlText);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new InvalidArtifactFrontmatterError(
        `YAML non valido nel frontmatter (${detail.replace(/\s+/g, " ").trim()})`,
      );
    }
  }
  if (parsed === null || parsed === undefined) parsed = {};
  if (!isPlainRecord(parsed)) {
    throw new InvalidArtifactFrontmatterError(
      "il frontmatter deve essere una mappa di proprietà (`chiave: valore`, una per riga)",
    );
  }
  const raw = toJsonSafe(parsed) as Record<string, unknown>;
  if (JSON.stringify(raw).length > FRONTMATTER_JSON_MAX) {
    throw new InvalidArtifactFrontmatterError(
      `il frontmatter è troppo grande da indicizzare (oltre ${FRONTMATTER_JSON_MAX} caratteri di JSON)`,
    );
  }
  const properties: ArtifactProperties = {
    title: cleanTitle(raw.title),
    date: parseArtifactDate(raw.date),
    tags: parseArtifactTags(raw.tags),
    status: parseArtifactStatus(raw.status),
    order: parseArtifactOrder(raw.order),
    raw,
  };
  return { present: true, properties, body };
}

/** Le proprietà risolte di un artefatto: quelle standard con i default già applicati. */
export interface ResolvedArtifactProperties {
  title: string;
  date: Date;
  tags: string[];
  status: ArtifactStatus | null;
  order: number | null;
  raw: Record<string, unknown>;
}

/**
 * Le proprietà di un artefatto lette **dal file**, con i default del ticket 202:
 * `title` esplicito (tool/rotta) → frontmatter → primo H1 → nome del file;
 * `date` del frontmatter → data del salvataggio (`now`).
 *
 * Solo il markdown ha il frontmatter: una pagina HTML si registra senza proprietà (il suo
 * titolo resta quello del `<title>`/`<h1>`). Un frontmatter rotto lancia
 * `InvalidArtifactFrontmatterError`: chi chiama non deve scrivere nessuna riga.
 */
export function resolveArtifactProperties(params: {
  absolutePath: string;
  kind: ArtifactKind;
  relativePath: string;
  /** Il titolo passato a mano (tool o rotta): vince su tutto. */
  requestedTitle?: string | null;
  /** La data di salvataggio, usata quando il frontmatter non ne dichiara una. */
  now: Date;
}): ResolvedArtifactProperties {
  const requested = cleanTitle(params.requestedTitle);
  if (params.kind !== "md") {
    return {
      title: requested ?? deriveArtifactTitle(params.absolutePath, params.kind, params.relativePath),
      date: params.now,
      tags: [],
      status: null,
      order: null,
      raw: {},
    };
  }
  let content: string | null = null;
  try {
    const stat = fs.statSync(params.absolutePath);
    if (stat.isFile() && stat.size <= FRONTMATTER_FILE_MAX) {
      content = fs.readFileSync(params.absolutePath, "utf8");
    }
  } catch {
    content = null;
  }
  const parsed =
    content === null
      ? { present: false, properties: emptyArtifactProperties() }
      : parseArtifactFrontmatter(content);
  return {
    title:
      requested ??
      parsed.properties.title ??
      deriveArtifactTitle(params.absolutePath, params.kind, params.relativePath),
    date: parsed.properties.date ?? params.now,
    tags: parsed.properties.tags,
    status: parsed.properties.status,
    order: parsed.properties.order,
    raw: parsed.properties.raw,
  };
}

/** Il documento senza frontmatter: usato dove serve il corpo (H1, testi). */
export function artifactBody(content: string): string {
  return stripArtifactFrontmatter(content);
}
