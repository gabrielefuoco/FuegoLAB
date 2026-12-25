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

export function createSandboxReadTool(params: {
  sandboxDir: string;
  userId: string;
  /** Se presente, l'istanza ha il suo workspace condiviso (note, script, skill). */
  workspaceDir?: string;
}): CustomToolDefinition[] {
  const base = createReadToolDefinition(params.sandboxDir, {});

/**
 * Formati che il lettore di Pi **non** interpreta: se glieli passassimo, proverebbe a
 * decodificarli come testo e finirebbe spazzatura nel contesto. Meglio dirlo.
 */
const UNREADABLE_EXTENSIONS: Record<string, string> = {
  ".heic": "immagine HEIC",
  ".tiff": "immagine TIFF",
  ".avif": "immagine AVIF",
  ".pdf": "PDF",
  ".zip": "archivio ZIP",
  ".docx": "documento Word",
  ".xlsx": "foglio Excel",
};

function unreadableNotice(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase();
  const kind = UNREADABLE_EXTENSIONS[ext];
  if (!kind) return null;
  return `Allegato ${kind} (${path.basename(filePath)}): non riesco a leggerne il contenuto. Se serve, posso convertirlo con bash (es. \`heif-convert\`, \`pandoc\`, \`unzip\`) o estrarne il testo.`;
}

  return [
    {
      ...base,
      name: READ_TOOL,
      label: CORE_TOOL_LABELS[READ_TOOL],
      description: `${base.description} Puoi leggere gli allegati dell'utente, i file del workspace (es. \`persone/...\`, \`out/...\`) e le skill (\`skills/<nome>/SKILL.md\`), con percorsi relativi o assoluti.`,
      async execute(...args: Parameters<NonNullable<typeof base.execute>>) {
        const [toolCallId, input, signal, onUpdate, ctx] = args;
        const requested = (input as { path?: string } | null)?.path;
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
          const notice = unreadableNotice(recovered);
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

        // Un formato che il lettore non conosce non va decodificato come testo.
        const notice = unreadableNotice(targetPath);
        if (notice) {
          return {
            content: [{ type: "text" as const, text: notice }],
            details: {},
          };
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
