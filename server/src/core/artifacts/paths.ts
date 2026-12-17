import path from "node:path";
import { isRealPathUnder } from "../pi/toolPolicy";
import { isInsideWorkspace } from "../workspace/paths";

/**
 * I path degli artefatti (ticket 182): un documento vive **dentro** il workspace
 * dell'istanza e non ne esce.
 *
 * Il path che si salva in tabella è **relativo alla radice del workspace**, con i
 * separatori `/` (lo stesso che si vede nel pannello File e nel sandbox): `briefings/2026-12-16.md`.
 * Un path assoluto, un `..`, un segmento vuoto o un backslash di troppo sono rifiutati
 * **prima** di toccare il disco: il confine è una regola, non una convenzione.
 */

/** Oltre questo, un path è un errore del modello (o un attacco), non un documento. */
export const ARTIFACT_PATH_MAX = 240;

export class InvalidArtifactPathError extends Error {
  readonly code = "INVALID_ARTIFACT_PATH" as const;
  constructor(message: string) {
    super(message);
    this.name = "InvalidArtifactPathError";
  }
}

/**
 * Normalizza il path di un artefatto. Restituisce `null` se non è un path relativo
 * valido dentro il workspace.
 *
 * Non guarda il disco: dice solo se la **forma** va bene. Che il file esista e che il suo
 * path reale stia nel workspace lo verificano il tool (che scrive) e la rotta (che legge).
 */
export function normalizeArtifactPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (!trimmed || trimmed.length > ARTIFACT_PATH_MAX) return null;
  if (trimmed.startsWith("/") || /^[a-zA-Z]:/.test(trimmed)) return null;
  if (trimmed.includes("\0")) return null;

  const segments = trimmed.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return null;
  }
  // `.`/`..` nascosti in un segmento (es. `..foo` va bene, `foo..` va bene: sono nomi), ma
  // un segmento che è esattamente `..` è già stato rifiutato qui sopra.
  return segments.join("/");
}

/**
 * Il path assoluto del documento nel workspace dell'istanza. `null` se il path normalizzato
 * non c'è o se il file reale (symlink risolti) esce dal workspace.
 */
export function artifactAbsolutePath(
  workspaceDir: string,
  relative: string,
): string | null {
  const normalized = normalizeArtifactPath(relative);
  if (!normalized) return null;
  const target = path.join(workspaceDir, normalized);
  if (!isInsideWorkspace(workspaceDir, target)) return null;
  if (!isRealPathUnder(workspaceDir, target)) return null;
  return target;
}
