import path from "node:path";
import {
  createBashToolDefinition,
  createWriteToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { CustomToolDefinition } from "../registry/types";
import {
  defaultToolPolicy,
  describeWritableAreas,
  guardWorkspaceWrite,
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
        // Stessa traduzione di `read`: il modello usa un solo namespace (/work/...).
        const fromContainer =
          typeof rawPath === "string"
            ? fromContainerWorkspacePath(instanceId, rawPath)
            : null;
        const requestedFromModel =
          fromContainer !== null
            ? fromContainer === ""
              ? params.workspaceDir
              : path.join(params.workspaceDir, fromContainer)
            : rawPath;

        // Un path relativo va risolto **qui** sul workspace: se lo passassimo a Pi, lui
        // lo risolverebbe sulla cwd della sessione (la sandbox condivisa) e scriverebbe
        // altrove, dopo che il guardiano ha validato tutt'altro.
        const requested =
          typeof requestedFromModel === "string"
            ? path.isAbsolute(requestedFromModel)
              ? requestedFromModel
              : path.join(params.workspaceDir, requestedFromModel)
            : requestedFromModel;

        if (
          typeof requested !== "string" ||
          !isInsideWorkspace(params.workspaceDir, requested)
        ) {
          throw new Error(
            `Scrittura rifiutata: "${String(requested ?? "")}" non è dentro il workspace dell'agente.`,
          );
        }
        if (
          !params.allowSkillsWrite &&
          isReadOnlyArea(params.workspaceDir, requested as string)
        ) {
          throw new ReadOnlyArea(String(requested));
        }
        // Guardiano reale (ticket 130): symlink risolti, dimensione, aree dichiarate.
        // `realPath` è dove si scrive davvero, così un link dentro il workspace non
        // porta il file altrove dopo che il controllo è passato.
        const content = (input as { content?: unknown } | null)?.content;
        const realPath = guardWorkspaceWrite({
          policy,
          workspaceDir: params.workspaceDir,
          targetPath: requested,
          contentBytes:
            typeof content === "string"
              ? Buffer.byteLength(content, "utf8")
              : undefined,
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
