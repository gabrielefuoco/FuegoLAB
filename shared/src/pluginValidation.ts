import { ACCENT_COLORS } from "./apps";
import type { PluginMeta, WorkspaceLayout } from "./plugin";

const LAYOUTS: WorkspaceLayout[] = ["focus", "split", "tabs"];
const FRAMES = ["core", "custom"] as const;
const SLUG = /^[a-z][a-z0-9-]{1,23}$/;
const BASE_PATH = /^\/[a-z][a-z0-9-]*$/;

/**
 * Verifica che un plugin si conformi al resto dell'app. Meglio un errore all'avvio
 * che un'app con un accento inesistente, un id duplicato o un percorso rotto.
 *
 * Restituisce l'elenco dei problemi: vuoto = conforme.
 */
export function validatePlugin(plugin: Partial<PluginMeta>): string[] {
  const problems: string[] = [];
  const who = plugin.id ? `"${plugin.id}"` : "(senza id)";

  if (!plugin.id || !SLUG.test(plugin.id)) {
    problems.push(`id ${who}: deve essere uno slug (a-z, 0-9, -) lungo 2-24 caratteri`);
  }
  if (!plugin.name?.trim()) problems.push(`name ${who}: mancante`);
  if (!plugin.tagline?.trim()) problems.push(`tagline ${who}: mancante`);
  if (!plugin.basePath || !BASE_PATH.test(plugin.basePath)) {
    problems.push(`basePath ${who}: deve iniziare con "/" e non avere altro che a-z, 0-9, -`);
  }
  if (plugin.basePath && `/${plugin.id}` !== plugin.basePath) {
    problems.push(`basePath ${who}: deve essere "/${plugin.id}" per coerenza con le route`);
  }
  if (!plugin.accent || !ACCENT_COLORS.includes(plugin.accent as never)) {
    problems.push(
      `accent ${who}: "${plugin.accent}" non esiste; usa uno fra ${ACCENT_COLORS.join(", ")}`,
    );
  }
  if (!plugin.layout || !LAYOUTS.includes(plugin.layout)) {
    problems.push(`layout ${who}: deve essere uno fra ${LAYOUTS.join(", ")}`);
  }
  if (!plugin.frame || !FRAMES.includes(plugin.frame)) {
    problems.push(`frame ${who}: deve essere "core" o "custom"`);
  }
  if (typeof plugin.hasPanel !== "boolean") {
    problems.push(`hasPanel ${who}: obbligatorio (true/false)`);
  }
  if (!Array.isArray(plugin.agents) || plugin.agents.length === 0) {
    problems.push(`agents ${who}: serve almeno un agente`);
  } else {
    const seen = new Set<string>();
    for (const agent of plugin.agents) {
      if (!agent?.id || !SLUG.test(agent.id)) {
        problems.push(`agents ${who}: id agente non valido (${agent?.id ?? "vuoto"})`);
      } else if (seen.has(agent.id)) {
        problems.push(`agents ${who}: id agente duplicato "${agent.id}"`);
      } else {
        seen.add(agent.id);
      }
      if (!agent?.name?.trim()) problems.push(`agents ${who}: nome mancante per "${agent?.id}"`);
      if (!agent?.description?.trim()) {
        problems.push(`agents ${who}: descrizione mancante per "${agent?.id}"`);
      }
    }
  }

  return problems;
}

/**
 * Dichiarazione di un plugin: restituisce l'oggetto se è conforme, altrimenti solleva
 * un errore che elenca tutto ciò che non va (non solo il primo problema).
 */
export function definePlugin<T extends PluginMeta>(plugin: T): T {
  const problems = validatePlugin(plugin);
  if (problems.length > 0) {
    throw new Error(`Plugin non conforme:\n- ${problems.join("\n- ")}`);
  }
  return plugin;
}

/** Controlla l'insieme: id e percorsi non possono collidere fra plugin diversi. */
export function validatePluginSet(plugins: Partial<PluginMeta>[]): string[] {
  const problems: string[] = [];
  const byId = new Map<string, Partial<PluginMeta>>();
  const byPath = new Map<string, Partial<PluginMeta>>();

  for (const plugin of plugins) {
    problems.push(...validatePlugin(plugin));
    if (plugin.id) {
      const existing = byId.get(plugin.id);
      if (existing) problems.push(`id duplicato fra plugin: "${plugin.id}"`);
      byId.set(plugin.id, plugin);
    }
    if (plugin.basePath) {
      const existing = byPath.get(plugin.basePath);
      if (existing) problems.push(`basePath duplicato: "${plugin.basePath}"`);
      byPath.set(plugin.basePath, plugin);
    }
  }
  return problems;
}
