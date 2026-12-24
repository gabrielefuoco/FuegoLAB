/**
 * Validazione del pin **Google Maps** contro il punto **Nominatim** (ticket 248, decisione
 * 243 del questionario posti): il pin Google si accetta solo se
 *
 * - il **nome** combacia (token, in entrambi gli script — `placeNamesMatch`) **e** almeno uno
 *   fra via/civico combacianti (`addressParts` di Nominatim) e distanza dal punto Nominatim
 *   ≤ {@link GOOGLE_MAPS_VALIDATION_MAX_METERS};
 * - oppure, se il nome **non** combacia, via + civico combaciano **e** la distanza è
 *   ≤ 200 m (il caso «Google ha un altro nome, ma l'indirizzo è quello giusto»).
 *
 * Regola ibrida + tetto di sanità (verifica sul campo a Lisbona, ticket 252): i match
 * **forti** (nome + via/civico) accettano anche quando Nominatim è impreciso, ma con un
 * punto di riferimento presente oltre **1000 m** si rifiutano comunque (a Lisbona gli
 * errori di Nominatim sono chilometrici). I match **deboli** (un solo segnale) restano
 * entro **200 m**.
 *
 * Altrimenti niente: si ritorna il motivo e il chiamante offre il solo dato Nominatim
 * (approssimativo). Mai un pin sbagliato spacciato per esatto.
 */

import { placeNamesMatch } from "./googlemaps";
import type { NominatimAddressParts } from "./nominatim";

/** Soglia di coerenza fra pin Google e punto Nominatim (decisione 243, verificata 252). */
export const GOOGLE_MAPS_VALIDATION_MAX_METERS = 200;

/** Tetto di sanità per i match forti (nome + via/civico) con punto di riferimento. */
export const GOOGLE_MAPS_SANITY_MAX_METERS = 1_000;

/** Ciò che del risultato Google Maps entra nella validazione. */
export interface GoogleMapsValidationCandidate {
  name: string;
  addressLocal: string;
  addressEn?: string | null;
  lat: number;
  lng: number;
}

export interface GoogleMapsValidationInput {
  google: GoogleMapsValidationCandidate;
  /** Nome chiesto (agy/agente): senza, il nome non si può validare. */
  wantedName?: string | null;
  /** Punto di riferimento: il geocode Nominatim, o le coordinate date dal chiamante. */
  reference?: { lat: number; lng: number } | null;
  /** Parti dell'indirizzo del punto di riferimento (`road`, `house_number`…). */
  addressParts?: NominatimAddressParts | null;
}

export interface GoogleMapsValidation {
  accepted: boolean;
  /** Perché accettato o rifiutato (leggibile anche dal modello). */
  reason: string;
  nameMatched: boolean;
  addressMatched: boolean;
  /** Distanza in metri fra pin Google e punto di riferimento, `null` se non calcolabile. */
  distanceMeters: number | null;
}

/** Parole generiche di un odonimo: non bastano da sole a dire «stessa via». */
const ROAD_STOPWORDS = new Set([
  "via",
  "viale",
  "piazza",
  "piazzale",
  "corso",
  "vicolo",
  "largo",
  "strada",
  "street",
  "road",
  "avenue",
  "square",
  "the",
  "of",
  "odos",
  "leoforos",
  "πλατεια",
  "οδος",
  "λεωφορος",
]);

/** Token normalizzati: minuscole, senza accenti (via anche il tonos greco), solo lettere/numeri. */
function tokensOf(text: string): string[] {
  if (typeof text !== "string" || !text) return [];
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean);
}

/** Haversine in metri fra due punti (WGS84). */
export function distanceMeters(
  latA: number,
  lngA: number,
  latB: number,
  lngB: number,
): number {
  const rad = Math.PI / 180;
  const dLat = (latB - latA) * rad;
  const dLng = (lngB - lngA) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(latA * rad) * Math.cos(latB * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Via + civico combacianti: il civico di Nominatim compare nell'indirizzo Google
 * (locale o EN, anche con spazio fra numero e lettera: `15 A` = `15A`), e almeno un
 * token significativo dell'odonimo di Nominatim compare pure lui. Per l'odonimo valgono
 * anche `square`, `pedestrian` e `place` (piazze e strade pedonali di OSM).
 * Nominatim senza `house_number` o senza odonimo ⇒ non si può dire che l'indirizzo combaci.
 */
function addressMatches(
  google: GoogleMapsValidationCandidate,
  parts: NominatimAddressParts,
): boolean {
  const read = (key: string): string =>
    typeof parts[key] === "string" ? parts[key]!.trim() : "";
  const road =
    read("road") || read("square") || read("pedestrian") || read("place");
  const houseNumber = read("house_number");
  if (!road || !houseNumber) return false;

  const googleTokens = [
    ...tokensOf(google.addressLocal ?? ""),
    ...tokensOf(google.addressEn ?? ""),
  ];
  if (googleTokens.length === 0) return false;

  const numberTokens = tokensOf(houseNumber);
  if (numberTokens.length === 0) return false;
  if (!numberMatches(numberTokens, googleTokens)) return false;

  const roadTokens = tokensOf(road).filter(
    (token) => token.length >= 3 && !ROAD_STOPWORDS.has(token),
  );
  if (roadTokens.length === 0) return false;
  return roadTokens.some((token) => googleTokens.includes(token));
}

/**
 * Il civico combacia per token oppure per forma compatta (`15 A` ↔ `15A`): si confronta
 * la concatenazione dei token di `numberTokens` con una sequenza contigua di token Google.
 */
function numberMatches(numberTokens: string[], googleTokens: string[]): boolean {
  if (numberTokens.every((token) => googleTokens.includes(token))) return true;
  const compact = numberTokens.join("");
  if (!compact) return false;
  for (let start = 0; start < googleTokens.length; start += 1) {
    let accumulator = "";
    for (let end = start; end < googleTokens.length; end += 1) {
      accumulator += googleTokens[end]!;
      if (accumulator === compact) return true;
      if (!compact.startsWith(accumulator)) break;
    }
  }
  return false;
}

/**
 * Decide se il pin Google si accetta, e perché. Funzione **pura**: nessuna rete, nessun DB.
 */
export function validateGoogleMapsMatch(
  input: GoogleMapsValidationInput,
): GoogleMapsValidation {
  const google = input.google;
  const wanted = typeof input.wantedName === "string" ? input.wantedName.trim() : "";
  const nameMatched = wanted ? placeNamesMatch(google.name ?? "", wanted) : false;
  const addressMatched = input.addressParts
    ? addressMatches(google, input.addressParts)
    : false;
  const distance =
    input.reference &&
    Number.isFinite(input.reference.lat) &&
    Number.isFinite(input.reference.lng)
      ? distanceMeters(google.lat, google.lng, input.reference.lat, input.reference.lng)
      : null;
  const distanceOk =
    distance !== null && distance <= GOOGLE_MAPS_VALIDATION_MAX_METERS;
  const rounded = distance === null ? null : Math.round(distance);
  const max = GOOGLE_MAPS_VALIDATION_MAX_METERS;
  const sanityMax = GOOGLE_MAPS_SANITY_MAX_METERS;
  const strongMatch = nameMatched && addressMatched;
  const withinSanity = distance === null || distance <= sanityMax;

  if (strongMatch && withinSanity) {
    return {
      accepted: true,
      reason: `nome e via/civico combaciano con Nominatim${
        rounded === null ? "" : ` (pin a ${rounded} m)`
      }`,
      nameMatched,
      addressMatched,
      distanceMeters: distance,
    };
  }
  if (nameMatched && distanceOk) {
    return {
      accepted: true,
      reason: `nome combacia e il pin Google è a ${rounded} m dal punto Nominatim (≤ ${max} m)`,
      nameMatched,
      addressMatched,
      distanceMeters: distance,
    };
  }
  if (addressMatched && distanceOk) {
    return {
      accepted: true,
      reason: `nome diverso ma via/civico combaciano e il pin Google è a ${rounded} m dal punto Nominatim (≤ ${max} m)`,
      nameMatched,
      addressMatched,
      distanceMeters: distance,
    };
  }

  const problems: string[] = [];
  if (!nameMatched) {
    problems.push(
      wanted
        ? `il nome Google («${google.name}») non combacia con «${wanted}»`
        : "nessun nome chiesto, quindi il nome non si valida",
    );
  }
  if (!addressMatched) problems.push("via/civico non combaciano con Nominatim");
  if (rounded === null) {
    problems.push("distanza non calcolabile (nessun punto di riferimento)");
  } else if (strongMatch && !withinSanity) {
    problems.push(
      `pin Google a ${rounded} m dal punto Nominatim (oltre il tetto di sanità di ${sanityMax} m)`,
    );
  } else if (!distanceOk) {
    problems.push(`pin Google a ${rounded} m dal punto Nominatim (oltre i ${max} m)`);
  }
  return {
    accepted: false,
    reason: `pin Google rifiutato: ${problems.join("; ")}`,
    nameMatched,
    addressMatched,
    distanceMeters: distance,
  };
}
