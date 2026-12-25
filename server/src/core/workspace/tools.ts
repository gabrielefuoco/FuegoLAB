import fs from "node:fs";
import path from "node:path";
import { Type } from "typebox";
import {
  createBashToolDefinition,
  createWriteToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { db as defaultDb } from "../db/client";
import { deleteArtifactByPath, moveArtifactPath } from "../artifacts/store";
import { normalizeArtifactPath } from "../artifacts/paths";
import type { CustomToolDefinition, ToolContext } from "../registry/types";
import {
  defaultToolPolicy,
  describeWritableAreas,
  guardWorkspaceWrite,
  ToolPolicyViolationError,
  type ResolvedToolPolicy,
} from "../pi/toolPolicy";
import { createSandboxBashOperations, type SandboxConfig } from "../sandbox/exec";
import type { TurnProcesses } from "../process/turnProcesses";
import {
  containerWorkspacePath,
  fromContainerWorkspacePath,
  isInsideWorkspace,
  isReadOnlyArea,
} from "./paths";

export const WRITE_TOOL = "write";
export const APPEND_FILE_TOOL = "append_file";
export const MOVE_FILE_TOOL = "move_file";
export const DELETE_FILE_TOOL = "delete_file";
export const BASH_TOOL = "bash";

/**
 * `save_artifact` (ticket 182) sta con gli strumenti del workspace: registra un documento
 * del workspace fra gli artefatti dell'istanza. La sua implementazione vive in
 * `core/artifacts/saveArtifactTool.ts` (il documento, il path, la notifica sono di là); qui
 * si ri-esporta perché è qui che si guarda per sapere quali tool ha un agente col workspace.
 */
export {
  createSaveArtifactTool,
  SAVE_ARTIFACT_TOOL,
} from "../artifacts/saveArtifactTool";

/**
 * La regola sui processi, scritta **nel tool** (ticket `156`): un agente che crede di aver
 * lasciato un server acceso prende decisioni sbagliate, e un server che sopravvive a caso è
 * peggio da diagnosticare di uno che muore sempre. La scelta è «chiudiamo tutto», ed è
 * dichiarata qui perché è l'unico posto che l'agente legge davvero.
 */
export const TURN_PROCESS_NOTE =
  "Quando il turno finisce, i processi avviati da questi comandi vengono chiusi (SIGTERM, poi SIGKILL dopo 2 secondi): " +
  "un server che avvii vive solo per il turno in cui lo avvii. Non contare su `nohup`, `&` o un demone che resta acceso " +
  "dopo la risposta: se l'utente deve poter usare qualcosa dopo, digli come avviarlo lui.";

export class ReadOnlyArea extends Error {
  readonly code = "READ_ONLY_AREA" as const;
  constructor(requested: string) {
    super(
      `"${requested}" è in sola lettura (istruzioni blindate): l'agente può leggerla ma non modificarla.`,
    );
    this.name = "ReadOnlyArea";
  }
}

function resolveWorkspaceCandidate(
  workspaceDir: string,
  instanceId: string,
  rawPath: unknown,
  label: string,
): string {
  // Stessa traduzione di `read`: il modello usa un solo namespace (/work/...).
  const fromContainer =
    typeof rawPath === "string"
      ? fromContainerWorkspacePath(instanceId, rawPath)
      : null;
  const requestedFromModel =
    fromContainer !== null
      ? fromContainer === ""
        ? workspaceDir
        : path.join(workspaceDir, fromContainer)
      : rawPath;

  // Un path relativo va risolto **qui** sul workspace: su Pi la cwd della sessione
  // punta alla sandbox condivisa e scriverebbe altrove.
  const requested =
    typeof requestedFromModel === "string"
      ? path.isAbsolute(requestedFromModel)
        ? requestedFromModel
        : path.join(workspaceDir, requestedFromModel)
      : requestedFromModel;

  if (
    typeof requested !== "string" ||
    !isInsideWorkspace(workspaceDir, requested)
  ) {
    throw new Error(
      `${label} rifiutata: "${String(requested ?? "")}" non è dentro il workspace dell'agente.`,
    );
  }
  return requested;
}

function resolveAndGuardWorkspaceTarget(params: {
  workspaceDir: string;
  instanceId: string;
  allowSkillsWrite: boolean;
  policy: ResolvedToolPolicy;
  rawPath: unknown;
  contentBytes?: number;
  label: string;
}): string {
  const requested = resolveWorkspaceCandidate(
    params.workspaceDir,
    params.instanceId,
    params.rawPath,
    params.label,
  );
  if (
    !params.allowSkillsWrite &&
    isReadOnlyArea(params.workspaceDir, requested)
  ) {
    throw new ReadOnlyArea(requested);
  }
  return guardWorkspaceWrite({
    policy: params.policy,
    workspaceDir: params.workspaceDir,
    targetPath: requested,
    label: params.label,
    ...(params.contentBytes !== undefined
      ? { contentBytes: params.contentBytes }
      : {}),
  });
}

function relativeWorkspaceArtifactPath(
  workspaceDir: string,
  realTarget: string,
): string | null {
  const realRoot = fs.existsSync(workspaceDir)
    ? fs.realpathSync(workspaceDir)
    : path.resolve(workspaceDir);
  const rel = path.relative(realRoot, realTarget).replace(/\\/g, "/");
  return normalizeArtifactPath(rel);
}

function moveFileOnDisk(fromPath: string, toPath: string): void {
  fs.mkdirSync(path.dirname(toPath), { recursive: true });
  try {
    fs.renameSync(fromPath, toPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "EXDEV") throw err;
    fs.copyFileSync(fromPath, toPath);
    fs.unlinkSync(fromPath);
  }
}

function jsonToolResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    details: {},
  };
}

/**
 * `write` nativo di Pi, confinato al workspace dell'agente. Mai sopra gli allegati
 * caricati dall'utente (stanno altrove) e mai dentro le aree blindate.
 */
export function createWorkspaceWriteTool(params: {
  workspaceDir: string;
  agentId: string;
  allowSkillsWrite: boolean;
  /**
   * Policy risolta del turno (ticket 130). Se assente si usa il default fail-closed:
   * `notes/`, `scripts/`, `out/` (più `skills/` se `allowSkillsWrite`), 5 MB per scrittura.
   */
  policy?: ResolvedToolPolicy;
}): CustomToolDefinition[] {
  const policy =
    params.policy ??
    defaultToolPolicy({
      agentId: params.agentId,
      allowSkillsWrite: params.allowSkillsWrite,
    });
  const base = createWriteToolDefinition(params.workspaceDir, {});
  // Il workspace vive in <DATA>/workspaces/<instanceId>: il nome della cartella è la chiave
  // del namespace /work mostrata al modello.
  const instanceId = path.basename(params.workspaceDir);

  return [
    {
      ...base,
      description: `${base.description} ${describeWritableAreas(policy)}`,
      async execute(...args: Parameters<NonNullable<typeof base.execute>>) {
        const [toolCallId, input, signal, onUpdate, ctx] = args;
        const rawPath = (input as { path?: string } | null)?.path;
        const content = (input as { content?: unknown } | null)?.content;
        const realPath = resolveAndGuardWorkspaceTarget({
          workspaceDir: params.workspaceDir,
          instanceId,
          allowSkillsWrite: params.allowSkillsWrite,
          policy,
          rawPath,
          contentBytes:
            typeof content === "string"
              ? Buffer.byteLength(content, "utf8")
              : undefined,
          label: "Scrittura",
        });

        const result = (await base.execute!(
          toolCallId,
          { ...(input as object), path: realPath } as never,
          signal,
          onUpdate,
          ctx,
        )) as { content?: Array<{ type: string; text?: string }> } | undefined;

        // Un solo namespace: il messaggio di esito non deve mostrare il path dell'host.
        const containerRoot = containerWorkspacePath(instanceId);
        return {
          ...(result ?? {}),
          ...(result?.content
            ? {
                content: result.content.map((block) =>
                  block.type === "text" && typeof block.text === "string"
                    ? { ...block, text: block.text.split(params.workspaceDir).join(containerRoot) }
                    : block,
                ),
              }
            : {}),
        };
      },
    } as CustomToolDefinition,
  ];
}

/**
 * `append_file({ path, content })` — aggiunge `content` in coda a un file nelle aree
 * scrivibili del workspace (creandolo se non esiste), con gli stessi confini e policy di
 * `write`.
 */
export function createWorkspaceAppendFileTool(params: {
  workspaceDir: string;
  agentId: string;
  allowSkillsWrite: boolean;
  policy?: ResolvedToolPolicy;
}): CustomToolDefinition[] {
  const policy =
    params.policy ??
    defaultToolPolicy({
      agentId: params.agentId,
      allowSkillsWrite: params.allowSkillsWrite,
    });
  const instanceId = path.basename(params.workspaceDir);

  return [
    {
      name: APPEND_FILE_TOOL,
      label: "Aggiorno il file...",
      description:
        "Aggiunge testo in coda a un file nelle aree scrivibili del workspace senza riscriverlo intero. " +
        "Utile per registri, note e diari che crescono nel tempo. " +
        "Se il file non esiste lo crea (con le cartelle intermedie); se esiste, non è vuoto, non termina con newline e il contenuto non inizia con newline, aggiunge un solo `\\n` di separazione. " +
        describeWritableAreas(policy),
      parameters: Type.Object({
        path: Type.String({
          minLength: 1,
          description:
            "Percorso del file nel workspace (es. notes/diario.md o persone/generale/scelte.md).",
        }),
        content: Type.String({
          description: "Testo da aggiungere in coda al file.",
        }),
      }),
      async execute(
        _toolCallId: string,
        input: { path?: unknown; content?: unknown },
      ) {
        const rawPath =
          typeof input?.path === "string" ? input.path.trim() : "";
        if (!rawPath) {
          throw new Error("Aggiunta rifiutata: specifica `path`.");
        }
        if (typeof input?.content !== "string") {
          throw new Error("Aggiunta rifiutata: `content` deve essere una stringa.");
        }
        const content = input.content;

        const realTarget = resolveAndGuardWorkspaceTarget({
          workspaceDir: params.workspaceDir,
          instanceId,
          allowSkillsWrite: params.allowSkillsWrite,
          policy,
          rawPath,
          contentBytes: Buffer.byteLength(content, "utf8"),
          label: "Aggiunta",
        });

        const exists = fs.existsSync(realTarget);
        let existingSize = 0;
        let separatorAdded = false;

        if (exists) {
          const stat = fs.statSync(realTarget);
          if (!stat.isFile()) {
            throw new Error(`Aggiunta rifiutata: "${rawPath}" non è un file.`);
          }
          existingSize = stat.size;
          if (existingSize > 0 && content.length > 0 && !content.startsWith("\n")) {
            const fd = fs.openSync(realTarget, "r");
            try {
              const lastByte = Buffer.alloc(1);
              fs.readSync(fd, lastByte, 0, 1, existingSize - 1);
              separatorAdded = lastByte[0] !== 0x0a;
            } finally {
              fs.closeSync(fd);
            }
          }
        }

        const payload = separatorAdded ? `\n${content}` : content;
        const bytesAdded = Buffer.byteLength(payload, "utf8");
        const totalBytes = existingSize + bytesAdded;

        // La policy controlla la dimensione per scrittura sul singolo payload; qui
        // verifichiamo anche la dimensione finale del file per evitare crescite oltre soglia.
        if (totalBytes > policy.maxWriteBytes) {
          throw new ToolPolicyViolationError(
            `Aggiunta rifiutata: la dimensione finale (${totalBytes} byte) supera il limite di ${policy.maxWriteBytes} byte per singola scrittura.`,
          );
        }

        if (exists) {
          fs.appendFileSync(realTarget, payload, "utf8");
        } else {
          fs.mkdirSync(path.dirname(realTarget), { recursive: true });
          fs.writeFileSync(realTarget, payload, "utf8");
        }

        const rel = relativeWorkspaceArtifactPath(params.workspaceDir, realTarget);
        const displayPath = rel ?? rawPath;
        const linesAdded =
          content === ""
            ? 0
            : content.split("\n").length - (content.endsWith("\n") ? 1 : 0);

        return jsonToolResult({
          status: "ok",
          path: displayPath,
          created: !exists,
          separatorAdded,
          bytesAdded,
          linesAdded,
          totalBytes,
          message: !exists
            ? `Creato ${displayPath} (${bytesAdded} byte, ${linesAdded} righe).`
            : `Aggiunti ${bytesAdded} byte (${linesAdded} righe) in coda a ${displayPath}${separatorAdded ? " (con newline di separazione)" : ""}.`,
        });
      },
    } as CustomToolDefinition,
  ];
}

/**
 * `move_file({ from, to })` — sposta o rinomina un file dentro le aree scrivibili del
 * workspace. Se `from` è un artefatto registrato, aggiorna la stessa riga (`path`) invece
 * di lasciare un duplicato.
 */
export function createWorkspaceMoveFileTool(params: {
  ctx?: ToolContext;
  workspaceDir: string;
  agentId: string;
  allowSkillsWrite: boolean;
  policy?: ResolvedToolPolicy;
  database?: typeof defaultDb;
}): CustomToolDefinition[] {
  const policy =
    params.policy ??
    defaultToolPolicy({
      agentId: params.agentId,
      allowSkillsWrite: params.allowSkillsWrite,
    });
  const instanceId = path.basename(params.workspaceDir);
  const db = params.database ?? defaultDb;

  return [
    {
      name: MOVE_FILE_TOOL,
      label: "Sposto il file...",
      description:
        "Sposta o rinomina un file dentro le aree scrivibili del workspace senza creare duplicati. " +
        "Usalo quando la persona chiede di spostare o rinominare un file o un artefatto: crea le cartelle di destinazione se mancano e aggiorna il percorso dell'artefatto registrato senza duplicarlo. " +
        describeWritableAreas(policy),
      parameters: Type.Object({
        from: Type.String({
          minLength: 1,
          description: "Percorso del file sorgente nel workspace (es. briefings/2026-12-16.md).",
        }),
        to: Type.String({
          minLength: 1,
          description: "Nuovo percorso del file o cartella di destinazione nel workspace (es. out/briefings-qa3/2026-12-16.md).",
        }),
      }),
      async execute(_toolCallId: string, input: { from?: unknown; to?: unknown }) {
        const rawFrom = typeof input?.from === "string" ? input.from.trim() : "";
        const rawTo = typeof input?.to === "string" ? input.to.trim() : "";
        if (!rawFrom || !rawTo) {
          throw new Error("Spostamento rifiutato: specifica sia `from` sia `to`.");
        }

        const realFrom = resolveAndGuardWorkspaceTarget({
          workspaceDir: params.workspaceDir,
          instanceId,
          allowSkillsWrite: params.allowSkillsWrite,
          policy,
          rawPath: rawFrom,
          label: "Spostamento",
        });

        if (!fs.existsSync(realFrom)) {
          throw new Error(`Spostamento rifiutato: il file "${rawFrom}" non esiste nel workspace.`);
        }
        if (!fs.statSync(realFrom).isFile()) {
          throw new Error(`Spostamento rifiutato: "${rawFrom}" non è un file.`);
        }

        const initialTo = resolveAndGuardWorkspaceTarget({
          workspaceDir: params.workspaceDir,
          instanceId,
          allowSkillsWrite: params.allowSkillsWrite,
          policy,
          rawPath: rawTo,
          label: "Spostamento",
        });

        const toIsDirHint =
          rawTo.endsWith("/") ||
          rawTo.endsWith("\\") ||
          (fs.existsSync(initialTo) && fs.statSync(initialTo).isDirectory());
        const realTo = toIsDirHint
          ? resolveAndGuardWorkspaceTarget({
              workspaceDir: params.workspaceDir,
              instanceId,
              allowSkillsWrite: params.allowSkillsWrite,
              policy,
              rawPath: path.join(initialTo, path.basename(realFrom)),
              label: "Spostamento",
            })
          : initialTo;

        if (fs.existsSync(realTo) && fs.statSync(realTo).isDirectory()) {
          throw new Error(`Spostamento rifiutato: la destinazione "${rawTo}" è una cartella.`);
        }

        const fromRel = relativeWorkspaceArtifactPath(params.workspaceDir, realFrom);
        const toRel = relativeWorkspaceArtifactPath(params.workspaceDir, realTo);

        if (realFrom !== realTo) {
          moveFileOnDisk(realFrom, realTo);
        }

        const chatInstanceId = params.ctx?.chatInstanceId ?? null;
        const movedArtifact =
          chatInstanceId && fromRel && toRel
            ? moveArtifactPath(db, {
                instanceId: chatInstanceId,
                fromPath: fromRel,
                toPath: toRel,
                absoluteToPath: realTo,
              })
            : null;

        return jsonToolResult({
          status: "ok",
          from: fromRel ?? rawFrom,
          to: toRel ?? rawTo,
          artifactUpdated: Boolean(movedArtifact),
          ...(movedArtifact ? { artifact: movedArtifact } : {}),
          message: movedArtifact
            ? `Spostato ${fromRel} → ${toRel} e aggiornato l'artefatto registrato.`
            : `Spostato ${fromRel ?? rawFrom} → ${toRel ?? rawTo}.`,
        });
      },
    } as CustomToolDefinition,
  ];
}

/**
 * `delete_file({ path })` — elimina un file nelle aree scrivibili del workspace e
 * deregistra l'eventuale artefatto collegato.
 */
export function createWorkspaceDeleteFileTool(params: {
  ctx?: ToolContext;
  workspaceDir: string;
  agentId: string;
  allowSkillsWrite: boolean;
  policy?: ResolvedToolPolicy;
  database?: typeof defaultDb;
}): CustomToolDefinition[] {
  const policy =
    params.policy ??
    defaultToolPolicy({
      agentId: params.agentId,
      allowSkillsWrite: params.allowSkillsWrite,
    });
  const instanceId = path.basename(params.workspaceDir);
  const db = params.database ?? defaultDb;

  return [
    {
      name: DELETE_FILE_TOOL,
      label: "Elimino il file...",
      description:
        "Elimina un file dentro le aree scrivibili del workspace e rimuove l'eventuale artefatto registrato per quel percorso. " +
        "Usalo quando la persona chiede di eliminare o rimuovere un file o un artefatto. " +
        describeWritableAreas(policy),
      parameters: Type.Object({
        path: Type.String({
          minLength: 1,
          description: "Percorso del file da eliminare nel workspace (es. out/bozza.md).",
        }),
      }),
      async execute(_toolCallId: string, input: { path?: unknown }) {
        const rawPath = typeof input?.path === "string" ? input.path.trim() : "";
        if (!rawPath) {
          throw new Error("Eliminazione rifiutata: specifica `path`.");
        }

        const realTarget = resolveAndGuardWorkspaceTarget({
          workspaceDir: params.workspaceDir,
          instanceId,
          allowSkillsWrite: params.allowSkillsWrite,
          policy,
          rawPath,
          label: "Eliminazione",
        });

        if (!fs.existsSync(realTarget)) {
          throw new Error(`Eliminazione rifiutata: il file "${rawPath}" non esiste nel workspace.`);
        }
        if (!fs.statSync(realTarget).isFile()) {
          throw new Error(`Eliminazione rifiutata: "${rawPath}" non è un file.`);
        }

        const rel = relativeWorkspaceArtifactPath(params.workspaceDir, realTarget);
        fs.unlinkSync(realTarget);

        const chatInstanceId = params.ctx?.chatInstanceId ?? null;
        const deletedArtifact =
          chatInstanceId && rel
            ? deleteArtifactByPath(db, { instanceId: chatInstanceId, path: rel })
            : null;

        return jsonToolResult({
          status: "ok",
          path: rel ?? rawPath,
          artifactDeleted: Boolean(deletedArtifact),
          message: deletedArtifact
            ? `Eliminato ${rel} e rimosso l'artefatto registrato.`
            : `Eliminato ${rel ?? rawPath}.`,
        });
      },
    } as CustomToolDefinition,
  ];
}

/**
 * `bash` nativo di Pi, eseguito **nel container officina** tramite `BashOperations`.
 * Se il sandbox non è configurato, il tool non viene aggiunto affatto.
 */
export function createWorkspaceBashTool(params: {
  config: SandboxConfig | null;
  instanceId: string;
  workspaceDir: string;
  /** I processi del turno: un comando ancora in volo viene interrotto quando il turno chiude. */
  processes?: TurnProcesses;
}): CustomToolDefinition[] {
  if (!params.config) return [];

  const operations = createSandboxBashOperations({
    config: params.config,
    instanceId: params.instanceId,
    workspaceDir: params.workspaceDir,
    ...(params.processes ? { processes: params.processes } : {}),
  });

  const base = createBashToolDefinition(params.workspaceDir, { operations });

  return [
    {
      ...base,
      description: [
        base.description,
        "I comandi girano in un container isolato che vede solo il tuo workspace.",
        params.config.mode === "agent"
          ? [
              "Sei root: puoi installare di sistema (`apt-get update && apt-get install -y pacchetto`), ma l'installazione persiste solo in questo container, non nell'immagine.",
              "Per le librerie preferisci il workspace, così sopravvivono al reset:",
              "- Python: `pip install --break-system-packages --target ./lib pacchetto` (PYTHONPATH include ./lib);",
              "- Node: `npm install --prefix . pacchetto` oppure `bun add --cwd . pacchetto` (node_modules/.bin è nel PATH);",
              "- binari singoli: scaricali in `./bin` e `chmod +x`.",
            ].join(" ")
          : [
              "Qui non sei root e il filesystem di sistema è in sola lettura: `apt` non è disponibile. Installa nel workspace:",
              "- Python: `pip install --break-system-packages --target ./lib pacchetto` (PYTHONPATH include ./lib);",
              "- Node: `npm install --prefix . pacchetto` (node_modules/.bin è nel PATH);",
              "- binari singoli: scaricali in `./bin` e `chmod +x`.",
            ].join(" "),
        "Annota le dipendenze in `requirements.txt` o `package.json` nel workspace, così l'ambiente si può ricreare.",
        TURN_PROCESS_NOTE,
      ].join(" "),
    } as CustomToolDefinition,
  ];
}
