/**
 * Le rotte delle **istanze** (ticket 175, API del 172): lettura e creazione, fuori dai
 * componenti, come `chatListApi`. Le rotte sono `/api/v1/instances` e rispondono con
 * `{ instances: [...] }` / l'istanza creata.
 */

export interface InstanceAgentDto {
  agentId: string;
  name: string | null;
  sort: number;
}

export interface InstanceDto {
  id: string;
  appId: string;
  name: string;
  /** Ruolo di chi chiede: `owner` (titolare) o `member`. */
  role: "owner" | "member";
  agents: InstanceAgentDto[];
  createdAt: string;
}

export class InstancesApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "InstancesApiError";
    this.status = status;
  }
}

async function erroreDa(res: Response, fallback: string): Promise<InstancesApiError> {
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  return new InstancesApiError(res.status, body?.message ?? fallback);
}

/** `GET /api/v1/instances?app=<id>` — le istanze dell'utente per quell'app. */
export async function fetchInstances(appId: string): Promise<InstanceDto[]> {
  const res = await fetch(`/api/v1/instances?app=${encodeURIComponent(appId)}`, {
    credentials: "include",
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as { instances?: InstanceDto[] } | null;
  return Array.isArray(body?.instances) ? body.instances : [];
}

/** `POST /api/v1/instances` — crea un'istanza (chi crea ne è il titolare). */
export async function createInstance(input: {
  appId: string;
  name: string;
  agentIds: string[];
}): Promise<InstanceDto> {
  const res = await fetch("/api/v1/instances", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  return (await res.json()) as InstanceDto;
}
