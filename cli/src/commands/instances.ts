import { fetchInstances } from "../api";
import { resolveClientConfig } from "../config";
import { usageError } from "../errors";
import { GROUP_HELP } from "../help";
import type { FetchLike } from "../http";
import { writeJson, writeLine, type OutputWriters } from "../output";
import { parseCommandArgs } from "../parse";

/**
 * `fuego instances [--app <id>] [--json]` — le istanze del chiamante (ticket 210).
 *
 * Elenca titolarità e condivisioni (`owner` o `member`) da `GET /api/v1/instances`:
 * è l'elenco da cui `--instance <nome|id>` sceglie. Un nome può non essere unico: in tal
 * caso i comandi lo dicono e chiedono l'id (che è sempre accettato).
 */
export async function runInstancesCommand(
  subArgs: string[],
  writers: OutputWriters,
  fetchImpl?: FetchLike,
): Promise<void> {
  const args = subArgs[0] === "list" ? subArgs.slice(1) : subArgs;
  const parsed = parseCommandArgs(
    args,
    {
      app: { type: "string" },
    },
    true,
  );
  if (parsed.values.help) {
    writeLine(GROUP_HELP.instances!, writers);
    return;
  }
  if (parsed.positionals.length > 0) {
    throw usageError(
      `Argomento posizionale inatteso: '${parsed.positionals[0]}'.`,
    );
  }

  const cfg = resolveClientConfig({ urlFlag: parsed.values.url });
  const app = parsed.values.app?.trim() || undefined;
  const instances = await fetchInstances({ appId: app, cfg, fetchImpl });

  if (parsed.values.json) {
    writeJson(instances, writers);
    return;
  }
  if (instances.length === 0) {
    writeLine("Nessuna istanza trovata.", writers);
    return;
  }
  for (const instance of instances) {
    writeLine(
      `${instance.id}\t[${instance.appId}] ${instance.name} (${instance.role})`,
      writers,
    );
  }
}
