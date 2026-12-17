import type { ArtifactContentDto, ArtifactDto } from "@fuegolab/shared/artifacts";

/**
 * Artefatti (ticket 182): il client parla solo con le rotte del core.
 *
 * Un artefatto è un **documento** del workspace dell'istanza (markdown o pagina HTML): la
 * lista porta i metadati (path, kind, titolo, data), il contenuto si chiede a parte —
 * `GET /api/artifacts/:id/content` — perché il file è la verità e la lista non deve
 * portarsi dietro il testo di ogni documento.
 */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? `Errore ${res.status}`);
  }
  return (await res.json()) as T;
}

/** Gli artefatti dell'istanza dell'app (i più recenti prima). */
export function fetchArtifacts(appId: string, instanceId: string): Promise<ArtifactDto[]> {
  const query = instanceId ? `?instance=${encodeURIComponent(instanceId)}` : "";
  return request<ArtifactDto[]>(`/api/apps/${encodeURIComponent(appId)}/artifacts${query}`);
}

/** Il documento così com'è su disco. */
export function fetchArtifactContent(id: string): Promise<ArtifactContentDto> {
  return request<ArtifactContentDto>(`/api/artifacts/${encodeURIComponent(id)}/content`);
}

export function renameArtifact(id: string, title: string): Promise<ArtifactDto> {
  return request<ArtifactDto>(`/api/artifacts/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
}

/** Toglie l'artefatto dalle viste. Il file resta nel workspace. */
export function deleteArtifact(id: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(`/api/artifacts/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
