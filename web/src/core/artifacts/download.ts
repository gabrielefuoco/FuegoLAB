import type { ArtifactDto } from "@fuegolab/shared/artifacts";

/**
 * Il file dell'artefatto, scaricato dal browser (ticket 183).
 *
 * Il documento è già in memoria (la vista aperta lo legge da `GET /api/artifacts/:id/content`):
 * si salva così com'è, col nome del file nel workspace. Niente rotta nuova: il file è la
 * verità e il contenuto è già quello servito.
 */

/** L'ultimo segmento del path: il nome con cui il file vive nel workspace. */
export function artifactFileName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? "artefatto";
}

function mimeFor(kind: ArtifactDto["kind"]): string {
  return kind === "html" ? "text/html;charset=utf-8" : "text/markdown;charset=utf-8";
}

export function downloadArtifact(artifact: ArtifactDto, content: string): void {
  const blob = new Blob([content], { type: mimeFor(artifact.kind) });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = artifactFileName(artifact.path);
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Il blob è già stato consegnato al browser: l'URL si può liberare.
    URL.revokeObjectURL(url);
  }
}
