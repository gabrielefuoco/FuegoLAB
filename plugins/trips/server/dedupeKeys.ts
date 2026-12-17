import { createHash } from "node:crypto";
import { buildDedupeKey } from "@core/hitl/dedupeKey";

/**
 * Chiave di deduplica del piano del Pianificatore (ticket 178), sul modello di `books`.
 *
 * L'identità di un piano `trips.itinerary` sono **le sue operazioni**: due proposte con gli
 * stessi passi nello stesso turno sono la stessa card. La `label` è testo di presentazione
 * (cambia col tono della frase, non con l'intento) e resta fuori dalla chiave.
 *
 * Le operazioni possono essere tante (una proposta di `generate_full_itinerary` arriva a
 * 120 passi): la firma si canonicalizza (chiavi ordinate, `undefined` saltati) e si
 * condensa in un hash, così la chiave resta corta e l'indice leggero.
 */

/** JSON stabile: le chiavi degli oggetti in ordine alfabetico, niente `undefined`. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((entry) => canonical(entry)).join(",")}]`;
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort()) {
    if (key === "label") continue;
    const entry = record[key];
    if (entry === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${canonical(entry)}`);
  }
  return `{${parts.join(",")}}`;
}

export function tripsItineraryDedupeKey(payload: {
  operations?: unknown;
} | null | undefined): string | null {
  const operations = payload?.operations;
  if (!Array.isArray(operations) || operations.length === 0) return null;
  const signature = canonical(operations);
  const digest = createHash("sha256").update(signature).digest("hex").slice(0, 32);
  return buildDedupeKey(["trips-plan", digest]);
}
