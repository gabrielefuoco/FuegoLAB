import { t } from "@/core/i18n/strings.it";
import type { FilmExploreTipo, YacaProfileTipo } from "./api";

/**
 * Formatta un timestamp ISO in data e ora italiane compatte.
 * Restituisce `fallback` se il valore manca e la stringa originale se non è una data valida.
 */
export function formatItalianDateTime(
  iso: string | null,
  fallback = "",
): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("it-IT", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return date.toLocaleString("it-IT");
  }
}

/** Etichetta italiana del tipo profilo YACA (`generale|anime|bambini`). */
export function yacaProfileTypeLabel(tipo: YacaProfileTipo): string {
  if (tipo === "anime") return t("film.profileTypeAnime");
  if (tipo === "bambini") return t("film.profileTypeBambini");
  return t("film.profileTypeGenerale");
}

/** Variante opzionale per payload HITL in cui il tipo può mancare. */
export function optionalYacaProfileTypeLabel(
  tipo?: YacaProfileTipo,
): string | null {
  if (!tipo) return null;
  return yacaProfileTypeLabel(tipo);
}

/** Tono del badge tipo profilo/catalogo (evidenzia `anime` e, in Esplora, `bambini`). */
export function yacaTypeTone(
  tipo: YacaProfileTipo | FilmExploreTipo,
): "accent" | "neutral" {
  if (tipo === "anime" || tipo === "bambini") return "accent";
  return "neutral";
}
