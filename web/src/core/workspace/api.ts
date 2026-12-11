import type { WorkspaceEntryDto, WorkspaceListingDto } from "@personal-os/shared/workspace";

export interface WorkspaceTarget {
  appId: string;
  agentId: string;
}

function query(target: WorkspaceTarget, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    appId: target.appId,
    agentId: target.agentId,
    ...extra,
  });
  return params.toString();
}

export async function listWorkspace(
  target: WorkspaceTarget,
  path = "",
): Promise<WorkspaceListingDto> {
  const res = await fetch(`/api/workspace?${query(target, { path })}`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error(`Elenco non disponibile (${res.status})`);
  return (await res.json()) as WorkspaceListingDto;
}

export async function downloadWorkspaceFile(
  target: WorkspaceTarget,
  entry: WorkspaceEntryDto,
): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await fetch(`/api/workspace/file?${query(target, { path: entry.path })}`, {
      credentials: "include",
    });
    if (!res.ok) return { ok: false, message: `Download non riuscito (${res.status})` };
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = entry.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { ok: true };
  } catch {
    return { ok: false, message: "Rete non raggiungibile" };
  }
}

export async function uploadWorkspaceFile(
  target: WorkspaceTarget,
  file: File,
): Promise<{ ok: true; entry: WorkspaceEntryDto } | { ok: false; message: string }> {
  const body = new FormData();
  body.append("file", file);
  try {
    const res = await fetch(`/api/workspace/upload?${query(target)}`, {
      method: "POST",
      credentials: "include",
      body,
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      return {
        ok: false,
        message: payload?.error?.message ?? `Caricamento non riuscito (${res.status})`,
      };
    }
    const payload = (await res.json()) as { entry: WorkspaceEntryDto };
    return { ok: true, entry: payload.entry };
  } catch {
    return { ok: false, message: "Rete non raggiungibile" };
  }
}

export async function deleteWorkspaceEntry(
  target: WorkspaceTarget,
  entry: WorkspaceEntryDto,
): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await fetch(`/api/workspace?${query(target, { path: entry.path })}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      return {
        ok: false,
        message: payload?.error?.message ?? `Eliminazione non riuscita (${res.status})`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "Rete non raggiungibile" };
  }
}
