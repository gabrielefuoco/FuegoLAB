import {
  APP_CATEGORIES,
  resolveUi,
  toPrefixList,
  withDefaultUi,
  type PluginCapabilities,
  type PluginMeta,
  type UiLibraryId,
  type WorkspaceLayout,
} from "./plugin";

const LAYOUTS: WorkspaceLayout[] = ["focus", "split", "tabs"];
const UI_LIBRARIES: UiLibraryId[] = ["chat", "canvas", "dashboard"];
const FRAMES = ["core", "custom"] as const;
const SLUG = /^[a-z][a-z0-9-]{1,23}$/;
const BASE_PATH = /^\/[a-z][a-z0-9-]*$/;
/** Prefisso tabella: minuscole, cifre, `_` e `-` (i nomi SQL storici sono `books`, `workout_sets`). */
const TABLE_PREFIX = /^[a-z][a-z0-9_-]*$/;
/** Prefisso rotta: come `basePath`, eventualmente annidato (`/fitness/gym`). */
const ROUTE_PREFIX = /^\/[a-z][a-z0-9-]*(\/[a-z][a-z0-9-]*)*$/;
/** Nome di modello: `modello` oppure `provider/modello`, senza spazi o caratteri di controllo. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*(\/[A-Za-z0-9][A-Za-z0-9._:-]*)*$/;

/** `true` se il valore può essere un nome di modello (o `provider/modello`). */
export function isValidModelId(value: unknown): value is string {
  return typeof value === "string" && MODEL_ID.test(value);
}

/**
 * Verifica delle capability dichiarate: prefissi non vuoti, forma corretta e coerenza
 * fra `id`, `basePath` e il prefisso di rotta principale.
 */
export function validateCapabilities(
  capabilities: Partial<PluginCapabilities> | undefined,
  who: string,
  id?: string,
): string[] {
  const problems: string[] = [];

  if (!capabilities) {
    return [`capabilities ${who}: obbligatorie (tablePrefix, routePrefix)`];
  }

  const tablePrefixes = toPrefixList(capabilities.tablePrefix);
  if (tablePrefixes.length === 0) {
    problems.push(`capabilities ${who}: tablePrefix non può essere vuoto`);
  }
  for (const prefix of tablePrefixes) {
    if (!TABLE_PREFIX.test(prefix)) {
      problems.push(
        `capabilities ${who}: tablePrefix "${prefix}" non valido (minuscole, cifre, _ e -)`,
      );
    }
  }

  const routePrefixes = toPrefixList(capabilities.routePrefix);
  if (routePrefixes.length === 0) {
    problems.push(`capabilities ${who}: routePrefix non può essere vuoto`);
  }
  for (const prefix of routePrefixes) {
    if (!ROUTE_PREFIX.test(prefix)) {
      problems.push(
        `capabilities ${who}: routePrefix "${prefix}" non valido (deve iniziare con "/")`,
      );
    }
  }
  if (id && routePrefixes.length > 0 && routePrefixes[0] !== `/${id}`) {
    problems.push(
      `capabilities ${who}: il routePrefix principale deve essere "/${id}" (trovato "${routePrefixes[0]}")`,
    );
  }

  // Si valida ciò che l'autore ha **scritto**: il default del prodotto è una costante del core,
  // non può essere invalido, e pretendere un workspace per un'agente che non disegna sarebbe
  // un errore inventato.
  const ui = capabilities.ui === false ? undefined : capabilities.ui;
  if (ui) {
    if (!UI_LIBRARIES.includes(ui?.library as UiLibraryId)) {
      problems.push(
        `capabilities ${who}: ui.library deve essere una fra ${UI_LIBRARIES.join(", ")}`,
      );
    }
    if (ui?.preset !== undefined && ui.preset !== "minimal" && ui.preset !== "full") {
      problems.push(`capabilities ${who}: ui.preset deve essere "minimal" o "full"`);
    }
    if (ui?.queries !== undefined) {
      if (!Array.isArray(ui.queries)) {
        problems.push(`capabilities ${who}: ui.queries deve essere un array`);
      } else {
        for (const query of ui.queries) {
          const name = query?.name ?? "?";
          if (!query?.name || !SLUG.test(query.name)) {
            problems.push(`capabilities ${who}: ui.queries ha un nome non valido (${name})`);
          }
          if (!query?.route?.startsWith("/")) {
            problems.push(`capabilities ${who}: ui.queries[${name}].route deve iniziare con "/"`);
          }
          if (!query?.description?.trim()) {
            problems.push(`capabilities ${who}: ui.queries[${name}].description mancante`);
          }
        }
      }
    }
    if (ui?.actions !== undefined) {
      if (!Array.isArray(ui.actions)) {
        problems.push(`capabilities ${who}: ui.actions deve essere un array`);
      } else {
        for (const action of ui.actions) {
          if (typeof action !== "string" || !SLUG.test(action)) {
            problems.push(`capabilities ${who}: ui.actions contiene un nome non valido (${String(action)})`);
          }
        }
      }
    }
  }

  if (capabilities.crossReadDeps !== undefined) {
    if (!Array.isArray(capabilities.crossReadDeps)) {
      problems.push(`capabilities ${who}: crossReadDeps deve essere un elenco`);
    } else {
      for (const dep of capabilities.crossReadDeps) {
        if (typeof dep !== "string" || !SLUG.test(dep)) {
          problems.push(`capabilities ${who}: crossReadDeps contiene un id non valido (${String(dep)})`);
        } else if (dep === id) {
          problems.push(`capabilities ${who}: crossReadDeps non può contenere il plugin stesso ("${dep}")`);
        }
      }
    }
  }

  return problems;
}

/**
 * Verifica che un plugin si conformi al resto dell'app. Meglio un errore all'avvio
 * che un'app con una categoria inesistente, un id duplicato o un percorso rotto.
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
  if (plugin.defaultInstanceName !== undefined) {
    if (
      typeof plugin.defaultInstanceName !== "string" ||
      plugin.defaultInstanceName.trim().length === 0
    ) {
      problems.push(
        `defaultInstanceName ${who}: deve essere una stringa non vuota`,
      );
    } else if (plugin.defaultInstanceName.trim().length > 80) {
      problems.push(
        `defaultInstanceName ${who}: al massimo 80 caratteri`,
      );
    }
  }
  problems.push(...validateCapabilities(plugin.capabilities, who, plugin.id));
  if (
    !plugin.category ||
    !(APP_CATEGORIES as readonly string[]).includes(plugin.category)
  ) {
    problems.push(
      `category ${who}: "${plugin.category}" non valida; usa una fra ${APP_CATEGORIES.join(", ")}`,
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
      if (agent?.model !== undefined && !isValidModelId(agent.model)) {
        problems.push(
          `agents ${who}: model non valido per "${agent?.id}" (atteso "modello" o "provider/modello", senza spazi)`,
        );
      }
    }
    // La skill OpenUI si legge col tool `read`, che esiste solo con un workspace: senza,
    // il modello non potrebbe mai leggere le istruzioni che gli diamo.
    const dichiarata: unknown = plugin.capabilities?.ui;
    if (dichiarata && !plugin.agents.some((agent) => agent.workspace === true)) {
      problems.push(
        `capabilities ${who}: ui richiede almeno un agente con workspace: true (la skill si legge con \`read\`)`,
      );
    }
  }

  return problems;
}

/**
 * Dichiarazione di un plugin: restituisce l'oggetto se è conforme, altrimenti solleva
 * un errore che elenca tutto ciò che non va (non solo il primo problema).
 */
/**
 * Il manifest del client porta le capability **risolte**: se il default lo applicasse solo il
 * server, la cornice web non saprebbe che l'app ha una superficie generata.
 */
export function withResolvedCapabilities<
  T extends { capabilities?: Partial<PluginCapabilities>; agents?: readonly { workspace?: boolean }[] },
>(plugin: T): T {
  if (!plugin.capabilities) return plugin;
  const capabilities = withDefaultUi(plugin.capabilities as PluginCapabilities, {
    hasWorkspace: (plugin.agents ?? []).some((agent) => agent.workspace === true),
  });
  // Nessun cambiamento = stessa identità: chi confronta l'oggetto non deve vedere un diff.
  if (capabilities === plugin.capabilities) return plugin;
  return { ...plugin, capabilities };
}

export function definePlugin<T extends PluginMeta>(plugin: T): T {
  const problems = validatePlugin(plugin);
  if (problems.length > 0) {
    throw new Error(`Plugin non conforme:\n- ${problems.join("\n- ")}`);
  }
  return withResolvedCapabilities(plugin);
}

/** Controlla l'insieme: id e percorsi non possono collidere fra plugin diversi. */
export function validatePluginSet(plugins: Partial<PluginMeta>[]): string[] {
  const problems: string[] = [];
  const byId = new Map<string, Partial<PluginMeta>>();
  const byPath = new Map<string, Partial<PluginMeta>>();
  const tablePrefixOwner = new Map<string, string>();
  const routePrefixOwner = new Map<string, string>();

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
    const owner = plugin.id ?? "(senza id)";
    for (const prefix of toPrefixList(plugin.capabilities?.tablePrefix)) {
      const existing = tablePrefixOwner.get(prefix);
      if (existing) {
        problems.push(
          `tablePrefix duplicato fra plugin: "${prefix}" (${existing} e ${owner})`,
        );
      }
      tablePrefixOwner.set(prefix, owner);
    }
    for (const prefix of toPrefixList(plugin.capabilities?.routePrefix)) {
      const existing = routePrefixOwner.get(prefix);
      if (existing) {
        problems.push(
          `routePrefix duplicato fra plugin: "${prefix}" (${existing} e ${owner})`,
        );
      }
      routePrefixOwner.set(prefix, owner);
    }
  }

  // Le dipendenze dichiarate devono esistere: un bridge verso il vuoto è un errore di configurazione.
  for (const plugin of plugins) {
    for (const dep of plugin.capabilities?.crossReadDeps ?? []) {
      if (!byId.has(dep)) {
        problems.push(
          `capabilities "${plugin.id}": crossReadDeps cita il plugin sconosciuto "${dep}"`,
        );
      }
    }
  }

  return problems;
}
