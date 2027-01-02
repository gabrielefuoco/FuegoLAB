/**
 * Quali allegati si possono **guardare** senza scaricarli (ticket 169).
 *
 * Perché una lista positiva e non «tutto tranne i binari»: HTML e SVG sono documenti che
 * possono portare script. Un'anteprima attiva (iframe, `<object>`, `<img>` su SVG) li
 * eseguirebbe; qui restano al download. Il testo, invece, finisce in un `<pre>`: si legge,
 * non si esegue.
 */
export type PreviewKind = "image" | "pdf" | "text";

/** Oltre questa soglia il testo si mostra troncato: un'anteprima non è un editor. */
export const TEXT_PREVIEW_MAX_CHARS = 200_000;

const TEXT_EXTENSIONS = new Set(["md", "markdown", "txt", "csv", "tsv", "json", "log", "yml", "yaml"]);

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "avif"]);

function mimeNormalizzato(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? "";
}

function estensioneDi(filename: string): string {
  const punto = filename.lastIndexOf(".");
  return punto > 0 ? filename.slice(punto + 1).toLowerCase() : "";
}

export function previewKind(mime: string, filename = ""): PreviewKind | null {
  const normalizzato = mimeNormalizzato(mime);
  if (normalizzato === "application/pdf") return "pdf";
  // `image/svg+xml` comincia per `image/` ma è un documento: niente anteprima attiva.
  if (normalizzato.startsWith("image/") && normalizzato !== "image/svg+xml") return "image";
  if (normalizzato.startsWith("text/")) return "text";
  if (
    normalizzato === "application/json" ||
    normalizzato === "application/yaml" ||
    normalizzato === "application/xml"
  ) {
    return "text";
  }
  // Il selettore di file di sistema a volte manda un mime generico: decide l'estensione.
  if (normalizzato === "" || normalizzato === "application/octet-stream") {
    const estensione = estensioneDi(filename);
    if (estensione === "pdf") return "pdf";
    if (IMAGE_EXTENSIONS.has(estensione)) return "image";
    if (TEXT_EXTENSIONS.has(estensione)) return "text";
  }
  return null;
}
