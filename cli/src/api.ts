import { resolveClientConfig, type Credentials } from "./config";
import { appError, usageError } from "./errors";
import { createApiClient, type ApiClient, type FetchLike } from "./http";

/**
 * Risoluzione dell'istanza nella CLI (ticket 210).
 *
 * La convenzione delle rotte è una sola: l'istanza si indica con `?instance=<id>`
 * (oppure `instanceId` nel corpo delle POST); senza, il server usa l'istanza di default
 * dell'app per il chiamante. La CLI accetta però `--instance <nome|id>`: i nomi non sono
 * unici né stabili, quindi si risolvono **a monte** listando `GET /api/v1/instances` per
 * l'app del comando e traducendo nome → id. Un id si accetta così com'è (dopo la stessa
 * verifica di appartenenza: un id di un'altra app o di un'estraneo non compare).
 */
export interface InstanceSummary {
  id: string;
  appId: string;
  name: string;
  role: string;
  agents?: Array<{ agentId: string; name: string | null; sort: number }>;
  createdAt?: string;
}

export async function fetchInstances(input: {
  appId?: string;
  cfg: Credentials;
  fetchImpl?: FetchLike;
}): Promise<InstanceSummary[]> {
  const api = createApiClient({
    baseUrl: input.cfg.url,
    token: input.cfg.token,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
  });
  const res = await api.get<{ instances?: InstanceSummary[] }>(
    "/api/v1/instances",
    { app: input.appId },
  );
  return res.instances ?? [];
}

export function validateInstanceArg(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) throw usageError("--instance non può essere vuoto.");
  return trimmed;
}

export async function resolveInstanceArg(input: {
  raw: string | undefined;
  appId: string;
  cfg: Credentials;
  fetchImpl?: FetchLike;
}): Promise<string | undefined> {
  const raw = validateInstanceArg(input.raw);
  if (!raw) return undefined;

  const instances = await fetchInstances({
    appId: input.appId,
    cfg: input.cfg,
    fetchImpl: input.fetchImpl,
  });

  const byId = instances.find((instance) => instance.id === raw);
  if (byId) return byId.id;

  const byName = instances.filter((instance) => instance.name === raw);
  if (byName.length === 1) return byName[0]!.id;
  if (byName.length > 1) {
    throw appError(
      `Nome istanza ambiguo: "${raw}" corrisponde a ${byName.length} istanze dell'app "${input.appId}" (${byName
        .map((instance) => instance.id)
        .join(", ")}). Usa l'id dell'istanza.`,
    );
  }

  throw appError(
    `Istanza "${raw}" non trovata fra le tue istanze dell'app "${input.appId}" (nome sconosciuto o non sei membro). Elencale con \`fuego instances\`.`,
  );
}

export async function createCliApiClient(options: {
  urlFlag?: string;
  instance?: string;
  appId: string;
  fetchImpl?: FetchLike;
}): Promise<ApiClient> {
  const cfg = resolveClientConfig({ urlFlag: options.urlFlag });
  const instanceId = await resolveInstanceArg({
    raw: options.instance,
    appId: options.appId,
    cfg,
    fetchImpl: options.fetchImpl,
  });
  return createApiClient({
    baseUrl: cfg.url,
    token: cfg.token,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(instanceId ? { instanceId } : {}),
  });
}
