import { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, Route } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, SegmentedControl, cn } from "@/core/ui";
import type { TripDay, TripStage } from "../../types";
import {
  loadGoogleMaps,
  readMapsEnv,
  type GoogleAdvancedMarker,
  type GoogleInfoWindow,
  type GoogleMap,
  type GoogleMapsApi,
  type GoogleMapsConfig,
  type GooglePolyline,
  type MapsEnv,
} from "../googleMaps";
import {
  dayColor,
  dayRouteLinkForStages,
  fitPoints,
  routeLines,
  stageMapLink,
  stagesWithoutCoordinates,
  visibleMarkers,
  type MapMarker,
  type MapScope,
} from "../mapUtils";
import { dayTabLabel, descriptionPreview } from "../tripUtils";

export interface TripMapProps {
  /** Tutti i giorni del viaggio, già ordinati: servono al filtro «tutto il viaggio» e alla legenda. */
  days: readonly TripDay[];
  stagesByDay: Record<string, TripStage[]>;
  /** Il giorno scelto nella timeline: decide marker, giro e fit-bounds nell'ambito «giorno». */
  selectedDay: TripDay | null;
  /** Cambia il giorno scelto (dalla legenda). */
  onSelectDay?: (dayId: string) => void;
  /** Iniettabili nei test: di default `import.meta.env` e il caricatore vero. */
  mapsEnv?: MapsEnv;
  loadMaps?: (config: GoogleMapsConfig) => Promise<GoogleMapsApi>;
}

const MAP_CENTER = { lat: 41.9028, lng: 12.4964 };
const MAP_ZOOM = 5;
const FIT_PADDING = 48;
const FIT_SINGLE_ZOOM = 14;

interface MapHandle {
  api: GoogleMapsApi;
  map: GoogleMap;
  infoWindow: GoogleInfoWindow;
  markers: GoogleAdvancedMarker[];
  polylines: GooglePolyline[];
}

/** Il bottone-marker: numero nel colore del giorno, contenuto DOM dell'AdvancedMarkerElement. */
function buildMarkerContent(marker: MapMarker): HTMLButtonElement {
  const pin = document.createElement("button");
  pin.type = "button";
  // `tap-target-block`: il pin resta 28px (sette pin più grandi coprirebbero la mappa) ma
  // l'area che risponde al tocco si allarga a 48px col dito.
  pin.className =
    "tap-target-block relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-2 border-white text-micro font-medium text-white shadow-soft";
  pin.style.backgroundColor = marker.color;
  pin.dataset.tripMarker = `${marker.dayId}:${marker.stage.id}`;
  pin.setAttribute(
    "aria-label",
    t("trips.mapMarkerAria", {
      number: marker.number,
      title: marker.stage.activityTitle,
    }),
  );
  pin.textContent = String(marker.number);
  return pin;
}

/**
 * Il contenuto dell'InfoWindow: nome, orario, indirizzo, descrizione breve e il link a
 * Google Maps. Il **voto** non c'è: non è un campo strutturato della tappa (la Demo Key
 * esclude gli UGC, ticket 213) e non si inventa.
 */
function buildStagePopup(marker: MapMarker): HTMLElement {
  const { stage } = marker;
  const root = document.createElement("div");
  root.className =
    "flex max-w-64 flex-col gap-1 rounded-control bg-surface p-2 text-primary";
  root.dataset.tripPopup = stage.id;

  const heading = document.createElement("p");
  heading.className = "text-meta font-medium text-primary";
  heading.textContent = `${marker.number}. ${stage.activityTitle}`;
  root.appendChild(heading);

  const timeSlot = stage.timeSlot?.trim() ?? "";
  if (timeSlot.length > 0) {
    const time = document.createElement("p");
    time.className = "text-micro text-accent";
    time.textContent = timeSlot;
    root.appendChild(time);
  }

  const address = stage.locationAddress?.trim() ?? "";
  if (address.length > 0) {
    const place = document.createElement("p");
    place.className = "text-micro text-secondary";
    place.textContent = address;
    root.appendChild(place);
  }

  if (stage.description) {
    const preview = descriptionPreview(stage.description, 120);
    if (preview.length > 0) {
      const description = document.createElement("p");
      description.className = "text-micro text-secondary";
      description.textContent = preview;
      root.appendChild(description);
    }
  }

  const link = stageMapLink(stage);
  if (link) {
    const anchor = document.createElement("a");
    anchor.href = link;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.className = "mt-1 inline-flex items-center gap-1 text-micro font-medium text-accent underline";
    anchor.textContent = t("trips.openInMaps");
    root.appendChild(anchor);
  }

  return root;
}

/**
 * La **mappa del viaggio** (ticket 214): Google Maps JavaScript API al posto dello spazio
 * riservato del 179, caricata **lazy** (lo script di Google entra solo quando questa vista
 * si apre). Marker numerati e colorati per giorno, frecce dritte tra le tappe del giorno,
 * fit-bounds su giorno o viaggio, legenda, popup con nome/indirizzo/orario e i link a
 * Google Maps (tappa e «Percorso del giorno»).
 *
 * Senza chiave o senza `mapId` la vista regge lo stesso: un placeholder chiaro dice cosa
 * manca, nessun errore e nessuno script caricato. Le tappe senza coordinate non sono
 * marker: restano nella timeline, segnalate come «da sistemare».
 */
export function TripMap({
  days,
  stagesByDay,
  selectedDay,
  onSelectDay,
  mapsEnv,
  loadMaps,
}: TripMapProps) {
  const env = useMemo(() => mapsEnv ?? readMapsEnv(), [mapsEnv]);
  const loader = loadMaps ?? loadGoogleMaps;
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const [scope, setScope] = useState<MapScope>("day");
  const [attempt, setAttempt] = useState(0);
  const [api, setApi] = useState<GoogleMapsApi | null>(null);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<MapHandle | null>(null);

  const missing: "noKey" | "noMapId" | null = !env.key
    ? "noKey"
    : !env.mapId
      ? "noMapId"
      : null;
  const key = env.key;
  const mapId = env.mapId;

  const selectedDayId = selectedDay?.id ?? null;
  const dayStages = selectedDayId ? (stagesByDay[selectedDayId] ?? []) : [];

  const markers = useMemo(
    () =>
      missing
        ? []
        : visibleMarkers(scope, days, stagesByDay, selectedDayId),
    [missing, scope, days, stagesByDay, selectedDayId],
  );
  const lines = useMemo(
    () => (missing ? [] : routeLines(scope, days, stagesByDay, selectedDayId)),
    [missing, scope, days, stagesByDay, selectedDayId],
  );
  const fit = useMemo(
    () => (missing ? [] : fitPoints(scope, days, stagesByDay, selectedDayId)),
    [missing, scope, days, stagesByDay, selectedDayId],
  );
  const withoutCoords = useMemo(() => {
    if (missing) return 0;
    const relevantDays =
      scope === "trip" ? days : selectedDay ? [selectedDay] : [];
    return relevantDays.reduce(
      (total, day) =>
        total + stagesWithoutCoordinates(stagesByDay[day.id] ?? []).length,
      0,
    );
  }, [missing, scope, days, selectedDay, stagesByDay]);

  const routeHref =
    scope === "day" && selectedDay
      ? dayRouteLinkForStages(dayStages)
      : null;

  // 1) Caricamento **lazy** dello script: parte quando la vista Mappa si monta, mai prima.
  useEffect(() => {
    if (missing || !key || !mapId) return;
    let cancelled = false;
    setFailed(false);
    setApi(null);
    loaderRef.current({ key, mapId }).then(
      (loaded) => {
        if (!cancelled) setApi(loaded);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [missing, key, mapId, attempt]);

  // 2) La mappa nasce quando l'API è pronta e il contenitore esiste.
  useEffect(() => {
    if (!api || !mapId || !containerRef.current) return;
    if (handleRef.current?.api === api) return;

    const container = containerRef.current;
    const map = new api.Map(container, {
      mapId,
      center: MAP_CENTER,
      zoom: MAP_ZOOM,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
      clickableIcons: false,
    });
    const infoWindow = new api.InfoWindow();
    handleRef.current = { api, map, infoWindow, markers: [], polylines: [] };

    return () => {
      const handle = handleRef.current;
      if (!handle) return;
      handle.infoWindow.close();
      for (const marker of handle.markers) marker.map = null;
      for (const line of handle.polylines) line.setMap(null);
      handleRef.current = null;
      // In StrictMode (solo dev) l'effetto nasce due volte: il contenitore torna pulito.
      container.replaceChildren();
    };
  }, [api, mapId]);

  // 3) Marker, frecce e fit-bounds: si ridisegnano a ogni cambio di ambito o di dati.
  useEffect(() => {
    const handle = handleRef.current;
    if (!api || !handle || handle.api !== api) return;

    handle.infoWindow.close();
    for (const marker of handle.markers) marker.map = null;
    handle.markers = [];
    for (const line of handle.polylines) line.setMap(null);
    handle.polylines = [];

    for (const entry of markers) {
      const content = buildMarkerContent(entry);
      const googleMarker = new api.marker.AdvancedMarkerElement({
        map: handle.map,
        position: { lat: entry.lat, lng: entry.lng },
        title: entry.stage.activityTitle,
        content,
      });
      content.addEventListener("click", () => {
        handle.infoWindow.setContent(buildStagePopup(entry));
        handle.infoWindow.open({ map: handle.map, anchor: googleMarker });
      });
      handle.markers.push(googleMarker);
    }

    for (const line of lines) {
      const polyline = new api.Polyline({
        map: handle.map,
        path: line.points,
        strokeColor: line.color,
        strokeOpacity: 0.9,
        strokeWeight: 3,
        geodesic: false,
        icons: [
          {
            icon: {
              path: api.SymbolPath.FORWARD_CLOSED_ARROW,
              scale: 2.5,
              strokeColor: line.color,
              fillColor: line.color,
              fillOpacity: 1,
            },
            repeat: "110px",
          },
        ],
      });
      handle.polylines.push(polyline);
    }

    if (fit.length === 1) {
      const only = fit[0]!;
      if (handle.map.setCenter && handle.map.setZoom) {
        handle.map.setCenter(only);
        handle.map.setZoom(FIT_SINGLE_ZOOM);
      } else {
        const bounds = new api.LatLngBounds();
        bounds.extend(only);
        handle.map.fitBounds(bounds, FIT_PADDING);
      }
    } else if (fit.length > 1) {
      const bounds = new api.LatLngBounds();
      for (const point of fit) bounds.extend(point);
      handle.map.fitBounds(bounds, FIT_PADDING);
    }
  }, [api, markers, lines, fit]);

  // Senza chiave (o senza mapId) nessun errore: un placeholder dice cosa manca.
  if (missing) {
    return (
      <section
        aria-label={t("trips.mapTitle")}
        data-map-slot="trips"
        data-selected-day={selectedDayId ?? ""}
        data-map-unavailable={missing}
        className="flex min-h-64 flex-1 flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-subtle bg-surface px-4 py-8 text-center"
      >
        <span className="flex h-11 w-11 items-center justify-center rounded-control bg-elevated text-muted">
          <MapPin className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-body font-medium text-primary">
          {t(
            missing === "noKey"
              ? "trips.mapMissingKey"
              : "trips.mapMissingMapId",
          )}
        </p>
        <p className="max-w-xs text-meta text-secondary">
          {t(
            missing === "noKey"
              ? "trips.mapMissingKeyHint"
              : "trips.mapMissingMapIdHint",
          )}
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label={t("trips.mapTitle")}
      data-map-slot="trips"
      data-map-scope={scope}
      data-selected-day={selectedDayId ?? ""}
      className="flex min-h-64 flex-1 flex-col gap-2 rounded-panel border border-subtle bg-surface p-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl<MapScope>
          ariaLabel={t("trips.mapScopeAria")}
          size="sm"
          semantics="toggle"
          value={scope}
          onChange={setScope}
          options={[
            { value: "day", label: t("trips.mapScopeDay") },
            { value: "trip", label: t("trips.mapScopeTrip") },
          ]}
        />
        {routeHref && (
          <a
            href={routeHref}
            target="_blank"
            rel="noopener noreferrer"
            data-map-day-route="true"
            className="tap-target ml-auto inline-flex items-center gap-1.5 text-meta text-accent hover:underline"
          >
            <Route className="h-3.5 w-3.5" aria-hidden="true" />
            {t("trips.mapDayRoute")}
          </a>
        )}
      </div>

      <div className="relative min-h-64 flex-1 overflow-hidden rounded-panel border border-subtle bg-elevated">
        <div
          ref={containerRef}
          className="absolute inset-0"
          data-trip-map-canvas="google"
        />
        {!api && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface px-4 py-6 text-center">
            {failed ? (
              <>
                <p className="text-meta font-medium text-primary">
                  {t("trips.mapLoadError")}
                </p>
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() => setAttempt((value) => value + 1)}
                >
                  {t("common.retry")}
                </Button>
              </>
            ) : (
              <p role="status" className="text-meta text-secondary">
                {t("trips.mapLoading")}
              </p>
            )}
          </div>
        )}
        {api && markers.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 bg-surface/90 px-4 py-6 text-center">
            <p className="text-meta font-medium text-primary">
              {t("trips.mapEmpty")}
            </p>
            <p className="text-micro text-secondary">
              {t("trips.mapEmptyHint")}
            </p>
          </div>
        )}
      </div>

      {withoutCoords > 0 && (
        <p className="text-micro text-warning">
          {withoutCoords === 1
            ? t("trips.mapWithoutCoordsOne")
            : t("trips.mapWithoutCoords", { count: withoutCoords })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div
          role="group"
          aria-label={t("trips.mapLegendAria")}
          className="flex flex-wrap items-center gap-1"
        >
          {days.map((day, index) => {
            const active = scope === "day" && selectedDayId === day.id;
            return (
              <button
                key={day.id}
                type="button"
                aria-pressed={active}
                data-day-legend={day.id}
                onClick={() => {
                  onSelectDay?.(day.id);
                  setScope("day");
                }}
                className={cn(
                  // `tap-target`: a riposo il bottone è alto 22px, col dito ne servono 44.
                  "tap-target inline-flex items-center gap-1.5 rounded-control px-2 py-1 text-micro transition-colors",
                  active
                    ? "bg-elevated text-primary shadow-soft"
                    : "text-secondary hover:bg-elevated hover:text-primary",
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: dayColor(index) }}
                />
                {dayTabLabel(day, index)}
              </button>
            );
          })}
        </div>
        <p className="ml-auto text-micro text-muted">
          <a
            href="https://www.google.com/maps"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            {t("trips.mapAttribution")}
          </a>
        </p>
      </div>
    </section>
  );
}
