import type { CustomToolDefinition, ToolContext } from "@core/registry/types";
import {
  YACA_TOOL_NAME,
  createTools,
  createYacaCommands,
  type FilmToolsDeps,
} from "../index";

export interface RecordedCliCall {
  command: string;
  params: Record<string, unknown> | undefined;
}

/**
 * Crea facciate per i comandi storici che inoltrano ogni esecuzione al vero tool `yaca`
 * restituito da `createTools`.
 *
 * Mantiene `name`, `label`, `description` e `parameters` originali dal registro per gli
 * assert sugli schemi esistenti, ma ogni chiamata a `execute` attraversa realmente il
 * dispatcher CLI (`{ command, params }`) e la validazione TypeBox di produzione.
 */
export function createYacaToolFacades(
  ctx: ToolContext,
  deps: FilmToolsDeps,
): {
  yacaTool: CustomToolDefinition;
  tools: CustomToolDefinition[];
  byName: Map<string, CustomToolDefinition>;
  cliCalls: RecordedCliCall[];
} {
  const productionTools = createTools(ctx, deps);
  if (productionTools.length !== 1 || productionTools[0]?.name !== YACA_TOOL_NAME) {
    throw new Error(
      `Atteso un solo tool '${YACA_TOOL_NAME}' da createTools, trovati: ${productionTools.map((t) => t.name).join(", ")}`,
    );
  }
  const yacaTool = productionTools[0]!;
  const specs = createYacaCommands(ctx, deps);
  const cliCalls: RecordedCliCall[] = [];

  const facades: CustomToolDefinition[] = specs.map((spec) => ({
    name: spec.name,
    label: spec.label,
    description: spec.description,
    parameters: spec.parameters,
    execute: (toolCallId, params, signal, onUpdate, execCtx) => {
      const normalizedParams =
        params && typeof params === "object" && !Array.isArray(params)
          ? (params as Record<string, unknown>)
          : undefined;
      cliCalls.push({ command: spec.name, params: normalizedParams });
      return yacaTool.execute(
        toolCallId,
        normalizedParams
          ? { command: spec.name, params: normalizedParams }
          : { command: spec.name },
        signal,
        onUpdate,
        execCtx,
      );
    },
  }));

  return {
    yacaTool,
    tools: facades,
    byName: new Map<string, CustomToolDefinition>(facades.map((t) => [t.name, t])),
    cliCalls,
  };
}

/** Scorciatoia drop-in per `createTools(ctx, deps)` negli harness di test storici. */
export function createToolsViaYaca(
  ctx: ToolContext,
  deps: FilmToolsDeps,
): CustomToolDefinition[] {
  return createYacaToolFacades(ctx, deps).tools;
}
