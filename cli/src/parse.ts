import { parseArgs, type ParseArgsConfig } from "node:util";
import { usageError } from "./errors";

export function parseCommandArgs<T extends NonNullable<ParseArgsConfig["options"]>>(
  args: string[],
  options: T,
  allowPositionals = false,
) {
  try {
    return parseArgs({
      args,
      options: {
        ...options,
        json: { type: "boolean" as const },
        url: { type: "string" as const },
        // Convenzione unica delle rotte (ticket 210): nome o id dell'istanza su cui
        // operare; senza, il server usa l'istanza di default dell'app per il chiamante.
        instance: { type: "string" as const },
        help: { type: "boolean" as const, short: "h" },
      },
      allowPositionals,
      strict: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw usageError(msg);
  }
}

export function parseNumberArg(
  raw: string | undefined,
  flagName: string,
  opts: { integer?: boolean; min?: number; max?: number } = {},
): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) {
    throw usageError(`Valore mancante per ${flagName}.`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    throw usageError(`Valore numerico non valido per ${flagName}: '${raw}'.`);
  }
  if (opts.integer && !Number.isInteger(num)) {
    throw usageError(`${flagName} deve essere un numero intero: '${raw}'.`);
  }
  if (opts.min !== undefined && num < opts.min) {
    throw usageError(`${flagName} deve essere >= ${opts.min} (ricevuto ${num}).`);
  }
  if (opts.max !== undefined && num > opts.max) {
    throw usageError(`${flagName} deve essere <= ${opts.max} (ricevuto ${num}).`);
  }
  return num;
}

export function parseRequiredNumberArg(
  raw: string | undefined,
  flagName: string,
  opts: { integer?: boolean; min?: number; max?: number } = {},
): number {
  const parsed = parseNumberArg(raw, flagName, opts);
  if (parsed === undefined) {
    throw usageError(`Opzione obbligatoria mancante: ${flagName}.`);
  }
  return parsed;
}

export function parseWindowDays(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const match = /^(\d+)d?$/i.exec(raw.trim());
  if (!match) {
    throw usageError(
      `Valore non valido per --window: '${raw}' (atteso es. 28d o 28).`,
    );
  }
  const days = Number(match[1]);
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw usageError(`--window deve essere compreso tra 1 e 365 giorni.`);
  }
  return days;
}

export function parseIsoDateArg(
  raw: string | undefined,
  flagName: string,
  allowToday = false,
): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (allowToday && trimmed.toLowerCase() === "today") {
    return undefined;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw usageError(
      `Formato data non valido per ${flagName}: '${raw}' (atteso YYYY-MM-DD${allowToday ? " o today" : ""}).`,
    );
  }
  return trimmed;
}

export function assertNoExtraPositionals(
  positionals: string[],
  expectedCount = 0,
): void {
  if (positionals.length > expectedCount) {
    throw usageError(
      `Argomento posizionale inatteso: '${positionals[expectedCount]}'.`,
    );
  }
}
