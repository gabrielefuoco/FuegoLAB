import { MapPin } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import type { TripDay, TripStage } from "../../types";

export interface TripMapSlotProps {
  /** Il giorno selezionato nella timeline (`null` = nessun giorno). */
  selectedDay: TripDay | null;
  /** Le tappe del giorno selezionato, già ordinate: quelle che diventeranno i marker. */
  stages: readonly TripStage[];
}

/**
 * Lo **spazio riservato** alla mappa del viaggio (ticket 179).
 *
 * La mappa vera è il ticket 214 (Google Maps JS, caricato lazy, marker delle tappe e frecce
 * tra una tappa e l'altra): qui si tiene il posto, con l'altezza e il contesto che le
 * servono — il giorno selezionato e le sue tappe. Il 214 sostituisce **solo** questo
 * componente: la timeline non cambia.
 */
export function TripMapSlot({ selectedDay, stages }: TripMapSlotProps) {
  const geocoded = stages.filter(
    (stage) => typeof stage.lat === "number" && typeof stage.lng === "number",
  ).length;

  return (
    <section
      aria-label={t("trips.mapTitle")}
      className="flex min-h-64 flex-1 flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-subtle bg-surface px-4 py-8 text-center"
      data-map-slot="trips"
      data-selected-day={selectedDay?.id ?? ""}
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-pill bg-elevated text-muted">
        <MapPin className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="text-body font-medium text-primary">{t("trips.mapPlaceholder")}</p>
      <p className="max-w-xs text-meta text-secondary">{t("trips.mapPlaceholderHint")}</p>
      {selectedDay && (
        <p className="mt-1 text-micro text-muted">
          {selectedDay.title} · {t("trips.mapStagesCount", { count: stages.length })} ·{" "}
          {t("trips.mapGeocodedCount", { count: geocoded })}
        </p>
      )}
    </section>
  );
}
