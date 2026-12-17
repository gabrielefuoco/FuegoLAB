import fs from "node:fs";
import { Type } from "typebox";
import {
  ARTIFACT_KINDS,
  ARTIFACT_TITLE_MAX,
  artifactKindFromPath,
  isArtifactKind,
  type ArtifactKind,
} from "@fuegolab/shared/artifacts";
import { db as defaultDb } from "../db/client";
import type { CustomToolDefinition, ToolContext } from "../registry/types";
import { fromContainerWorkspacePath } from "../workspace/paths";
import { normalizeArtifactTitle } from "./document";
import {
  InvalidArtifactFrontmatterError,
  resolveArtifactProperties,
} from "./frontmatter";
import { ARTIFACT_PATH_MAX, artifactAbsolutePath, normalizeArtifactPath } from "./paths";
import { notifyArtifactCreated, saveArtifact } from "./store";

export const SAVE_ARTIFACT_TOOL = "save_artifact";

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    details: {},
  };
}

/**
 * `save_artifact` — registra un documento del workspace nelle viste (ticket 182).
 *
 * Il file **lo scrive l'agente** (`write` o `bash`), poi lo registra qui passando il path
 * relativo al workspace: `briefings/2026-12-16.md`. Stesso path = stesso artefatto: la
 * seconda chiamata aggiorna titolo e `updatedAt` senza creare un duplicato e **senza
 * notificare** (la notifica nasce solo alla prima creazione, e solo per chi non sta
 * guardando).
 *
 * Default: salva diretto. Se chiedere conferma prima di salvare lo decide l'agente, in
 * base a cosa sta salvando: la regola sta nelle sue istruzioni, non in questo tool.
 *
 * Non è del plugin: è del **Core** e c'è per ogni agente che ha un workspace (`toolbox.workspace`),
 * perché un artefatto è il documento di un'istanza, non di un dominio.
 */
export function createSaveArtifactTool(params: {
  ctx: ToolContext;
  workspaceDir: string;
  database?: typeof defaultDb;
}): CustomToolDefinition[] {
  const db = params.database ?? defaultDb;

  return [
    {
      name: SAVE_ARTIFACT_TOOL,
      label: "Salvo l'artefatto...",
      description:
        "Registra un documento del workspace fra gli artefatti dell'istanza — un markdown (`.md`, con widget OpenUI, embed, HTML) o una pagina HTML (`.html`), che la persona ritrova nella superficie Artefatti. " +
        "Passa `path` relativo al workspace, es. `briefings/2026-12-16.md`: il file deve esistere già (scrivilo prima con `write`). " +
        "Le **proprietà** stanno nel frontmatter YAML in testa al file (`---` … `---`): il Core ne legge cinque standard — `title`, `date`, `tags` (lista), `status` (`bozza` | `pubblicata`), `order` (numero, per le serie) — e ogni app può aggiungerne di sue; è così che la persona filtra e ordina. " +
        "Lo stesso path è lo stesso artefatto: richiamarlo aggiorna titolo, proprietà e data senza notificare di nuovo. " +
        "Un frontmatter rotto è un errore: correggi l'YAML e richiama il tool. " +
        "Non è un gesto di conferma: salva diretto, e chiedi conferma in chat solo quando ciò che salvi è una decisione della persona.",
      parameters: Type.Object({
        path: Type.String({
          minLength: 1,
          maxLength: ARTIFACT_PATH_MAX,
          description:
            "Percorso del documento nel workspace, relativo alla sua radice (es. briefings/2026-12-16.md).",
        }),
        title: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: ARTIFACT_TITLE_MAX,
            description: "Titolo mostrato nelle viste. Default: la prima riga del documento.",
          }),
        ),
        kind: Type.Optional(
          Type.String({
            enum: [...ARTIFACT_KINDS],
            description: "Default: dedotto dal file (`.md` → markdown, `.html` → pagina).",
          }),
        ),
      }),
      async execute(
        _toolCallId: string,
        input: { path?: unknown; title?: unknown; kind?: unknown },
      ) {
        // Il workspace è di un'**istanza**: una chat storica senza istanza non ha artefatti.
        const instanceId = params.ctx.chatInstanceId ?? null;
        if (!instanceId) {
          return textResult({
            status: "error",
            message:
              "Nessuna istanza per questa chat: gli artefatti vivono nel workspace di un'istanza. " +
              "Il file resta nel workspace, ma non può essere registrato fra gli artefatti.",
          });
        }

        // Stessa traduzione di `read`/`write`: il modello può passare il path del container
        // (`/work/<istanza>/briefings/x.md`) o quello relativo. Entrambi finiscono nel
        // workspace dell'istanza, e solo lì.
        const raw = typeof input.path === "string" ? input.path.trim() : "";
        const fromContainer = fromContainerWorkspacePath(instanceId, raw);
        const relative = fromContainer !== null ? fromContainer : raw;
        const normalized = normalizeArtifactPath(relative);
        if (!normalized) {
          return textResult({
            status: "error",
            message:
              `Percorso non valido («${raw}»): serve un path relativo dentro il workspace, ` +
              "senza `..` e senza barra iniziale — es. `briefings/2026-12-16.md`.",
          });
        }

        const absolute = artifactAbsolutePath(params.workspaceDir, normalized);
        if (!absolute) {
          return textResult({
            status: "error",
            message: `«${normalized}» esce dal workspace dell'istanza: un artefatto resta dentro.`,
          });
        }
        if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
          return textResult({
            status: "error",
            message: `Il file «${normalized}» non esiste nel workspace: scrivilo prima con \`write\`, poi registralo con il suo path.`,
          });
        }

        const requestedKind = input.kind;
        const kind: ArtifactKind | null =
          requestedKind === undefined
            ? artifactKindFromPath(normalized)
            : isArtifactKind(requestedKind)
              ? requestedKind
              : null;
        if (!kind) {
          return textResult({
            status: "error",
            message:
              `«${normalized}» non è un documento markdown o HTML: un artefatto è un file ` +
              "`.md` (markdown, con eventuale fence `openui-lang`) o `.html` (pagina).",
          });
        }

        const title = normalizeArtifactTitle(input.title);

        // Le proprietà (ticket 202) si leggono **dal file**, frontmatter YAML in testa: un
        // frontmatter rotto è un errore chiaro e l'artefatto non nasce a metà.
        let resolved;
        try {
          resolved = resolveArtifactProperties({
            absolutePath: absolute,
            kind,
            relativePath: normalized,
            requestedTitle: title,
            now: new Date(),
          });
        } catch (error) {
          if (error instanceof InvalidArtifactFrontmatterError) {
            return textResult({
              status: "error",
              message:
                `Frontmatter non valido in «${normalized}»: ${error.message}. ` +
                "Correggi il blocco YAML in testa al file (deve essere una mappa `chiave: valore` " +
                "fra due righe `---`) e richiama `save_artifact`: l'artefatto non è stato registrato.",
            });
          }
          throw error;
        }

        const { artifact, created } = saveArtifact(db, {
          instanceId,
          appId: params.ctx.appId,
          path: normalized,
          kind,
          title: resolved.title,
          date: resolved.date,
          tags: resolved.tags,
          status: resolved.status,
          order: resolved.order,
          frontmatter: resolved.raw,
          createdByKind: "agent",
          createdBy: params.ctx.agentId,
          chatId: params.ctx.chatId,
        });

        // Solo alla prima creazione, e solo per chi non sta guardando: presenza e
        // preferenze le applica `notify()`.
        const notified = created ? notifyArtifactCreated(db, { artifact }) : 0;

        return textResult({
          status: "ok",
          artifact,
          created,
          notified,
          message: created
            ? `«${artifact.title}» è ora fra gli artefatti (${artifact.path}).`
            : `«${artifact.title}» aggiornato (${artifact.path}); era già fra gli artefatti.`,
        });
      },
    } as CustomToolDefinition,
  ];
}
