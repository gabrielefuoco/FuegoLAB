import { useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Route } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import type { TripDay, TripStage } from "../../types";
import {
  dayRouteLinkForStages,
  fitPoints,
  routeLines,
  stageMapLink,
  stagesWithoutCoordinates,
  visibleMarkers,
  type MapMarker,
} from "../mapUtils";
import { descriptionPreview, stageAddresses } from "../tripUtils";

export interface LeafletLikeMap {
  setView(center: [number, number], zoom: number): unknown;
  fitBounds(
    bounds: unknown,
    options?: { padding?: [number, number] },
  ): unknown;
  remove(): unknown;
}

export interface LeafletLikeLayerGroup {
  addTo(map: LeafletLikeMap): LeafletLikeLayerGroup;
  clearLayers(): unknown;
  remove(): unknown;
}

export interface LeafletLikeMarker {
  bindPopup(content: HTMLElement | string): LeafletLikeMarker;
  addTo(target: LeafletLikeLayerGroup | LeafletLikeMap): unknown;
}

export interface LeafletLikePolyline {
  addTo(target: LeafletLikeLayerGroup | LeafletLikeMap): unknown;
}

export interface LeafletLikeTileLayer {
  addTo(map: LeafletLikeMap): unknown;
}

/** Sottoinsieme minimo dell'API Leaflet usato da `TripMap` (iniettabile nei test). */
export interface LeafletAdapter {
  map(
    element: HTMLElement,
    options?: {
      center?: [number, number];
      zoom?: number;
      attributionControl?: boolean;
    },
  ): LeafletLikeMap;
  tileLayer(
    urlTemplate: string,
    options?: { maxZoom?: number; attribution?: string },
  ): LeafletLikeTileLayer;
  layerGroup(): LeafletLikeLayerGroup;
  divIcon(options: {
    className?: string;
    html?: HTMLElement | string;
    iconSize?: [number, number];
    iconAnchor?: [number, number];
    popupAnchor?: [number, number];
  }): unknown;
  marker(
    latlng: [number, number],
    options?: { icon?: unknown; title?: string },
  ): LeafletLikeMarker;
  polyline(
    latlngs: Array<[number, number]>,
    options?: { color?: string; opacity?: number; weight?: number },
  ): LeafletLikePolyline;
  latLngBounds(latlngs: Array<[number, number]>): unknown;
}

export interface TripMapProps {
  /** Tutti i giorni del viaggio, già ordinati: servono al recap del viaggio. */
  days: readonly TripDay[];
  stagesByDay: Record<string, TripStage[]>;
  /** Il giorno scelto nella timeline: decide marker, giro e fit-bounds nell'ambito «giorno». */
  selectedDay: TripDay | null;
  /** Cambia il giorno scelto (tenuto nella firma pubblica per compatibilità). */
  onSelectDay?: (dayId: string) => void;
  /** Adapter Leaflet iniettabile nei test: di default il modulo `leaflet`. */
  leaflet?: LeafletAdapter;
}

const OSM_TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";
const MAP_CENTER: [number, number] = [41.9028, 12.4964];
const MAP_ZOOM = 5;
const FIT_PADDING = 48;
const FIT_SINGLE_ZOOM = 14;

/** Il bottone-marker: numero nel colore del giorno, contenuto DOM del `divIcon`. */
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
 * Il contenuto del popup Leaflet: nome, orario, indirizzo, descrizione breve e il link a
 * Google Maps. Il **voto** non c'è: non è un campo strutturato della tappa e non si inventa.
 */
function buildStagePopup(marker: MapMarker): HTMLElement {
  const { stage } = marker;
  const root = document.createElement("div");
  root.className =
    "flex max-w-64 flex-col gap-1 rounded-control bg-surface p-1 text-primary";
  root.dataset.tripPopup = stage.id;

  const heading = document.createElement("p");
  heading.className = "m-0 text-meta font-medium text-primary";
  heading.textContent = `${marker.number}. ${stage.activityTitle}`;
  root.appendChild(heading);

  const timeSlot = stage.timeSlot?.trim() ?? "";
  if (timeSlot.length > 0) {
    const time = document.createElement("p");
    time.className = "m-0 text-micro text-accent";
    time.textContent = timeSlot;
    root.appendChild(time);
  }

  const addresses = stageAddresses(stage);
  if (addresses.primary) {
    const place = document.createElement("p");
    place.className = "m-0 text-micro text-secondary";
    place.dataset.tripPopupAddress = "primary";
    place.textContent = addresses.primary;
    root.appendChild(place);
    if (addresses.secondary) {
      const secondaryPlace = document.createElement("p");
      secondaryPlace.className = "m-0 text-micro text-muted";
      secondaryPlace.dataset.tripPopupAddress = "secondary";
      secondaryPlace.textContent = addresses.secondary;
      root.appendChild(secondaryPlace);
    }
  }

  if (stage.description) {
    const preview = descriptionPreview(stage.description, 120);
    if (preview.length > 0) {
      const description = document.createElement("p");
      description.className = "m-0 text-micro text-secondary";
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
    anchor.className =
      "mt-1 inline-flex items-center gap-1 text-micro font-medium text-accent underline";
    anchor.textContent = t("trips.openInMaps");
    root.appendChild(anchor);
  }

  return root;
}

const defaultLeaflet = L as unknown as LeafletAdapter;

/**
 * La **mappa del viaggio** (ticket 250): Leaflet + tile OpenStreetMap al posto di
 * Google Maps JS (zero chiavi API). Marker numerati e colorati per giorno (`divIcon`),
 * polilinea del giorno, fit-bounds, popup con nome/orario/indirizzo/descrizione e i
 * link a Google Maps (tappa e «Percorso del giorno»).
 *
 * Le tappe senza coordinate non sono marker: restano nella timeline, segnalate come
 * «da sistemare».
 */
export function TripMap({
  days,
  stagesByDay,
  selectedDay,
  leaflet = defaultLeaflet,
}: TripMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletLikeMap | null>(null);
  const layerGroupRef = useRef<LeafletLikeLayerGroup | null>(null);

  const selectedDayId = selectedDay?.id ?? null;
  const dayStages = selectedDayId ? (stagesByDay[selectedDayId] ?? []) : [];

  const markers = useMemo(
    () => visibleMarkers("day", days, stagesByDay, selectedDayId),
    [days, stagesByDay, selectedDayId],
  );
  const lines = useMemo(
    () => routeLines("day", days, stagesByDay, selectedDayId),
    [days, stagesByDay, selectedDayId],
  );
  const fit = useMemo(
    () => fitPoints("day", days, stagesByDay, selectedDayId),
    [days, stagesByDay, selectedDayId],
  );
  const withoutCoords = useMemo(() => {
    if (!selectedDay) return 0;
    return stagesWithoutCoordinates(stagesByDay[selectedDay.id] ?? []).length;
  }, [selectedDay, stagesByDay]);

  // Recap del viaggio intero: i numeri, senza una seconda mappa.
  const tripRecap = useMemo(() => {
    const stageCount = days.reduce(
      (total, day) => total + (stagesByDay[day.id] ?? []).length,
      0,
    );
    return {
      days: days.length,
      stages: stageCount,
    };
  }, [days, stagesByDay]);

  const routeHref = selectedDay ? dayRouteLinkForStages(dayStages) : null;
  const showAnchorApprox = Boolean(
    selectedDay?.anchorApprox && selectedDay.anchorLat != null,
  );

  // 1) Inizializza la mappa Leaflet + tile OpenStreetMap una volta per contenitore/adapter.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = leaflet.map(container, {
      center: MAP_CENTER,
      zoom: MAP_ZOOM,
      attributionControl: false,
    });
    leaflet
      .tileLayer(OSM_TILE_URL, {
        maxZoom: 19,
        attribution: t("trips.mapAttribution"),
      })
      .addTo(map);
    const layerGroup = leaflet.layerGroup().addTo(map);

    mapRef.current = map;
    layerGroupRef.current = layerGroup;

    return () => {
      layerGroup.remove();
      map.remove();
      layerGroupRef.current = null;
      mapRef.current = null;
      container.replaceChildren();
    };
  }, [leaflet]);

  // 2) Marker, polilinee e fit-bounds: si ridisegnano a ogni cambio di giorno o dati.
  useEffect(() => {
    const map = mapRef.current;
    const layerGroup = layerGroupRef.current;
    if (!map || !layerGroup) return;

    layerGroup.clearLayers();

    for (const line of lines) {
      leaflet
        .polyline(
          line.points.map((point) => [point.lat, point.lng]),
          {
            color: line.color,
            opacity: 0.9,
            weight: 3,
          },
        )
        .addTo(layerGroup);
    }

    for (const entry of markers) {
      const icon = leaflet.divIcon({
        className: "",
        html: buildMarkerContent(entry),
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        popupAnchor: [0, -14],
      });
      leaflet
        .marker([entry.lat, entry.lng], {
          icon,
          title: entry.stage.activityTitle,
        })
        .bindPopup(buildStagePopup(entry))
        .addTo(layerGroup);
    }

    if (fit.length === 1) {
      const only = fit[0]!;
      map.setView([only.lat, only.lng], FIT_SINGLE_ZOOM);
    } else if (fit.length > 1) {
      const bounds = leaflet.latLngBounds(
        fit.map((point) => [point.lat, point.lng]),
      );
      map.fitBounds(bounds, { padding: [FIT_PADDING, FIT_PADDING] });
    }
  }, [leaflet, markers, lines, fit]);

  return (
    <section
      aria-label={t("trips.mapTitle")}
      data-map-slot="trips"
      data-map-scope="day"
      data-selected-day={selectedDayId ?? ""}
      className="flex min-h-64 flex-1 flex-col gap-2 rounded-panel border border-subtle bg-surface p-2"
    >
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

      <div className="relative min-h-64 flex-1 overflow-hidden rounded-panel border border-subtle bg-elevated">
        <div
          ref={containerRef}
          className="absolute inset-0 z-0"
          data-trip-map-canvas="leaflet"
        />
        {markers.length === 0 && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-surface/90 px-4 py-6 text-center">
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

      {showAnchorApprox && (
        <p className="text-micro text-warning">
          <span
            data-anchor-approx="true"
            className="inline-flex items-center rounded-badge bg-warning-soft px-1.5 py-0.5 font-medium text-warning"
          >
            {t("trips.anchorApprox")}
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-data text-muted" data-trip-recap="true">
          {t("trips.mapRecap", {
            days:
              tripRecap.days === 1
                ? t("trips.daysCountOne")
                : t("trips.daysCount", { count: tripRecap.days }),
            stages:
              tripRecap.stages === 1
                ? t("trips.dayStageCountOne")
                : t("trips.dayStageCount", { count: tripRecap.stages }),
          })}
        </p>
        <p className="ml-auto text-micro text-muted">
          <a
            href={OSM_COPYRIGHT_URL}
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
