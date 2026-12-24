/**
 * Orari del POI nel DTO Viaggi: lo scraper Google Maps salva stringhe in inglese
 * (`Monday: 9 AM–5 PM`, `Sunday: Closed`, `Open 24 hours`); il server Viaggi le converte
 * in italiano 24h (`Lunedì: 09:00–17:00`, `Domenica: Chiuso`, `Aperto 24 ore`).
 * Le righe non riconosciute passano invariate (nessun dato perso in silenzio).
 */

const WEEKDAY_IT: Record<string, string> = {
  monday: "Lunedì",
  tuesday: "Martedì",
  wednesday: "Mercoledì",
  thursday: "Giovedì",
  friday: "Venerdì",
  saturday: "Sabato",
  sunday: "Domenica",
};

const TIME_12H_RE = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i;

function to24h(raw: string): string | null {
  const match = TIME_12H_RE.exec(raw.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  if (!Number.isInteger(hour) || hour < 1 || hour > 12) return null;
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  const period = match[3]!.toUpperCase();
  if (period === "AM") {
    if (hour === 12) hour = 0;
  } else if (hour !== 12) {
    hour += 12;
  }
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function convertRange(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/\s*(?:–|—|-|\bto\b)\s*/i);
  if (parts.length === 2) {
    const from = to24h(parts[0]!);
    const to = to24h(parts[1]!);
    if (!from || !to) return null;
    return `${from}–${to}`;
  }
  return parts.length === 1 ? to24h(trimmed) : null;
}

function convertValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^closed$/i.test(trimmed)) return "Chiuso";
  if (/^open\s+24\s+hours$/i.test(trimmed)) return "Aperto 24 ore";
  const segments = trimmed
    .split(",")
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (segments.length === 0) return null;
  const converted = segments.map(convertRange);
  if (converted.some((segment) => segment === null)) return null;
  return converted.join(", ");
}

/** Converte una riga `Day: value` dall'inglese 12h all'italiano 24h; `null` se non è una riga orario. */
export function formatHourLineIt(line: string): string | null {
  const separator = line.indexOf(":");
  if (separator <= 0) return null;
  const day = WEEKDAY_IT[line.slice(0, separator).trim().toLowerCase()];
  if (!day) return null;
  const value = convertValue(line.slice(separator + 1));
  if (value === null) return null;
  return `${day}: ${value}`;
}

/** Converte l'elenco orari del POI; `null` se non c'è nulla. Le righe ignote restano invariate. */
export function formatHoursIt(hours: readonly string[] | null | undefined): string[] | null {
  if (!Array.isArray(hours)) return null;
  const out: string[] = [];
  for (const raw of hours) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    out.push(formatHourLineIt(trimmed) ?? trimmed);
  }
  return out.length > 0 ? out : null;
}
