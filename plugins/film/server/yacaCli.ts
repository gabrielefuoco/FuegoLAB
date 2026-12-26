import { Type } from "typebox";
import Value from "typebox/value";
import type { CustomToolDefinition } from "@core/registry/types";

/**
 * Dispatcher CLI server-side per il tool unico `yaca` (film-v10/01).
 *
 * Scelta progettuale:
 * - Il plugin registra un solo tool `yaca` nel modello (descrizione breve, schema minimo)
 *   invece dei 58 schemi/descrizioni storici a ogni turno.
 * - I 58 handler originali restano invariati e vengono raggiunti tramite questo registro,
 *   così comportamento, risposte YACA, cache di lettura e card HITL (`film.voti`) non cambiano.
 * - `help` e `help <comando>` sono generati direttamente dal registro e dagli schemi TypeBox,
 *   così la documentazione CLI non diverge mai dal codice.
 * - Nessuna nuova dipendenza: parsing, coercizione e validazione usano `typebox` già presente.
 */

export const YACA_TOOL_NAME = "yaca";
export const YACA_TOOL_LABEL = "Parlo con YACA...";

/**
 * Descrizione breve inviata al modello (≤ 500 caratteri): nessuna descrizione dei singoli
 * comandi viene incollata qui; il modello scopre i dettagli con `yaca help [comando]`.
 */
export const YACA_TOOL_DESCRIPTION =
  "Esegue un comando su YACA (lettura, cura, profili, voti, cataloghi, libreria e Stremio). " +
  'Passa `command` come riga di comando (es. "stato", "righe --dettagliSemi --titoliMax 10", "cerca --tipo titolo --q \\"dune\\""). ' +
  'Usa `command: "help"` per l\'elenco dei comandi e `command: "help <comando>"` per flag, tipi ed esempi. ' +
  "Per payload annidati usa `params` (precedenza: params > --json > flag).";

export const YacaToolParamsSchema = Type.Object(
  {
    command: Type.String({
      minLength: 1,
      description:
        'Riga di comando YACA (es. "stato", "help", "help righe", "cerca --tipo titolo --q \\"dune\\"").',
    }),
    params: Type.Optional(
      Type.Object(
        {},
        {
          additionalProperties: true,
          description:
            "Parametri strutturati facoltativi (ideali per payload annidati); vincono su `--json` e sui flag in `command`.",
        },
      ),
    ),
  },
  { additionalProperties: false },
);

export interface YacaToolInput {
  command: string;
  params?: Record<string, unknown>;
}

interface CommandMeta {
  group: string;
  summary: string;
  example?: string;
}

const COMMAND_GROUPS_ORDER = [
  "Lettura e diagnosi",
  "Cura e compilazione",
  "Profili",
  "Voti",
  "Cataloghi",
  "Libreria",
  "Stremio",
] as const;

/**
 * Metadati compatti per l'indice `yaca help` (1 riga per comando, raggruppati per dominio).
 * La descrizione completa e i parametri di `yaca help <comando>` arrivano invece direttamente
 * dalle voci del registro (`CustomToolDefinition`).
 */
const COMMAND_META: Record<string, CommandMeta> = {
  // Lettura e diagnosi
  stato: { group: "Lettura e diagnosi", summary: "Stato compatto del profilo attivo, righe, semi, voti e documenti." },
  semi: { group: "Lettura e diagnosi", summary: "Elenca i semi del profilo attivo con paginazione." },
  righe: { group: "Lettura e diagnosi", summary: "Righe correnti della home con titoli e dettagli semi." },
  cura: { group: "Lettura e diagnosi", summary: "Legge versione e operazioni della cura salvata." },
  spiega: { group: "Lettura e diagnosi", summary: "Spiega perché un titolo è in una riga (contributi PPR)." },
  vicini: { group: "Lettura e diagnosi", summary: "Trova titoli simili a un tmdbId nel grafo." },
  cerca: { group: "Lettura e diagnosi", summary: "Cerca titoli, generi, keyword o persone su YACA." },
  anteprima: { group: "Lettura e diagnosi", summary: "Anteprima di query YACA, cataloghi o filtri." },
  dettaglio_titolo: { group: "Lettura e diagnosi", summary: "Scheda completa di un titolo su YACA." },
  analizza_home: { group: "Lettura e diagnosi", summary: "Analizza qualità, copertura e duplicati delle righe." },

  // Cura e compilazione
  modifica_cura: { group: "Cura e compilazione", summary: "Applica un delta incrementale alla cura e compila." },
  scrivi_cura: { group: "Cura e compilazione", summary: "Riscrive l'intera cura del profilo e compila." },
  compila: { group: "Cura e compilazione", summary: "Ricompila la home senza modificare la cura." },
  segna_gusto: { group: "Cura e compilazione", summary: "Registra un segnale di gusto dell'utente (source: agent)." },
  togli_gusto: { group: "Cura e compilazione", summary: "Rimuove un segnale di gusto scritto dall'agente." },
  ignora_seme: { group: "Cura e compilazione", summary: "Esclude un seme Stremio errato dal profilo attivo." },
  togli_ignora_seme: { group: "Cura e compilazione", summary: "Ripristina un seme precedentemente ignorato." },
  override_medium_seme: { group: "Cura e compilazione", summary: "Corregge il medium di un seme risolto male." },

  // Profili
  profili: { group: "Profili", summary: "Elenca i profili-persona dell'account YACA." },
  crea_profilo: { group: "Profili", summary: "Crea un nuovo profilo-persona su YACA." },
  rinomina_profilo: { group: "Profili", summary: "Rinomina un profilo-persona esistente." },
  cambia_tipo_profilo: { group: "Profili", summary: "Cambia il tipo del profilo (generale/anime/bambini) e compila." },
  attiva_profilo: { group: "Profili", summary: "Imposta il profilo attivo dell'account." },
  elimina_profilo: { group: "Profili", summary: "Elimina un profilo-persona (non l'ultimo rimasto)." },
  duplica_profilo: { group: "Profili", summary: "Duplica un profilo YACA e opzionalmente gli addon Stremio." },

  // Voti
  visti_non_votati: { group: "Voti", summary: "Elenca i titoli visti non ancora votati del profilo." },
  proponi_voti: {
    group: "Voti",
    summary: "Apre la card HITL film.voti su semi visti o candidati espliciti.",
    example:
      `yaca proponi_voti --quanti 5 | yaca proponi_voti --candidati '["movie:438631","tv:1396"]'`,
  },

  // Cataloghi
  cataloghi: { group: "Cataloghi", summary: "Elenca i cataloghi del profilo raggruppati come Esplora." },
  valuta_cataloghi: { group: "Cataloghi", summary: "Valuta qualità e coerenza di uno o più cataloghi Esplora." },
  attiva_catalogo: { group: "Cataloghi", summary: "Attiva o disattiva cataloghi sul profilo e compila." },
  ordina_cataloghi: { group: "Cataloghi", summary: "Riordina i cataloghi attivi del profilo e compila." },
  storico_cataloghi: { group: "Cataloghi", summary: "Legge lo storico delle modifiche ai cataloghi." },
  manifest_stremio: { group: "Cataloghi", summary: "Legge il manifest Stremio compilato da YACA." },
  aggiorna_manifest_stremio: { group: "Cataloghi", summary: "Forza il refresh del manifest Stremio di YACA." },
  catalogo_manuale: { group: "Cataloghi", summary: "Elenca i cataloghi manuali (creazioni) del profilo." },
  crea_catalogo_manuale: { group: "Cataloghi", summary: "Crea un catalogo manuale con lista ordinata di titoli." },
  aggiorna_catalogo_manuale: { group: "Cataloghi", summary: "Aggiorna nome, tipo o titoli di un catalogo manuale." },
  elimina_catalogo_manuale: { group: "Cataloghi", summary: "Elimina un catalogo manuale e lo disattiva ovunque." },

  // Libreria
  libreria: { group: "Libreria", summary: "Legge la libreria/watchlist dell'account YACA." },
  aggiungi_watchlist: { group: "Libreria", summary: "Aggiunge un titolo alla watchlist YACA." },
  togli_watchlist: { group: "Libreria", summary: "Rimuove un titolo dalla watchlist YACA." },
  override_item_libreria: { group: "Libreria", summary: "Corregge la risoluzione di un item in libreria per profilo." },
  rimuovi_item_libreria: { group: "Libreria", summary: "Rimuove un item dalla libreria YACA (soft-delete)." },
  rimuovi_visti: { group: "Libreria", summary: "Anteprima (o rimozione con conferma) dei visti in libreria." },

  // Stremio
  addon_stremio: { group: "Stremio", summary: "Legge gli addon installati in Stremio e lo stato YACA." },
  aggiorna_yaca: { group: "Stremio", summary: "Installa o aggiorna l'addon YACA in Stremio." },
  libreria_stremio: { group: "Stremio", summary: "Legge la libreria Stremio alla fonte (Datastore)." },
  correggi_item_stremio: { group: "Stremio", summary: "Corregge un item nella libreria Stremio alla fonte." },
  rimuovi_item_stremio: { group: "Stremio", summary: "Rimuove un item dalla libreria Stremio." },
  ripara_libreria_stremio: { group: "Stremio", summary: "Ripara date e stati corrotti nella libreria Stremio." },
  snapshot_libreria_stremio: { group: "Stremio", summary: "Crea o elenca snapshot della libreria Stremio." },
  ripristina_libreria_stremio: { group: "Stremio", summary: "Ripristina la libreria Stremio da uno snapshot." },
  gestisci_addon_stremio: { group: "Stremio", summary: "Abilita, disabilita, riordina o rimuove addon Stremio." },
  snapshot_addon_stremio: { group: "Stremio", summary: "Crea o elenca snapshot degli addon Stremio." },
  ripristina_addon_stremio: { group: "Stremio", summary: "Ripristina gli addon Stremio da uno snapshot." },
  profili_stremio: { group: "Stremio", summary: "Legge i sotto-profili Stremio (account Supporters)." },
  addon_profilo_stremio: { group: "Stremio", summary: "Legge o modifica gli addon di un sotto-profilo Stremio." },
  collega_profilo_stremio: { group: "Stremio", summary: "Collega o sgancia un profilo YACA da un sotto-profilo Stremio." },
};

type JsonSchema = Record<string, unknown>;

interface CliErrorResult {
  status: "error";
  code: string;
  message: string;
  hint?: string;
  suggerimenti?: string[];
  dettagli?: string[];
}

function jsonTextResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    details: payload,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Converte `camelCase` in `kebab-case` così i flag accettano entrambe le convenzioni. */
function toKebabCase(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
}

/**
 * Tokenizza una riga di comando con supporto a virgolette singole, doppie e backslash.
 * Niente eval né shell esterna: parsing puramente lessicale in memoria.
 */
export function tokenizeCommandLine(
  input: string,
): { ok: true; tokens: string[] } | { ok: false; error: string } {
  const tokens: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (quote === "'") {
      // Dentro apici singoli tutto è letterale, come in POSIX sh: evita sorprese col JSON.
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === "\\") {
        const next = input[i + 1];
        if (next === undefined) {
          return { ok: false, error: "Backslash finale non valido dentro le virgolette doppie." };
        }
        if (next === '"' || next === "\\" || next === "'" || next === "$") {
          current += next;
        } else if (next === "n") {
          current += "\n";
        } else if (next === "t") {
          current += "\t";
        } else {
          current += `\\${next}`;
        }
        i += 1;
        continue;
      }
      if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }

    if (ch === "\\") {
      const next = input[i + 1];
      if (next === undefined) {
        return { ok: false, error: "Backslash finale non valido nella riga di comando." };
      }
      current += next;
      inToken = true;
      i += 1;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (quote !== null) {
    return {
      ok: false,
      error: `Virgolette ${quote === "'" ? "singole" : "doppie"} non chiuse nella riga di comando.`,
    };
  }

  if (inToken) {
    tokens.push(current);
  }

  return { ok: true, tokens };
}

function getSchemaBranches(schema: JsonSchema): JsonSchema[] {
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf.filter(isPlainObject);
  }
  if (Array.isArray(schema.oneOf)) {
    return schema.oneOf.filter(isPlainObject);
  }
  return [schema];
}

function schemaAllowsBoolean(schema: JsonSchema): boolean {
  return getSchemaBranches(schema).some((branch) => branch.type === "boolean");
}

function schemaAllowsNumeric(schema: JsonSchema): boolean {
  return getSchemaBranches(schema).some(
    (branch) => branch.type === "number" || branch.type === "integer",
  );
}

function schemaAllowsNull(schema: JsonSchema): boolean {
  return getSchemaBranches(schema).some(
    (branch) => branch.type === "null" || branch.const === null,
  );
}

function schemaAllowsStructured(schema: JsonSchema): boolean {
  return getSchemaBranches(schema).some(
    (branch) => branch.type === "array" || branch.type === "object",
  );
}

function schemaAllowsString(schema: JsonSchema): boolean {
  return getSchemaBranches(schema).some(
    (branch) => branch.type === "string" || typeof branch.const === "string",
  );
}

function describeSchemaType(schema: JsonSchema): string {
  if (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf)) {
    const branches = getSchemaBranches(schema);
    return branches.map((b) => describeSchemaType(b)).join(" | ");
  }
  if (schema.const !== undefined) {
    return JSON.stringify(schema.const);
  }
  const type = schema.type;
  if (type === "array") {
    const items = isPlainObject(schema.items) ? describeSchemaType(schema.items) : "unknown";
    return `array<${items}> (JSON)`;
  }
  if (type === "object") {
    return "object (JSON o params)";
  }
  if (typeof type === "string") {
    return type;
  }
  return "unknown";
}

function parseBooleanLiteral(raw: string): boolean | null {
  const lower = raw.trim().toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  return null;
}

/**
 * Converte il valore testuale di un flag in base allo schema TypeBox del parametro.
 * Mantiene stringa i campi testuali (anche se sembrano numeri) per evitare corruzioni silenziose.
 */
function coerceFlagValue(
  flagName: string,
  raw: string,
  schema: JsonSchema,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const branches = getSchemaBranches(schema);

  // Unioni (es. `integer | string`, `string | null`, literal union).
  if (branches.length > 1) {
    const exactStringLiteral = branches.some(
      (b) => typeof b.const === "string" && b.const === raw,
    );
    if (exactStringLiteral) {
      return { ok: true, value: raw };
    }
    if (schemaAllowsNull(schema) && raw === "null") {
      return { ok: true, value: null };
    }
    if (schemaAllowsBoolean(schema)) {
      const boolVal = parseBooleanLiteral(raw);
      if (boolVal !== null) return { ok: true, value: boolVal };
    }
    if (schemaAllowsNumeric(schema)) {
      const allowsInt = branches.some((b) => b.type === "integer");
      const allowsFloat = branches.some((b) => b.type === "number");
      if (
        (allowsFloat && /^-?\d+(?:\.\d+)?$/.test(raw.trim())) ||
        (allowsInt && /^-?\d+$/.test(raw.trim()))
      ) {
        const num = Number(raw);
        if (Number.isFinite(num)) return { ok: true, value: num };
      }
    }
    if (schemaAllowsStructured(schema)) {
      const trimmed = raw.trim();
      if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
        try {
          return { ok: true, value: JSON.parse(trimmed) };
        } catch (err) {
          return {
            ok: false,
            error: `JSON non valido per --${flagName}: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      }
    }
    if (schemaAllowsString(schema)) {
      return { ok: true, value: raw };
    }
    return { ok: true, value: raw };
  }

  const single = branches[0] ?? schema;
  if (single.const !== undefined) {
    if (typeof single.const === "string") return { ok: true, value: raw };
    if (typeof single.const === "number") {
      const num = Number(raw);
      if (!raw.trim() || !Number.isFinite(num)) {
        return { ok: false, error: `Numero non valido per --${flagName}: "${raw}".` };
      }
      return { ok: true, value: num };
    }
    if (typeof single.const === "boolean") {
      const boolVal = parseBooleanLiteral(raw);
      if (boolVal === null) {
        return { ok: false, error: `Valore booleano non valido per --${flagName}: "${raw}" (usa true o false).` };
      }
      return { ok: true, value: boolVal };
    }
    if (single.const === null && raw === "null") return { ok: true, value: null };
    return { ok: true, value: raw };
  }

  switch (single.type) {
    case "string":
      return { ok: true, value: raw };
    case "boolean": {
      const boolVal = parseBooleanLiteral(raw);
      if (boolVal === null) {
        return {
          ok: false,
          error: `Valore booleano non valido per --${flagName}: "${raw}" (usa true o false).`,
        };
      }
      return { ok: true, value: boolVal };
    }
    case "integer":
    case "number": {
      const trimmed = raw.trim();
      const num = Number(trimmed);
      if (!trimmed || !Number.isFinite(num)) {
        return { ok: false, error: `Numero non valido per --${flagName}: "${raw}".` };
      }
      if (single.type === "integer" && !Number.isInteger(num)) {
        return { ok: false, error: `Intero richiesto per --${flagName}: ricevuto "${raw}".` };
      }
      return { ok: true, value: num };
    }
    case "array":
    case "object": {
      try {
        return { ok: true, value: JSON.parse(raw) };
      } catch (err) {
        return {
          ok: false,
          error: `JSON non valido per --${flagName}: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    case "null": {
      if (raw === "null") return { ok: true, value: null };
      return { ok: false, error: `Valore null richiesto per --${flagName}: ricevuto "${raw}".` };
    }
    default:
      return { ok: true, value: raw };
  }
}

function buildFlagLookup(properties: Record<string, JsonSchema>): Map<string, string> {
  const lookup = new Map<string, string>();
  for (const key of Object.keys(properties)) {
    lookup.set(key, key);
    const kebab = toKebabCase(key);
    if (!lookup.has(kebab)) {
      lookup.set(kebab, key);
    }
  }
  return lookup;
}

function formatValidationErrors(schema: JsonSchema, value: unknown): string[] {
  const rawErrors = Value.Errors(schema, value) as Array<{
    instancePath?: string;
    message?: string;
  }>;
  const seen = new Set<string>();
  const formatted: string[] = [];
  for (const err of rawErrors) {
    const field = err.instancePath ? err.instancePath.replace(/^\//, "").replaceAll("/", ".") : "root";
    const line = `${field}: ${err.message ?? "valore non valido"}`;
    if (seen.has(line)) continue;
    seen.add(line);
    formatted.push(line);
    if (formatted.length >= 5) break;
  }
  return formatted;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = prev[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + cost);
      diag = temp;
    }
  }
  return prev[b.length]!;
}

function suggestCommands(target: string, commandNames: string[]): string[] {
  const lower = target.toLowerCase();
  return commandNames
    .map((name) => {
      const n = name.toLowerCase();
      const contains = n.includes(lower) || lower.includes(n);
      const dist = levenshtein(lower, n);
      return { name, score: contains ? dist - 10 : dist };
    })
    .filter((entry) => entry.score <= Math.max(3, Math.floor(target.length / 2)))
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map((entry) => entry.name);
}

function fallbackSummary(description: string): string {
  const firstSentence = description.split(/(?<=[.!?])\s+/)[0] ?? description;
  return firstSentence.length > 110 ? `${firstSentence.slice(0, 107)}...` : firstSentence;
}

function buildOverviewHelp(commands: CustomToolDefinition[]) {
  const gruppi: Record<string, string[]> = {};
  for (const group of COMMAND_GROUPS_ORDER) {
    gruppi[group] = [];
  }
  for (const cmd of commands) {
    const meta = COMMAND_META[cmd.name];
    const group = meta?.group ?? "Altri";
    const summary = meta?.summary ?? fallbackSummary(cmd.description);
    if (!gruppi[group]) gruppi[group] = [];
    gruppi[group]!.push(`${cmd.name}: ${summary}`);
  }
  for (const key of Object.keys(gruppi)) {
    if (gruppi[key]!.length === 0) delete gruppi[key];
  }
  return {
    status: "ok",
    uso: "yaca <comando> [--flag valore | --flag=valore] [--json '{...}']",
    precedenza: "params > --json > flag",
    helpComando: "yaca help <comando>",
    totaleComandi: commands.length,
    gruppi,
  };
}

function buildExampleValue(schema: JsonSchema): string {
  const branches = getSchemaBranches(schema);
  const first = branches[0] ?? schema;
  if (typeof first.const === "string") return first.const;
  if (first.type === "integer" || first.type === "number") return "1";
  if (first.type === "boolean") return "true";
  if (first.type === "array") return "'[]'";
  if (first.type === "object") return "'{}'";
  return '"valore"';
}

function buildCommandHelp(cmd: CustomToolDefinition) {
  const schema = isPlainObject(cmd.parameters) ? cmd.parameters : {};
  const properties = isPlainObject(schema.properties)
    ? (schema.properties as Record<string, JsonSchema>)
    : {};
  const requiredSet = new Set<string>(
    Array.isArray(schema.required) ? schema.required.filter((x): x is string => typeof x === "string") : [],
  );

  const parametri = Object.entries(properties).map(([name, propSchema]) => {
    const kebab = toKebabCase(name);
    const description =
      typeof propSchema.description === "string" ? propSchema.description : undefined;
    return {
      nome: name,
      flag: `--${name}`,
      ...(kebab !== name ? { alias: `--${kebab}` } : {}),
      tipo: describeSchemaType(propSchema),
      obbligatorio: requiredSet.has(name),
      ...(description ? { descrizione: description } : {}),
    };
  });

  const requiredEntries = Object.entries(properties).filter(([name]) => requiredSet.has(name));
  const exampleFlags = requiredEntries.map(
    ([name, propSchema]) => `--${name} ${buildExampleValue(propSchema)}`,
  );
  const hasStructured = parametri.some(
    (p) => p.tipo.includes("object") || p.tipo.includes("array"),
  );
  const esempio =
    COMMAND_META[cmd.name]?.example ??
    (exampleFlags.length
      ? `yaca ${cmd.name} ${exampleFlags.join(" ")}`
      : hasStructured
        ? `yaca ${cmd.name} --json '{...}' (oppure usa il campo params)`
        : `yaca ${cmd.name}`);

  return {
    status: "ok",
    comando: cmd.name,
    label: cmd.label,
    sommario: COMMAND_META[cmd.name]?.summary ?? fallbackSummary(cmd.description),
    descrizione: cmd.description,
    esempio,
    precedenza: "params > --json > flag",
    parametri,
  };
}

export type ParsedYacaInvocation =
  | { kind: "help" }
  | { kind: "help_command"; command: CustomToolDefinition }
  | { kind: "exec"; command: CustomToolDefinition; params: Record<string, unknown> }
  | { kind: "error"; error: CliErrorResult };

/**
 * Analizza `command` + `params` rispetto al registro comandi e valida i parametri con TypeBox.
 * Precedenza esplicita: `params` > `--json` > flag da riga di comando.
 */
export function parseYacaCommandLine(
  input: YacaToolInput,
  byName: ReadonlyMap<string, CustomToolDefinition>,
): ParsedYacaInvocation {
  const commandNames = [...byName.keys()];
  const rawCommand = typeof input.command === "string" ? input.command.trim() : "";

  if (!rawCommand) {
    return { kind: "help" };
  }

  if (input.params !== undefined && !isPlainObject(input.params)) {
    return {
      kind: "error",
      error: {
        status: "error",
        code: "invalid_params",
        message: "Il campo `params` deve essere un oggetto JSON.",
        hint: "Passa un oggetto `{ chiave: valore }` oppure rimuovi `params`.",
      },
    };
  }

  const tokenized = tokenizeCommandLine(rawCommand);
  if (!tokenized.ok) {
    return {
      kind: "error",
      error: {
        status: "error",
        code: "invalid_params",
        message: tokenized.error,
        hint: "Controlla virgolette e backslash. Usa `yaca help` per la sintassi.",
      },
    };
  }

  const [head, ...rest] = tokenized.tokens;
  if (!head || head === "help" || head === "--help" || head === "-h") {
    const targetName = head === "help" ? rest[0] : undefined;
    if (!targetName) {
      return { kind: "help" };
    }
    const target = byName.get(targetName);
    if (!target) {
      const suggerimenti = suggestCommands(targetName, commandNames);
      return {
        kind: "error",
        error: {
          status: "error",
          code: "comando_sconosciuto",
          message: `Comando sconosciuto: "${targetName}".`,
          ...(suggerimenti.length ? { suggerimenti } : {}),
          hint: suggerimenti.length
            ? `Forse intendevi: ${suggerimenti.join(", ")}. Usa \`yaca help\` per l'elenco completo.`
            : "Usa `yaca help` per l'elenco completo dei comandi.",
        },
      };
    }
    return { kind: "help_command", command: target };
  }

  const cmd = byName.get(head);
  if (!cmd) {
    const suggerimenti = suggestCommands(head, commandNames);
    return {
      kind: "error",
      error: {
        status: "error",
        code: "comando_sconosciuto",
        message: `Comando sconosciuto: "${head}".`,
        ...(suggerimenti.length ? { suggerimenti } : {}),
        hint: suggerimenti.length
          ? `Forse intendevi: ${suggerimenti.join(", ")}. Usa \`yaca help\` per l'elenco completo.`
          : "Usa `yaca help` per l'elenco completo dei comandi.",
      },
    };
  }

  if (rest.includes("--help") || rest.includes("-h")) {
    return { kind: "help_command", command: cmd };
  }

  const schema = isPlainObject(cmd.parameters) ? cmd.parameters : {};
  const properties = isPlainObject(schema.properties)
    ? (schema.properties as Record<string, JsonSchema>)
    : {};
  const flagLookup = buildFlagLookup(properties);
  const validFlags = Object.keys(properties).map((k) => `--${k}`);

  const flagParams: Record<string, unknown> = {};
  let jsonParams: Record<string, unknown> = {};

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]!;
    if (!token.startsWith("--")) {
      return {
        kind: "error",
        error: {
          status: "error",
          code: "invalid_params",
          message: `Argomento posizionale inatteso "${token}" per il comando "${cmd.name}".`,
          hint: validFlags.length
            ? `Usa \`--flag valore\` (${validFlags.join(", ")}) oppure \`yaca help ${cmd.name}\`.`
            : `Il comando \`${cmd.name}\` non accetta argomenti. Vedi \`yaca help ${cmd.name}\`.`,
        },
      };
    }

    const eqIndex = token.indexOf("=");
    const rawFlagName = eqIndex >= 0 ? token.slice(2, eqIndex) : token.slice(2);
    const hasInlineValue = eqIndex >= 0;
    const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

    if (!rawFlagName) {
      return {
        kind: "error",
        error: {
          status: "error",
          code: "invalid_params",
          message: `Flag vuoto non valido per il comando "${cmd.name}".`,
          hint: `Usa \`yaca help ${cmd.name}\` per vedere i flag validi.`,
        },
      };
    }

    if (rawFlagName === "json") {
      let jsonText: string | undefined;
      if (hasInlineValue) {
        jsonText = inlineValue;
      } else {
        const next = rest[i + 1];
        if (next === undefined) {
          return {
            kind: "error",
            error: {
              status: "error",
              code: "invalid_params",
              message: "Valore JSON mancante dopo `--json`.",
              hint: `Usa \`--json '{"chiave":"valore"}'\` oppure passa il campo \`params\`.`,
            },
          };
        }
        jsonText = next;
        i += 1;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(jsonText ?? "");
      } catch (err) {
        return {
          kind: "error",
          error: {
            status: "error",
            code: "invalid_params",
            message: `JSON non valido in \`--json\`: ${err instanceof Error ? err.message : String(err)}`,
            hint: "Passa un oggetto JSON valido oppure usa il campo `params`.",
          },
        };
      }
      if (!isPlainObject(parsedJson)) {
        return {
          kind: "error",
          error: {
            status: "error",
            code: "invalid_params",
            message: "`--json` deve contenere un oggetto JSON (`{...}`).",
            hint: "Passa un oggetto `{ chiave: valore }` oppure usa il campo `params`.",
          },
        };
      }
      jsonParams = { ...jsonParams, ...parsedJson };
      continue;
    }

    const canonicalKey = flagLookup.get(rawFlagName);
    if (!canonicalKey) {
      return {
        kind: "error",
        error: {
          status: "error",
          code: "invalid_params",
          message: `Flag sconosciuto "--${rawFlagName}" per il comando "${cmd.name}".`,
          hint: validFlags.length
            ? `Flag validi: ${validFlags.join(", ")}. Vedi \`yaca help ${cmd.name}\`.`
            : `Il comando \`${cmd.name}\` non accetta flag. Vedi \`yaca help ${cmd.name}\`.`,
        },
      };
    }

    const propSchema = properties[canonicalKey]!;
    let rawValue: string | undefined;

    if (hasInlineValue) {
      rawValue = inlineValue;
    } else if (schemaAllowsBoolean(propSchema)) {
      const next = rest[i + 1];
      if (next === undefined || next.startsWith("--")) {
        flagParams[canonicalKey] = true;
        continue;
      }
      const maybeBool = parseBooleanLiteral(next);
      if (maybeBool !== null) {
        flagParams[canonicalKey] = maybeBool;
        i += 1;
        continue;
      }
      if (schemaAllowsString(propSchema) || schemaAllowsNumeric(propSchema)) {
        rawValue = next;
        i += 1;
      } else {
        return {
          kind: "error",
          error: {
            status: "error",
            code: "invalid_params",
            message: `Valore booleano non valido per --${rawFlagName}: "${next}" (usa true o false).`,
            hint: `Usa \`--${rawFlagName}\`, \`--${rawFlagName}=true\` oppure \`--${rawFlagName}=false\`.`,
          },
        };
      }
    } else {
      const next = rest[i + 1];
      if (next === undefined) {
        return {
          kind: "error",
          error: {
            status: "error",
            code: "invalid_params",
            message: `Valore mancante per il flag "--${rawFlagName}".`,
            hint: `Vedi \`yaca help ${cmd.name}\` per il tipo richiesto (${describeSchemaType(propSchema)}).`,
          },
        };
      }
      rawValue = next;
      i += 1;
    }

    const coerced = coerceFlagValue(rawFlagName, rawValue ?? "", propSchema);
    if (!coerced.ok) {
      return {
        kind: "error",
        error: {
          status: "error",
          code: "invalid_params",
          message: coerced.error,
          hint: `Vedi \`yaca help ${cmd.name}\` per tipi ed esempi.`,
        },
      };
    }
    flagParams[canonicalKey] = coerced.value;
  }

  // Precedenza esplicita: `params` > `--json` > singoli flag.
  const structuredParams: Record<string, unknown> = {};
  if (input.params) {
    for (const [k, v] of Object.entries(input.params)) {
      if (v !== undefined) structuredParams[k] = v;
    }
  }
  const merged: Record<string, unknown> = {
    ...flagParams,
    ...jsonParams,
    ...structuredParams,
  };

  if (!Value.Check(cmd.parameters, merged)) {
    const dettagli = formatValidationErrors(schema, merged);
    return {
      kind: "error",
      error: {
        status: "error",
        code: "invalid_params",
        message: `Parametri non validi per "${cmd.name}": ${dettagli[0] ?? "controlla i campi richiesti"}.`,
        ...(dettagli.length ? { dettagli } : {}),
        hint: `Usa \`yaca help ${cmd.name}\` per flag, tipi obbligatori ed esempi.`,
      },
    };
  }

  return { kind: "exec", command: cmd, params: merged };
}

/**
 * Costruisce l'unico tool `yaca` registrato sul modello a partire dal registro dei comandi.
 */
export function createYacaCliTool(
  commands: CustomToolDefinition[],
): CustomToolDefinition {
  const byName = new Map<string, CustomToolDefinition>(
    commands.map((cmd) => [cmd.name, cmd]),
  );

  return {
    name: YACA_TOOL_NAME,
    label: YACA_TOOL_LABEL,
    description: YACA_TOOL_DESCRIPTION,
    parameters: YacaToolParamsSchema,
    async execute(
      toolCallId: string,
      input: YacaToolInput,
      signal: AbortSignal | undefined,
      onUpdate: any,
      ctx: any,
    ) {
      const parsed = parseYacaCommandLine(input, byName);
      if (parsed.kind === "help") {
        return jsonTextResult(buildOverviewHelp(commands));
      }
      if (parsed.kind === "help_command") {
        return jsonTextResult(buildCommandHelp(parsed.command));
      }
      if (parsed.kind === "error") {
        return jsonTextResult(parsed.error);
      }
      return parsed.command.execute(toolCallId, parsed.params, signal, onUpdate, ctx);
    },
  };
}
