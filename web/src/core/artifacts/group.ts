import {
  artifactFolder,
  type ArtifactDto,
  type ArtifactStatus,
} from "@fuegolab/shared/artifacts";
import { t } from "@/core/i18n/strings.it";

/**
 * La **libreria** degli artefatti (ticket 202): raggruppamento per cartella, filtri per
 * proprietà e ordinamento. Regole pure, senza React: si sbagliano senza vederlo (cartella
 * storta, filtro che scarta troppo, serie ordinate al contrario).
 *
 * La cartella è quella del path (`briefings/2026-12-16.md` → `briefings`), e i documenti
 * in radice finiscono in un gruppo loro, in fondo. Dentro un gruppo l'ordine è quello
 * scelto nella superficie: per data del documento (il più recente prima) o per `order`
 * (le serie, crescente, e chi non ha un numero va in fondo).
 */

export interface ArtifactFolderGroup {
  /** La cartella: `briefings`, `lezioni/extra`, o `""` per i documenti in radice. */
  key: string;
  /** L'etichetta da mostrare: la cartella, o «Senza cartella». */
  label: string;
  artifacts: ArtifactDto[];
}

export type ArtifactSortBy = "date" | "order";
export type ArtifactSortDirection = "asc" | "desc";

export interface ArtifactSort {
  by: ArtifactSortBy;
  /** Default: `desc` per la data, `asc` per `order`. */
  dir?: ArtifactSortDirection;
}

export interface ArtifactFilter {
  /** `null`/assente = tutti gli stati; `bozza`/`pubblicata` filtra per proprietà. */
  status?: ArtifactStatus | null;
  /** Il documento deve avere **tutti** i tag scelti. */
  tags?: readonly string[];
}

const MESI = [
  "gennaio",
  "febbraio",
  "marzo",
  "aprile",
  "maggio",
  "giugno",
  "luglio",
  "agosto",
  "settembre",
  "ottobre",
  "novembre",
  "dicembre",
] as const;

/** `16 dicembre 2026`: l'etichetta di un giorno. */
export function formatArtifactDay(date: Date): string {
  return `${date.getDate()} ${MESI[date.getMonth()]} ${date.getFullYear()}`;
}

/** La data del documento come la legge una persona: `16 dicembre 2026`. */
export function formatArtifactDate(artifact: Pick<ArtifactDto, "date">): string {
  const parsed = new Date(artifact.date);
  return Number.isNaN(parsed.getTime()) ? artifact.date : formatArtifactDay(parsed);
}

function timeOf(iso: string): number {
  const parsed = new Date(iso).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Filtra per proprietà: `status` e `tags` (tutti). Senza filtri restituisce la lista com'è.
 */
export function filterArtifacts(
  artifacts: readonly ArtifactDto[],
  filter: ArtifactFilter = {},
): ArtifactDto[] {
  const wanted = filter.tags ?? [];
  return artifacts.filter((artifact) => {
    if (filter.status && artifact.status !== filter.status) return false;
    for (const tag of wanted) {
      if (!artifact.tags.includes(tag)) return false;
    }
    return true;
  });
}

/**
 * Ordina per `date` (la data del documento) o per `order` (le serie).
 *
 * - `date`: dal più recente (default) o dal più vecchio (`dir: "asc"`);
 * - `order`: crescente (default), e **chi non ha un `order` va in fondo** — un documento
 *   senza numero non si infila fra 1 e 2 — ordinato per data fra i pari.
 *
 * A parità vince il titolo, così l'ordine è stabile fra un render e l'altro.
 */
export function sortArtifacts(
  artifacts: readonly ArtifactDto[],
  sort: ArtifactSort = { by: "date" },
): ArtifactDto[] {
  const dir = sort.dir ?? (sort.by === "order" ? "asc" : "desc");
  const segno = dir === "asc" ? 1 : -1;
  return [...artifacts].sort((a, b) => {
    if (sort.by === "order") {
      const ao = a.order;
      const bo = b.order;
      if (ao === null && bo !== null) return 1;
      if (ao !== null && bo === null) return -1;
      if (ao !== null && bo !== null && ao !== bo) return (ao - bo) * segno;
      return timeOf(b.date) - timeOf(a.date) || a.title.localeCompare(b.title, "it");
    }
    return (
      (timeOf(a.date) - timeOf(b.date)) * segno ||
      a.title.localeCompare(b.title, "it")
    );
  });
}

/** La cartella di un artefatto, già normalizzata (vedi `artifactFolder`). */
export function folderOf(artifact: Pick<ArtifactDto, "path">): string {
  return artifactFolder(artifact.path);
}

/** L'etichetta leggibile di una cartella (mai il path completo): `studio/00-python-base` → «Python base». */
export function folderLabel(folder: string): string {
  const trimmed = folder.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (trimmed === "") return t("artifactsLibrary.folderRoot");
  const segments = trimmed.split("/").filter(Boolean);
  const last = segments[segments.length - 1] ?? trimmed;
  const withoutPrefix = last.replace(/^\d+[\s._-]+/, "");
  const raw = (withoutPrefix || last).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!raw) return t("artifactsLibrary.folderRoot");
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Tutte le cartelle presenti fra gli artefatti, ordinate per etichetta leggibile. */
export function artifactFolderOptions(
  artifacts: readonly ArtifactDto[],
): Array<{ key: string; label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const artifact of artifacts) {
    const key = folderOf(artifact);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => {
      if (a === b) return 0;
      if (a === "") return 1;
      if (b === "") return -1;
      return folderLabel(a).localeCompare(folderLabel(b), "it");
    })
    .map(([key, count]) => ({ key, label: folderLabel(key), count }));
}

const READING_TIME_KEYS = [
  "readingTime",
  "reading_time",
  "readTime",
  "read_time",
  "readingMinutes",
  "reading_minutes",
  "durata",
  "duration",
  "tempo_lettura",
] as const;

/** Durata di lettura se presente nel frontmatter (es. `5 min`), altrimenti `null`. */
export function artifactReadingTime(
  artifact: Pick<ArtifactDto, "frontmatter">,
): string | null {
  const fm = artifact.frontmatter;
  if (!fm || typeof fm !== "object") return null;
  for (const key of READING_TIME_KEYS) {
    const value = fm[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return t("artifactsReader.readingMinutes", { minutes: Math.round(value) });
    }
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (!trimmed) continue;
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return t("artifactsReader.readingMinutes", { minutes: Math.round(numeric) });
      }
      return trimmed;
    }
  }
  return null;
}

/**
 * Raggruppa gli artefatti per **cartella** (ticket 202): cartelle in ordine alfabetico, i
 * documenti in radice in un gruppo in fondo. Dentro ogni gruppo si ordina con `sort`. I
 * gruppi vuoti non nascono.
 */
export function groupArtifactsByFolder(
  artifacts: readonly ArtifactDto[],
  sort: ArtifactSort = { by: "date" },
): ArtifactFolderGroup[] {
  const gruppi = new Map<string, ArtifactDto[]>();
  for (const artifact of artifacts) {
    const folder = folderOf(artifact);
    const gruppo = gruppi.get(folder);
    if (gruppo) gruppo.push(artifact);
    else gruppi.set(folder, [artifact]);
  }
  return [...gruppi.entries()]
    .sort(([a], [b]) => {
      if (a === b) return 0;
      if (a === "") return 1;
      if (b === "") return -1;
      return a.localeCompare(b, "it");
    })
    .map(([key, list]) => ({
      key,
      label: folderLabel(key),
      artifacts: sortArtifacts(list, sort),
    }));
}

/** Tutti i tag presenti fra gli artefatti, una volta sola, in ordine alfabetico. */
export function artifactTagOptions(artifacts: readonly ArtifactDto[]): string[] {
  const tags = new Set<string>();
  for (const artifact of artifacts) {
    for (const tag of artifact.tags) tags.add(tag);
  }
  return [...tags].sort((a, b) => a.localeCompare(b, "it"));
}
