import type { ArtifactDto, PinArtifactInput } from "@fuegolab/shared/artifacts";

/**
 * Artefatti: il client parla solo con le rotte del core.
 *
 * La pin è ottimistica di proposito? No: qui si aspetta la risposta. Fissare è un gesto
 * deliberato e raro, e una card che compare e sparisce è peggio di 200 ms di attesa.
 */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: "include", ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? `Errore ${res.status}`);
  }
  return (await res.json()) as T;
}

export function fetchArtifacts(appId: string): Promise<ArtifactDto[]> {
  return request<ArtifactDto[]>(`/api/apps/${encodeURIComponent(appId)}/artifacts`);
}

export function pinArtifact(appId: string, input: PinArtifactInput): Promise<ArtifactDto> {
  return request<ArtifactDto>(`/api/apps/${encodeURIComponent(appId)}/artifacts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function renameArtifact(id: string, title: string): Promise<ArtifactDto> {
  return request<ArtifactDto>(`/api/artifacts/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
}

export function deleteArtifact(id: string): Promise<{ ok: true }> {
  return request<{ ok: true }>(`/api/artifacts/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/**
 * Titolo dell'artefatto, ricavato dalla spec invece di chiederlo alla persona.
 *
 * Il primo `CardHeader("…")` è il titolo che il modello ha già scritto per il widget:
 * usarlo evita un campo da compilare per un gesto che deve restare a un clic.
 */
export function titleFromSpec(spec: string): string {
  const match = /CardHeader\(\s*"((?:[^"\\]|\\.)*)"/.exec(spec);
  const raw = match?.[1]?.replace(/\\"/g, '"').trim();
  if (raw) return raw.length > 120 ? `${raw.slice(0, 117)}…` : raw;
  return "Widget";
}
