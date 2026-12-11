import type { SkillDto, SkillListDto } from "@personal-os/shared/skills";
import { readErrorMessage } from "@/core/http/errorMessage";

export interface SkillsTarget {
  appId: string;
  agentId: string;
}

function query(target: SkillsTarget): string {
  return new URLSearchParams({ appId: target.appId, agentId: target.agentId }).toString();
}

export async function listSkills(target: SkillsTarget): Promise<SkillListDto> {
  const res = await fetch(`/api/skills?${query(target)}`, { credentials: "include" });
  if (!res.ok) throw new Error(`Elenco skill non disponibile (${res.status})`);
  return (await res.json()) as SkillListDto;
}

export async function saveSkill(
  target: SkillsTarget,
  name: string,
  content: string,
): Promise<{ ok: true; warnings: string[] } | { ok: false; message: string }> {
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(name)}?${query(target)}`, {
      method: "PUT",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    if (!res.ok) {
      return { ok: false, message: await readErrorMessage(res, `Salvataggio non riuscito (${res.status})`) };
    }
    const payload = (await res.json()) as { warnings?: string[] };
    return { ok: true, warnings: payload.warnings ?? [] };
  } catch {
    return { ok: false, message: "Rete non raggiungibile" };
  }
}

export async function deleteSkill(
  target: SkillsTarget,
  name: string,
): Promise<{ ok: boolean; message?: string }> {
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(name)}?${query(target)}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) {
      return { ok: false, message: await readErrorMessage(res, `Eliminazione non riuscita (${res.status})`) };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "Rete non raggiungibile" };
  }
}

export function sortSkills(skills: SkillDto[]): SkillDto[] {
  return [...skills].sort((a, b) => a.dirName.localeCompare(b.dirName, "it"));
}
