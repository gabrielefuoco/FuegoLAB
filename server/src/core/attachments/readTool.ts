import fs from "node:fs";
import path from "node:path";
import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";
import type { CustomToolDefinition } from "../registry/types";
import { HITL_TOOL_LABELS } from "../hitl/tools";
import { NOTIFY_USER_TOOL_LABELS } from "../notifications/notifyTool";
import { PLACES_TOOL_LABELS } from "../places/tools";
import {
  ToolPolicyViolationError,
  assertRealPathUnder,
} from "../pi/toolPolicy";
import { fromContainerWorkspacePath, isInsideWorkspace } from "../workspace/paths";
import { skillsDirsFor } from "../workspace/skills";
import { documentKindForPath, extractDocument } from "./documents";

/** Nome dello strumento: è quello di Pi, così i modelli lo conoscono già. */
export const READ_TOOL = "read";

/** Etichette dei tool del core: fallback a quelle dichiarate dai plugin nello streaming. */
export const CORE_TOOL_LABELS: Record<string, string> = {
  [READ_TOOL]: "Leggo l'allegato...",
  append_file: "Aggiorno il file...",
  move_file: "Sposto il file...",
  delete_file: "Elimino il file...",
  ...HITL_TOOL_LABELS,
  ...NOTIFY_USER_TOOL_LABELS,
  ...PLACES_TOOL_LABELS,
};

export class PathOutsideAttachments extends Error {
  readonly code = "PATH_OUTSIDE" as const;
  constructor(requested: string) {
    super(
      `Percorso non consentito ("${requested}"): si possono leggere solo gli allegati di questa conversazione, dentro la cartella degli allegati dell'utente.`,
    );
    this.name = "PathOutsideAttachments";
  }
}

/**
 * Solo `<sandbox>/allegati/<userId>/`, e nient'altro: né `..`, né path assoluti, né i
 * file degli altri utenti. Risolve il path **noi**, prima di passarlo a Pi.
 */
export function isInsideUserAttachments(
  sandboxDir: string,
  userId: string,
  requested: string,
): boolean {
  if (typeof requested !== "string" || requested.trim().length === 0) return false;
  const root = path.resolve(sandboxDir, "allegati", userId);
  const resolved = path.isAbsolute(requested)
    ? path.resolve(requested)
    : path.resolve(sandboxDir, requested);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return resolved === root || resolved.startsWith(prefix);
}

/**
 * Il lettore di file del Pi SDK (testo **e** immagini, con troncamento e `offset`/`limit`),
 * riusato così com'è: qui aggiungiamo solo il confinamento che al SDK manca.
 */
/**
 * Estrae `<nome>/<resto>` da un path che contiene `skills/<nome>/<resto>`.
 * Rifiuta `..` o segmenti `.` così il fallback non può trasformarsi in una risalita.
 */
function extractSkillRelativePath(inputPath: string): string | null {
  const normalized = inputPath.replace(/\\/g, "/");
  const match = /(?:^|\/)skills\/([^/]+\/.+)$/.exec(normalized);
  if (!match) return null;
  const parts = match[1].split("/").filter(Boolean);
  if (parts.length < 2) return null;
  if (parts.some((p) => p === ".." || p === ".")) return null;
  return parts.join("/");
}

/**
 * Elenca i file `SKILL.md` realmente presenti nelle radici delle skill dell'istanza.
 */
function listAvailableSkillPaths(skillRoots: string[]): string[] {
  const found: string[] = [];
  for (const root of skillRoots) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillMd = path.join(root, entry.name, "SKILL.md");
      if (fs.existsSync(skillMd)) {
        found.push(skillMd);
      }
    }
  }
  return found.sort();
}

/**
 * Cerca `<nome>/<resto>` nelle radici delle skill (propria + `_shared`), restando
 * dentro il confine reale di ciascuna radice.
 */
function resolveSkillFallback(
  skillRel: string,
  skillRoots: string[],
): string | null {
  const parts = skillRel.split("/");
  for (const root of skillRoots) {
    const candidate = path.join(root, ...parts);
    if (!isInsideWorkspace(root, candidate)) continue;
    if (!fs.existsSync(candidate)) continue;
    try {
      assertRealPathUnder(root, candidate);
    } catch {
      continue;
    }
    return candidate;
  }
  return null;
}

/**
 * Messaggio di errore quando un path `skills/<nome>/<resto>` non esiste in nessuna
 * radice delle skill: elenca i path reali così il modello può correggersi subito.
 */
function missingSkillError(requested: string, skillRoots: string[]): Error {
  const available = listAvailableSkillPaths(skillRoots);
  if (available.length === 0) {
    return new Error(
      `Skill non trovata ("${requested}"). Non ci sono skill disponibili per questa istanza.`,
    );
  }
  return new Error(
    `Skill non trovata ("${requested}"). Skill disponibili:\n${available.map((p) => `- ${p}`).join("\n")}`,
  );
}

/**
 * Un path relativo può stare nel workspace (`inbox/x.csv`), nella vecchia cartella degli
 * allegati (`allegati/<user>/x.csv`) o in una delle radici delle skill (`skills/…`): si
 * prova prima dove il file esiste davvero, perché passare un relativo a Pi lo farebbe
 * risolvere sulla cwd della sessione.
 *
 * Le skill condivise vivono in `<DATA>/workspaces/_shared/skills` (fuori dal workspace
 * dell'istanza), ma il prompt le nomina con lo stesso `skills/<nome>/SKILL.md`: quel
 * relativo si risolve anche lì (ticket 207).
 */
function resolveRelativeReadPath(
  requested: string,
  workspaceDir: string | undefined,
  sandboxDir: string,
): string {
  const normalized = requested.replace(/\\/g, "/").replace(/^\.\//, "");
  if (workspaceDir && normalized.startsWith("skills/")) {
    const inside = normalized.slice("skills/".length);
    for (const dir of skillsDirsFor(workspaceDir)) {
      const candidate = path.join(dir, ...inside.split("/"));
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  const bases = [workspaceDir, sandboxDir].filter((b): b is string => Boolean(b));
  for (const base of bases) {
    const candidate = path.join(base, requested);
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(sandboxDir, requested);
}

/** Limiti di output del `read` (gli stessi del lettore di Pi: 2000 righe o 50 KB). */
export const READ_MAX_LINES = 2000;
export const READ_MAX_BYTES = 50 * 1024;

function textResult(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    details: {},
  };
}

function truncateLineByBytes(line: string, maxBytes: number): string {
  let bytes = 0;
  let out = "";
  for (const ch of line) {
    const size = Buffer.byteLength(ch, "utf8");
    if (bytes + size > maxBytes) break;
    out += ch;
    bytes += size;
  }
  return out;
}

/**
 * Pagina il testo di un documento come fa il `read` di Pi: `offset` è la riga da cui
 * partire (1-based), `limit` il numero massimo di righe; il tetto di byte resta 50 KB.
 * Restituisce anche il messaggio «[N more lines… use offset=M]» per riprendere.
 */
export function paginateReadText(
  text: string,
  options: { offset?: number; limit?: number } = {},
): string {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const total = lines.length;
  if (total === 0) return "(file vuoto)";
  const start = Number.isFinite(options.offset)
    ? Math.max(1, Math.floor(options.offset as number))
    : 1;
  if (start > total) {
    return `[offset ${start} oltre la fine del file: ${total} righe in totale.]`;
  }
  const requestedLimit =
    typeof options.limit === "number" && Number.isFinite(options.limit)
      ? Math.max(0, Math.floor(options.limit))
      : READ_MAX_LINES;
  const maxLines = Math.min(requestedLimit, READ_MAX_LINES);
  const selected: string[] = [];
  let bytes = 0;
  let lastLine = start - 1;
  for (let i = start - 1; i < total && selected.length < maxLines; i += 1) {
    let line = lines[i]!;
    const newline = selected.length > 0 ? 1 : 0;
    let size = Buffer.byteLength(line, "utf8") + newline;
    if (selected.length > 0 && bytes + size > READ_MAX_BYTES) break;
    if (selected.length === 0 && size > READ_MAX_BYTES) {
      const clipped = truncateLineByBytes(line, READ_MAX_BYTES);
      line = `${clipped}… [riga troncata: supera ${READ_MAX_BYTES} byte]`;
      size = Buffer.byteLength(line, "utf8");
    }
    selected.push(line);
    bytes += size;
    lastLine = i + 1;
    if (bytes >= READ_MAX_BYTES) break;
  }
  let out = selected.join("\n");
  const remaining = total - lastLine;
  if (remaining > 0) {
    out += `\n\n[${remaining} more lines in file. Use offset=${lastLine + 1} to continue.]`;
  }
  return out;
}

/**
 * Formati binari che il lettore di Pi **non** interpreta e che il nostro estrattore non
 * copre: se glieli passassimo, proverebbe a decodificarli come testo e finirebbe
 * spazzatura nel contesto. Meglio dirlo.
 */
const UNREADABLE_EXTENSIONS: Record<string, string> = {
  ".heic": "immagine HEIC",
  ".tif": "immagine TIFF",
  ".tiff": "immagine TIFF",
  ".avif": "immagine AVIF",
};

function conversionHint(canBash: boolean): string {
  return canBash
    ? "Se serve, posso convertirlo con bash (es. `heif-convert`, `pandoc`, `unzip`) o estrarne il testo."
    : "Non posso convertirlo con comandi: chiedi all'utente di salvarlo in un formato leggibile (PDF con testo, Excel .xlsx, CSV, Word .docx, testo).";
}

function unreadableNotice(filePath: string, canBash: boolean): string | null {
  const ext = path.extname(filePath).toLowerCase();
  const kind = UNREADABLE_EXTENSIONS[ext];
  if (!kind) return null;
  return `Allegato ${kind} (${path.basename(filePath)}): non riesco a leggerne il contenuto. ${conversionHint(canBash)}`;
}

/** Un file sconosciuto che contiene byte nulli è binario: non va decodificato come testo. */
function looksBinary(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const buffer = Buffer.alloc(8192);
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    for (let i = 0; i < read; i += 1) {
      if (buffer[i] === 0) return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // niente da fare
      }
    }
  }
}

export function createSandboxReadTool(params: {
  sandboxDir: string;
  userId: string;
  /** Se presente, l'istanza ha il suo workspace condiviso (note, script, skill). */
  workspaceDir?: string;
  /** `false` per gli agenti senza shell: il messaggio non promette conversioni con bash. */
  canBash?: boolean;
}): CustomToolDefinition[] {
  const base = createReadToolDefinition(params.sandboxDir, {});
  const canBash = params.canBash ?? true;

  return [
    {
      ...base,
      name: READ_TOOL,
      label: CORE_TOOL_LABELS[READ_TOOL],
      description: `${base.description} Puoi leggere gli allegati dell'utente, i file del workspace (es. \`persone/...\`, \`out/...\`) e le skill (\`skills/<nome>/SKILL.md\`), con percorsi relativi o assoluti. PDF, fogli Excel (.xlsx/.xlsm/.ods), documenti Word/OpenDocument (.docx/.odt), presentazioni, CSV/TSV, ZIP ed EPUB vengono estratti in testo automaticamente; per i file lunghi continua con offset/limit.`,
      async execute(...args: Parameters<NonNullable<typeof base.execute>>) {
        const [toolCallId, input, signal, onUpdate, ctx] = args;
        const inputArgs = input as { path?: string; offset?: number; limit?: number } | null;
        const requested = inputArgs?.path;
        // Il modello vede un solo namespace (`/work/...`, quello di bash): qui lo
        // traduciamo nel path dell'app, così lo stesso path funziona in entrambi i tool.
        const workspaceDir = params.workspaceDir;
        const fromContainer =
          typeof requested === "string" && workspaceDir !== undefined
            ? fromContainerWorkspacePath(path.basename(workspaceDir), requested)
            : null;
        // Relativo → risolto qui (workspace se ci sta, altrimenti la vecchia cartella
        // degli allegati). Passare un relativo a Pi lo farebbe risolvere sulla cwd della
        // sessione, cioè su un altro file.
        const translated =
          fromContainer !== null
            ? fromContainer === ""
              ? workspaceDir
              : path.join(workspaceDir as string, fromContainer)
            : typeof requested === "string" && !path.isAbsolute(requested)
              ? resolveRelativeReadPath(requested, workspaceDir, params.sandboxDir)
              : requested;

        const fromAttachments =
          typeof requested === "string" &&
          isInsideUserAttachments(params.sandboxDir, params.userId, requested);
        const fromWorkspace =
          typeof translated === "string" &&
          params.workspaceDir !== undefined &&
          isInsideWorkspace(params.workspaceDir, translated);
        // Le skill (la propria in `<workspace>/skills` e la condivisa in
        // `../_shared/skills`) sono istruzioni che l'agente deve poter leggere col tool
        // `read`: il prompt gliene dà il path, quindi restano dentro il confine.
        const skillRoots = params.workspaceDir ? skillsDirsFor(params.workspaceDir) : [];
        const skillsRootOf =
          typeof translated === "string"
            ? skillRoots.find((dir) => isInsideWorkspace(dir, translated))
            : undefined;
        const fromSkills = skillsRootOf !== undefined;

        // Se il modello sbaglia il prefisso di una skill (es. `<workspace>/skills/artefatti/SKILL.md`
        // invece di `<_shared>/skills/artefatti/SKILL.md`, o un path relativo `skills/manca/SKILL.md`),
        // cerchiamo `<nome>/<resto>` solo dentro `skillRoots` senza allargare il confine.
        const skillFallbackKey =
          typeof requested === "string" && skillRoots.length > 0
            ? extractSkillRelativePath(requested)
            : null;

        const readSkillFallback = async (key: string) => {
          const recovered = resolveSkillFallback(key, skillRoots);
          if (recovered === null) {
            throw missingSkillError(String(requested ?? ""), skillRoots);
          }
          const notice = unreadableNotice(recovered, canBash);
          if (notice) {
            return {
              content: [{ type: "text" as const, text: notice }],
              details: {},
            };
          }
          const result = await base.execute!(
            toolCallId,
            { ...(input as object), path: recovered },
            signal,
            onUpdate,
            ctx,
          );
          const note = `[Nota: "${requested}" non esiste; letto dal percorso corretto "${recovered}".]`;
          const firstTextIndex = result.content.findIndex(
            (block): block is { type: "text"; text: string } =>
              block.type === "text" && typeof block.text === "string",
          );
          if (firstTextIndex >= 0) {
            const updated = [...result.content];
            const first = updated[firstTextIndex] as { type: "text"; text: string };
            updated[firstTextIndex] = { ...first, text: `${note}\n\n${first.text}` };
            return { ...result, content: updated };
          }
          return {
            ...result,
            content: [{ type: "text" as const, text: note }, ...result.content],
          };
        };

        if (!fromAttachments && !fromWorkspace && !fromSkills) {
          if (skillFallbackKey !== null) {
            return readSkillFallback(skillFallbackKey);
          }
          throw new PathOutsideAttachments(String(requested ?? ""));
        }

        // Symlink-safe (ticket 130): il confronto di prefisso non vede un link creato con
        // `ln -s ../pi-home/auth.json notes/leak.txt`. Qui si risolve il path **reale** e si
        // richiede che resti nell'area da cui stiamo leggendo.
        const readRoot = fromWorkspace
          ? (params.workspaceDir as string)
          : fromSkills
            ? (skillsRootOf as string)
            : path.join(params.sandboxDir, "allegati", params.userId);
        try {
          assertRealPathUnder(readRoot, String(translated ?? requested ?? ""));
        } catch (error) {
          if (error instanceof ToolPolicyViolationError) {
            throw new PathOutsideAttachments(String(requested ?? ""));
          }
          throw error;
        }

        // Una cartella non è un file: `EISDIR: illegal operation on a directory, read`
        // non dice né cosa è successo né cosa fare (collaudo dal vivo, 2026-12-17).
        const targetPath = String(translated ?? requested ?? "");
        let targetExists = false;
        try {
          const stat = fs.statSync(targetPath);
          targetExists = true;
          if (stat.isDirectory()) {
            const shown =
              typeof requested === "string" && requested.trim()
                ? requested.trim()
                : targetPath;
            return {
              content: [
                {
                  type: "text" as const,
                  text: `«${shown}» è una cartella, non un file: elencala con \`bash ls ${shown}\` oppure indica un file al suo interno.`,
                },
              ],
              details: {},
            };
          }
        } catch {
          // File inesistente o altro: se era un path di skill proviamo il fallback sotto,
          // altrimenti lasciamo il messaggio del lettore di Pi.
        }

        if (!targetExists && skillFallbackKey !== null) {
          return readSkillFallback(skillFallbackKey);
        }

        if (targetExists) {
          // PDF, Excel, Word, CSV, testo: il nostro estrattore li rende leggibili anche
          // senza shell. I file di testo passano di qui per BOM/UTF-16/Windows-1252.
          const kind = documentKindForPath(targetPath);
          if (kind) {
            try {
              const extracted = await extractDocument(targetPath);
              if (!extracted.text.trim()) {
                const reason =
                  extracted.warning ?? "il file non contiene testo estraibile";
                return textResult(
                  `Allegato ${extracted.label} (${path.basename(targetPath)}): non riesco a leggerne il contenuto (${reason}). ${conversionHint(canBash)}`,
                );
              }
              const includeHeader = extracted.family !== "text";
              let header = "";
              if (includeHeader) {
                const parts = [extracted.label, extracted.details]
                  .filter(Boolean)
                  .join(", ");
                header = `[Contenuto estratto da «${path.basename(targetPath)}» — ${parts}]\n`;
                if (extracted.warning) {
                  header += `[Avviso: ${extracted.warning}]\n`;
                }
                header += "\n";
              }
              return textResult(
                header +
                  paginateReadText(extracted.text, {
                    ...(inputArgs?.offset !== undefined
                      ? { offset: inputArgs.offset }
                      : {}),
                    ...(inputArgs?.limit !== undefined
                      ? { limit: inputArgs.limit }
                      : {}),
                  }),
              );
            } catch (error) {
              const reason =
                error instanceof Error ? error.message : String(error);
              return textResult(
                `Allegato ${kind.label} (${path.basename(targetPath)}): non riesco a leggerne il contenuto (${reason}). ${conversionHint(canBash)}`,
              );
            }
          }

          // Un formato che il lettore non conosce non va decodificato come testo.
          const notice = unreadableNotice(targetPath, canBash);
          if (notice) return textResult(notice);

          const imageExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
          if (
            !imageExtensions.has(path.extname(targetPath).toLowerCase()) &&
            looksBinary(targetPath)
          ) {
            return textResult(
              `Allegato binario (${path.basename(targetPath)}): non riesco a leggerne il contenuto. ${conversionHint(canBash)}`,
            );
          }
        }
        return base.execute!(
          toolCallId,
          { ...(input as object), path: targetPath },
          signal,
          onUpdate,
          ctx,
        );      },
    } as CustomToolDefinition,
  ];
}
