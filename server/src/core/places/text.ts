/**
 * Helper condivisi di normalizzazione testuale e tokenizzazione dei nomi/indirizzi
 * dei luoghi (usati da `googlemaps.ts`, `store.ts` e `validate.ts`).
 */

import { NAME_STOPWORDS } from "./stopwords";

/**
 * Forma canonica per confronti e chiavi di lookup: NFD senza diacritici (incluso il
 * tonos greco), minuscole, soli caratteri alfanumerici Unicode separati da uno spazio.
 */
export function normalizePlaceText(text: string): string {
  if (typeof text !== "string" || !text) return "";
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Token normalizzati di un testo (parole/numeri), senza stringhe vuote.
 */
export function placeTextTokens(text: string): string[] {
  const normalized = normalizePlaceText(text);
  return normalized ? normalized.split(" ") : [];
}

/**
 * Estrae token di nome significativi in tutti gli script presenti
 * (es. `"Κόρα / Kora Bakery"`), escludendo parentesi, token < 3 caratteri e
 * `NAME_STOPWORDS`. Se il filtro svuota tutto, ritorna i token originali (≥ 3).
 */
export function placeNameTokens(name: string): string[] {
  if (typeof name !== "string" || !name) return [];
  const parts = name
    .split("/")
    .map((part) => part.replace(/\(.*?\)/g, "").trim())
    .filter(Boolean);
  const allTokens = [
    ...new Set(
      (parts.length > 0 ? parts : [name]).flatMap((part) =>
        placeTextTokens(part).filter((token) => token.length >= 3),
      ),
    ),
  ];
  const filtered = allTokens.filter((token) => !NAME_STOPWORDS.has(token));
  return filtered.length > 0 ? filtered : allTokens;
}
