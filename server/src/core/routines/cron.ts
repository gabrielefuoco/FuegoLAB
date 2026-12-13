/**
 * Il cron delle routine (ticket 153), letto **in casa**: cinque campi
 * `minuto ora giorno-del-mese mese giorno-della-settimana`, con `*`, `a`, `a-b`,
 * `a-b/n`, `*\/n` e le liste con la virgola.
 *
 * Perché non una dipendenza: il ticket dice esplicitamente di no, e la superficie che ci
 * serve è questa. Quello che **non** c'è, e va detto invece di fingere:
 *
 * - niente nomi (`MON`, `JAN`) e niente macro (`@daily`): un errore esplicito è meglio di
 *   una tabella di alias da mantenere;
 * - niente secondi e niente anni: la granularità è il minuto, come il tick dello scheduler;
 * - la ricerca della prossima occorrenza si ferma a `MAX_SCAN_DAYS` giorni (45): un cron
 *   che non capita in 45 giorni (es. `0 0 29 2 *`) risponde `null` invece di scandire anni.
 *
 * Il **fuso** è obbligatorio e non è un dettaglio: un cron senza fuso sbaglia di un'ora due
 * volte l'anno. La conversione la fa `Intl` (`timeZone`), non una tabella di offset scritta
 * a mano, quindi il cambio di ora legale è gestito da chi lo conosce davvero: un'ora locale
 * che non esiste non matcha mai, e un'ora che esiste due volte matcha due volte.
 */

export interface CronSpec {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  /** In cron, se **entrambi** giorno-del-mese e giorno-della-settimana sono ristretti,
   *  l'occorrenza vale se matcha **uno dei due** (semantica Vixie). */
  domRestricted: boolean;
  dowRestricted: boolean;
  expression: string;
}

export type ParseCronResult =
  | { ok: true; spec: CronSpec }
  | { ok: false; error: string };

/** Oltre questo orizzonte la ricerca si ferma (45 giorni, in minuti). */
export const MAX_SCAN_DAYS = 45;

const FIELD_BOUNDS: Array<{ name: string; min: number; max: number }> = [
  { name: "minuto", min: 0, max: 59 },
  { name: "ora", min: 0, max: 23 },
  { name: "giorno del mese", min: 1, max: 31 },
  { name: "mese", min: 1, max: 12 },
  { name: "giorno della settimana", min: 0, max: 7 },
];

function parseField(
  raw: string,
  bounds: { name: string; min: number; max: number },
): { ok: true; values: Set<number>; wildcard: boolean } | { ok: false; error: string } {
  const values = new Set<number>();
  let wildcard = false;

  for (const part of raw.split(",")) {
    const chunk = part.trim();
    if (!chunk) {
      return { ok: false, error: `campo ${bounds.name} vuoto` };
    }

    const [rangePart, stepPart] = chunk.split("/");
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart) || Number(stepPart) === 0) {
        return { ok: false, error: `passo non valido "${stepPart}" nel campo ${bounds.name}` };
      }
      step = Number(stepPart);
    }

    let from: number;
    let to: number;
    if (rangePart === "*") {
      from = bounds.min;
      to = bounds.max;
      if (stepPart === undefined) wildcard = true;
    } else if (/^\d+$/.test(rangePart!)) {
      from = Number(rangePart);
      to = from;
    } else if (/^\d+-\d+$/.test(rangePart!)) {
      const [a, b] = rangePart!.split("-").map(Number);
      from = a!;
      to = b!;
    } else {
      return {
        ok: false,
        error: `valore non valido "${rangePart}" nel campo ${bounds.name}`,
      };
    }

    if (from < bounds.min || to > bounds.max || from > to) {
      return {
        ok: false,
        error: `fuori intervallo ${bounds.min}-${bounds.max}: "${chunk}" nel campo ${bounds.name}`,
      };
    }

    for (let value = from; value <= to; value += step) {
      values.add(value);
    }
  }

  return { ok: true, values, wildcard };
}

export function parseCron(expression: string): ParseCronResult {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    return {
      ok: false,
      error: `servono cinque campi (minuto ora giorno mese giorno-settimana), trovati ${fields.length}`,
    };
  }

  const parsed = [] as Array<{ values: Set<number>; wildcard: boolean }>;
  for (let i = 0; i < 5; i += 1) {
    const result = parseField(fields[i]!, FIELD_BOUNDS[i]!);
    if (!result.ok) return result;
    parsed.push({ values: result.values, wildcard: result.wildcard });
  }

  const daysOfWeek = new Set<number>();
  for (const day of parsed[4]!.values) {
    // 7 è domenica come 0: due modi per dire la stessa cosa.
    daysOfWeek.add(day % 7);
  }

  return {
    ok: true,
    spec: {
      minutes: parsed[0]!.values,
      hours: parsed[1]!.values,
      daysOfMonth: parsed[2]!.values,
      months: parsed[3]!.values,
      daysOfWeek,
      domRestricted: !parsed[2]!.wildcard,
      dowRestricted: !parsed[4]!.wildcard,
      expression: expression.trim(),
    },
  };
}

const WEEKDAYS: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
  });
  formatterCache.set(timeZone, formatter);
  return formatter;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

export interface LocalParts {
  minute: number;
  hour: number;
  day: number;
  month: number;
  weekday: number;
}

/** Le parti di orologio **locali** di un istante, nel fuso chiesto. */
export function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "";

  return {
    minute: Number(get("minute")),
    hour: Number(get("hour")),
    day: Number(get("day")),
    month: Number(get("month")),
    weekday: WEEKDAYS[get("weekday")] ?? 0,
  };
}

/** `true` se l'istante (al minuto, nel fuso) soddisfa lo schedule. */
export function matchesCron(spec: CronSpec, instant: Date, timeZone: string): boolean {
  const local = localParts(instant, timeZone);
  if (!spec.minutes.has(local.minute)) return false;
  if (!spec.hours.has(local.hour)) return false;
  if (!spec.months.has(local.month)) return false;

  const dom = spec.daysOfMonth.has(local.day);
  const dow = spec.daysOfWeek.has(local.weekday);

  // Cron classico: se entrambi i campi-giorno sono ristretti vale l'OR. Se solo uno lo è,
  // vale quello. (Il caso "nessuno dei due" è `* *`, che matcha sempre.)
  if (spec.domRestricted && spec.dowRestricted) return dom || dow;
  if (spec.domRestricted) return dom;
  if (spec.dowRestricted) return dow;
  return true;
}

/**
 * La prima occorrenza **strettamente dopo** `after`, al minuto. `null` se non capita entro
 * `maxDays`: meglio dire "non lo so" che bloccare il tick per anni.
 */
export function nextOccurrence(
  spec: CronSpec,
  after: Date,
  timeZone: string,
  maxDays = MAX_SCAN_DAYS,
): Date | null {
  const start = new Date(after.getTime());
  start.setUTCSeconds(0, 0);
  let cursor = start.getTime() + 60_000;
  const limit = start.getTime() + maxDays * 24 * 60 * 60_000;

  while (cursor <= limit) {
    const candidate = new Date(cursor);
    if (matchesCron(spec, candidate, timeZone)) return candidate;
    cursor += 60_000;
  }

  return null;
}

/** Comodità: parse + next in un colpo, con l'errore già leggibile. */
export function nextOccurrenceFor(
  expression: string,
  timeZone: string,
  after: Date = new Date(),
): { ok: true; at: Date | null } | { ok: false; error: string } {
  const parsed = parseCron(expression);
  if (!parsed.ok) return parsed;
  if (!isValidTimeZone(timeZone)) {
    return { ok: false, error: `fuso orario sconosciuto: "${timeZone}"` };
  }
  return { ok: true, at: nextOccurrence(parsed.spec, after, timeZone) };
}
