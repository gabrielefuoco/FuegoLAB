/**
 * Le rotte delle **istanze** (ticket 175 e 176, API del 172): lettura, creazione e
 * amministrazione, fuori dai componenti, come `chatListApi`. Le rotte sono
 * `/api/v1/instances` e rispondono con `{ instances: [...] }` / l'istanza creata.
 *
 * | metodo   | percorso                                | chi                        |
 * | -------- | --------------------------------------- | -------------------------- |
 * | `PATCH`  | `/api/v1/instances/:id`                 | solo il titolare           |
 * | `DELETE` | `/api/v1/instances/:id`                 | solo il titolare           |
 * | `GET`    | `/api/v1/instances/:id/members`         | ogni membro                |
 * | `POST`   | `/api/v1/instances/:id/members`         | solo il titolare           |
 * | `DELETE` | `/api/v1/instances/:id/members/:userId` | solo il titolare           |
 * | `POST`   | `/api/v1/instances/:id/agents`          | solo il titolare           |
 * | `DELETE` | `/api/v1/instances/:id/agents/:agentId` | solo il titolare (min. 1)  |
 * | `GET`    | `/api/v1/users`                         | ogni utente registrato     |
 *
 * Segreti dell'istanza (ticket 208): `GET/PUT/DELETE /api/v1/instances/:id/secrets(/:key)`,
 * **solo il titolare**. Il server dice *quali* chiavi sono configurate e *quando* sono state
 * scritte: il valore non esce mai, né in lettura né dopo la scrittura.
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

/** Un membro dell'istanza: chi c'è, con che ruolo (ticket 176). */
export interface InstanceMemberDto {
  userId: string;
  name: string;
  email: string;
  role: "owner" | "member";
}

/** Un utente registrato sul server: il minimo per scegliere chi aggiungere. */
export interface UserSummaryDto {
  id: string;
  name: string;
  email: string;
}

/**
 * Un segreto **dichiarato** dal plugin dell'istanza (ticket 208): la chiave, l'etichetta per
 * il pannello, se è configurato e quando è stato scritto l'ultima volta. Mai il valore.
 */
export interface InstanceSecretDto {
  key: string;
  label: string;
  set: boolean;
  updatedAt: string | null;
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

/** `PATCH /api/v1/instances/:id` — rinomina e/o passa il titolo (solo il titolare). */
export async function patchInstance(
  id: string,
  patch: { name?: string; ownerId?: string },
): Promise<InstanceDto> {
  const res = await fetch(`/api/v1/instances/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  return (await res.json()) as InstanceDto;
}

/** `DELETE /api/v1/instances/:id` — solo il titolare (cascata su membri, agenti, chat). */
export async function deleteInstance(id: string): Promise<void> {
  const res = await fetch(`/api/v1/instances/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
}

/** `GET /api/v1/instances/:id/members` — ogni membro dell'istanza. */
export async function fetchInstanceMembers(
  id: string,
): Promise<InstanceMemberDto[]> {
  const res = await fetch(`/api/v1/instances/${encodeURIComponent(id)}/members`, {
    credentials: "include",
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    members?: InstanceMemberDto[];
  } | null;
  return Array.isArray(body?.members) ? body.members : [];
}

/** `POST /api/v1/instances/:id/members` — aggiunge un utente già registrato. */
export async function addInstanceMember(
  id: string,
  userId: string,
): Promise<InstanceMemberDto> {
  const res = await fetch(`/api/v1/instances/${encodeURIComponent(id)}/members`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ userId }),
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    member?: InstanceMemberDto;
  } | null;
  if (!body?.member) {
    throw new InstancesApiError(res.status, "Risposta senza membro");
  }
  return body.member;
}

/** `DELETE /api/v1/instances/:id/members/:userId` — il titolare non si toglie. */
export async function removeInstanceMember(
  id: string,
  userId: string,
): Promise<void> {
  const res = await fetch(
    `/api/v1/instances/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`,
    { method: "DELETE", credentials: "include" },
  );
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
}

/** `POST /api/v1/instances/:id/agents` — aggiunge una definizione dell'app all'istanza. */
export async function addInstanceAgent(
  id: string,
  agentId: string,
): Promise<InstanceAgentDto[]> {
  const res = await fetch(`/api/v1/instances/${encodeURIComponent(id)}/agents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ agentId }),
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    agents?: InstanceAgentDto[];
  } | null;
  return Array.isArray(body?.agents) ? body.agents : [];
}

/** `DELETE /api/v1/instances/:id/agents/:agentId` — minimo un agente. */
export async function removeInstanceAgent(
  id: string,
  agentId: string,
): Promise<InstanceAgentDto[]> {
  const res = await fetch(
    `/api/v1/instances/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}`,
    { method: "DELETE", credentials: "include" },
  );
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    agents?: InstanceAgentDto[];
  } | null;
  return Array.isArray(body?.agents) ? body.agents : [];
}

/** `GET /api/v1/users` — ogni utente registrato (id, name, email). */
export async function fetchUsers(): Promise<UserSummaryDto[]> {
  const res = await fetch("/api/v1/users", { credentials: "include" });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    users?: UserSummaryDto[];
  } | null;
  return Array.isArray(body?.users) ? body.users : [];
}

/** `GET /api/v1/instances/:id/secrets` — solo il titolare: chiavi dichiarate, mai i valori. */
export async function fetchInstanceSecrets(
  id: string,
): Promise<InstanceSecretDto[]> {
  const res = await fetch(`/api/v1/instances/${encodeURIComponent(id)}/secrets`, {
    credentials: "include",
  });
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    secrets?: InstanceSecretDto[];
  } | null;
  return Array.isArray(body?.secrets) ? body.secrets : [];
}

/** `PUT /api/v1/instances/:id/secrets/:key` — scrive (o sovrascrive) il valore. */
export async function putInstanceSecret(
  id: string,
  key: string,
  value: string,
): Promise<InstanceSecretDto> {
  const res = await fetch(
    `/api/v1/instances/${encodeURIComponent(id)}/secrets/${encodeURIComponent(key)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ value }),
    },
  );
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    secret?: InstanceSecretDto;
  } | null;
  if (!body?.secret) {
    throw new InstancesApiError(res.status, "Risposta senza segreto");
  }
  return body.secret;
}

/** `DELETE /api/v1/instances/:id/secrets/:key` — azzera il segreto. */
export async function deleteInstanceSecret(
  id: string,
  key: string,
): Promise<InstanceSecretDto> {
  const res = await fetch(
    `/api/v1/instances/${encodeURIComponent(id)}/secrets/${encodeURIComponent(key)}`,
    { method: "DELETE", credentials: "include" },
  );
  if (!res.ok) throw await erroreDa(res, `Errore ${res.status}`);
  const body = (await res.json().catch(() => null)) as {
    secret?: InstanceSecretDto;
  } | null;
  return (
    body?.secret ?? { key, label: key, set: false, updatedAt: null }
  );
}
