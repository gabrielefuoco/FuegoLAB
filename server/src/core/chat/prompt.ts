import {
  agentDirFor,
} from "../pi/paths";
import { sandboxDirFor } from "../pi/paths";
import { workspaceDirFor } from "../workspace/paths";
import {
  findSkill,
  loadAgentSkills,
  parseSkillCommand,
  skillBody,
} from "../workspace/skills";
import type { BackendAgentDefinition } from "../registry/types";

/**
 * `/skill:nome richiesta` → il corpo della skill davanti alla richiesta, così il modello la
 * applica anche quando non l'avrebbe scelta da sé. Il messaggio salvato resta quello scritto
 * dall'utente: l'espansione vale solo per il turno.
 *
 * Vive qui e non dentro `createChatRoutes` perché la stessa espansione serve al turno
 * headless dell'automazione (ticket 151): un solo comportamento, non due copie.
 */
export function resolvePromptText(
  text: string,
  agent: Pick<BackendAgentDefinition, "id" | "toolbox">,
  userId: string,
  dataDir: string | undefined,
): string {
  const parsed = parseSkillCommand(text);
  if (!parsed || !agent.toolbox?.workspace) return text;

  const workspaceDir = workspaceDirFor(userId, agent.id, dataDir);
  const { skills } = loadAgentSkills({
    workspaceDir,
    sandboxDir: sandboxDirFor(dataDir),
    agentDir: agentDirFor(dataDir),
  });
  const skill = findSkill(skills, parsed.name);
  if (!skill) return text;

  return [
    `Segui questa procedura (skill "${skill.name}").`,
    "",
    skillBody(skill),
    "",
    "---",
    parsed.request
      ? `Richiesta: ${parsed.request}`
      : "Richiesta: applica la procedura.",
  ].join("\n");
}

/** Titolo della chat dal primo messaggio (stessa regola in chat e automazione). */
export function makeChatTitle(firstPrompt: string): string {
  const cleaned = firstPrompt.replace(/\s+/g, " ").trim();
  if (!cleaned) return "Nuova chat";
  return cleaned.length > 48 ? `${cleaned.slice(0, 45)}...` : cleaned;
}
