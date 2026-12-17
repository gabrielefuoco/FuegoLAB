import fs from "node:fs";
import path from "node:path";
import {
  ARTIFACT_TITLE_MAX,
  stripArtifactFrontmatter,
  type ArtifactKind,
} from "@fuegolab/shared/artifacts";

/** Oltre questa taglia non si legge il file per ricavarne il titolo: si usa il nome. */
const TITLE_READ_MAX_BYTES = 5 * 1024 * 1024;

function truncateTitle(title: string): string {
  return title.length > ARTIFACT_TITLE_MAX
    ? `${title.slice(0, ARTIFACT_TITLE_MAX - 1)}…`
    : title;
}

/**
 * Il titolo di un documento, quando nessuno l'ha dichiarato: la prima riga che una persona
 * leggerebbe come titolo. Markdown → il primo `# Titolo` (fuori dal frontmatter: un `#`
 * dentro l'YAML è un commento, non un titolo); HTML → il `<title>` (o il primo `<h1>`);
 * altrimenti il nome del file senza estensione.
 *
 * È una lettura del file nel workspace, niente interpretazione: nessun parser markdown.
 */
export function deriveArtifactTitle(
  absolutePath: string,
  kind: ArtifactKind,
  relativePath: string,
): string {
  const fallback = truncateTitle(
    path.basename(relativePath, path.extname(relativePath)) || "Artefatto",
  );
  try {
    const stat = fs.statSync(absolutePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > TITLE_READ_MAX_BYTES) {
      return fallback;
    }
    const raw = fs.readFileSync(absolutePath, "utf8");
    const content = kind === "md" ? stripArtifactFrontmatter(raw) : raw;
    const candidate =
      kind === "html"
        ? (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(content)?.[1] ??
          /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(content)?.[1] ??
          "")
        : (/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m.exec(content)?.[1] ?? "");
    const cleaned = candidate
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned ? truncateTitle(cleaned) : fallback;
  } catch {
    return fallback;
  }
}

/** Il titolo passato a mano, ripulito e tagliato al tetto. `null` se vuoto. */
export function normalizeArtifactTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  return trimmed ? truncateTitle(trimmed) : null;
}
