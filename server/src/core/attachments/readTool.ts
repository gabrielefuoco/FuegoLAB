import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import type { ToolContext } from "../registry/types";
import type { CustomToolDefinition } from "../registry/types";

export const READ_ATTACHMENT_TOOL = "read_attachment";

/** Etichette dei tool del core: fallback a quelle dichiarate dai plugin nello streaming. */
export const CORE_TOOL_LABELS: Record<string, string> = {
  [READ_ATTACHMENT_TOOL]: "Leggo l'allegato...",
};

/** Oltre questa soglia il testo viene troncato: meglio un pezzo che un timeout. */
const MAX_TEXT_CHARS = 200_000;

const TEXTUAL = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

function extractText(file: string): string {
  const stat = fs.statSync(file);
  if (stat.size > 10 * 1024 * 1024) {
    return `Il file è grande (${Math.round(stat.size / 1024 / 1024)} MB): non lo carico tutto. Chiedi all'utente una parte specifica.`;
  }
  const buffer = fs.readFileSync(file);
  const text = buffer.toString("utf8");
  if (text.length > MAX_TEXT_CHARS) {
    return `${text.slice(0, MAX_TEXT_CHARS)}\n\n[... troncato: il file è più lungo di ${MAX_TEXT_CHARS} caratteri]`;
  }
  return text;
}

/**
 * Trova l'allegato dell'utente nella sua cartella, accettando sia il path completo
 * stampato nel prompt sia il solo nome. Resta sempre dentro la cartella dell'utente.
 */
export function resolveAttachmentForUser(
  sandboxDir: string,
  userId: string,
  requested: string,
): string | null {
  const userDir = path.join(sandboxDir, "allegati", userId);
  if (!fs.existsSync(userDir)) return null;

  const base = path.basename(requested.trim());
  if (!base) return null;

  let entries: string[];
  try {
    entries = fs.readdirSync(userDir);
  } catch {
    return null;
  }

  // I file sono salvati come `<id8>-<nome>`: si accetta il nome esatto o il suffisso.
  const match =
    entries.find((name) => name === base) ??
    entries.find((name) => name.replace(/^[0-9a-f]{8}-/i, "") === base) ??
    entries.find((name) => name.endsWith(`-${base}`));

  return match ? path.join(userDir, match) : null;
}

/**
 * Strumento del **core**, disponibile a tutti gli agenti: legge i file che l'utente ha
 * allegato al messaggio. Sta nel core perché non è una capacità di dominio — è il
 * complemento dell'allegato, che il core già gestisce.
 */
export function createAttachmentTools(
  ctx: ToolContext,
  options: { sandboxDir: string },
): CustomToolDefinition[] {
  return [
    {
      name: READ_ATTACHMENT_TOOL,
      label: "Leggo l'allegato",
      description:
        "Legge un file allegato dall'utente al messaggio. Accetta il nome del file o il percorso indicato nell'elenco degli allegati; restituisce il testo, oppure i metadati se è un file binario.",
      parameters: Type.Object({
        file: Type.String({
          description: "Nome o percorso del file allegato, come indicato nel messaggio",
        }),
      }),
      async execute(
        _toolCallId: string,
        input: { file?: string },
      ) {
        const requested = typeof input.file === "string" ? input.file : "";
        if (!requested) {
          return {
            content: [
              {
                type: "text" as const,
                text: "Serve il nome del file da leggere.",
              },
            ],
            details: {},
          };
        }

        const resolved = resolveAttachmentForUser(
          options.sandboxDir,
          ctx.userId,
          requested,
        );

        if (!resolved) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Allegato "${requested}" non trovato. Nessun file di questo utente nella sandbox.`,
              },
            ],
            details: {},
          };
        }

        const extension = path.extname(resolved).toLowerCase();
        const mimeGuess: Record<string, string> = {
          ".txt": "text/plain",
          ".md": "text/markdown",
          ".csv": "text/csv",
          ".json": "application/json",
        };
        const mime = mimeGuess[extension];

        if (mime && TEXTUAL.has(mime)) {
          return {
            content: [
              {
                type: "text" as const,
                text: extractText(resolved),
              },
            ],
            details: { path: resolved, mime },
          };
        }

        const stat = fs.statSync(resolved);
        return {
          content: [
            {
              type: "text" as const,
              text: `Allegato "${path.basename(resolved)}" (${extension.slice(1) || "binario"}, ${stat.size} byte) presente su disco in ${resolved}. È un file binario: non posso mostrarne il contenuto testuale.`,
            },
          ],
          details: { path: resolved, size: stat.size },
        };
      },
    },
  ];
}
