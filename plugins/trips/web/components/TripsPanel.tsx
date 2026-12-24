import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, List, Map as MapIcon } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  Chip,
  QueryRetryState,
  SegmentedControl,
  cn,
  useChangedAfterMount,
} from "@/core/ui";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import type { TripDay, TripDocument, TripStage } from "../../types";
import {
  compactDayDate,
  dayTabLabel,
  findTimeCollisions,
  isGenericDayTitle,
  resolveSelectedDayId,
  tripDateRange,
} from "../tripUtils";
import { StageCard } from "./StageCard";
import { TripMap } from "./TripMap";

export type TripsView = "timeline" | "map";

/**
 * Sfumatura ai bordi della riga dei giorni: quando i giorni sono più di quanti ne stiano
 * nella larghezza del pannello il bordo sfuma e dice «ce n'è altri di là», senza badge né
 * frecce.
 */
export function edgeMask(left: boolean, right: boolean): string | undefined {
  if (!left && !right) return undefined;
  const stops = [
    ...(left ? ["transparent 0", "#000 1.5rem"] : ["#000 0"]),
    ...(right ? ["#000 calc(100% - 1.5rem)", "transparent 100%"] : ["#000 100%"]),
  ];
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

function DayTabs({
  days,
  activeDayId,
  onSelect,
}: {
  days: readonly TripDay[];
  activeDayId: string | null;
  onSelect: (dayId: string) => void;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const update = () => {
      const right = row.scrollWidth - row.clientWidth - row.scrollLeft > 2;
      const left = row.scrollLeft > 2;
      setEdges((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
    };
    update();
    row.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => {
      row.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [days]);

  const mask = edgeMask(edges.left, edges.right);

  return (
    <div
      ref={rowRef}
      role="tablist"
      aria-label={t("trips.daysAria")}
      className="scroll-slim -mx-1 flex shrink-0 gap-2 overflow-x-auto px-1 pb-1"
      style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
    >
      {days.map((day, index) => {
        const isActive = day.id === activeDayId;
        return (
          <Chip
            key={day.id}
            role="tab"
            aria-selected={isActive}
            tone={isActive ? "accent" : "neutral"}
            onClick={() => onSelect(day.id)}
          >
            {dayTabLabel(day, index)}
          </Chip>
        );
      })}
    </div>
  );
}

export interface TripsPanelProps {
  /** Il nome del viaggio (l'istanza attiva). */
  tripName: string | null;
  days: readonly TripDay[];
  stagesByDay: Record<string, TripStage[]>;
  documentsByStage: Record<string, TripDocument[]>;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onOpenDocument: (doc: TripDocument) => void;
}

/**
 * Il contenuto del pannello **Viaggio** in sola lettura (Itinerario v2):
 * testata compatta (titolo + Timeline/Mappa + giorni/intervallo date), chip giorni con
 * accento solo sull'attivo, riga meta del giorno, card tappe e hint unico in fondo.
 */
export function TripsPanel({
  tripName,
  days,
  stagesByDay,
  documentsByStage,
  loading,
  failed,
  onRetry,
  onOpenDocument,
}: TripsPanelProps) {
  const [view, setView] = useState<TripsView>("timeline");
  const [selectedDayId, setSelectedDayId] = useState<string | null>(null);

  const activeDayId = resolveSelectedDayId(days, selectedDayId);
  const activeDay = days.find((day) => day.id === activeDayId) ?? null;
  const activeStages = activeDayId ? (stagesByDay[activeDayId] ?? []) : [];
  const collisions = useMemo(() => findTimeCollisions(activeStages), [activeStages]);
  const dateRange = useMemo(() => tripDateRange(days), [days]);
  const viewAnimated = useChangedAfterMount(view);
  const dayAnimated = useChangedAfterMount(activeDayId);

  const daysCountLabel =
    days.length === 1
      ? t("trips.daysCountOne")
      : t("trips.daysCount", { count: days.length });
  const tripMeta = dateRange ? `${daysCountLabel} · ${dateRange}` : daysCountLabel;

  const stageCountLabel =
    activeStages.length === 1
      ? t("trips.dayStageCountOne")
      : t("trips.dayStageCount", { count: activeStages.length });
  const dayDate = activeDay ? compactDayDate(activeDay) : null;
  const dayMeta = dayDate ? `${dayDate} · ${stageCountLabel}` : stageCountLabel;
  const showDayTitle = activeDay ? !isGenericDayTitle(activeDay.title) : false;
  const showAnchorApprox = Boolean(
    activeDay?.anchorApprox && activeDay.anchorLat != null,
  );

  if (loading) {
    return (
      <div className="flex flex-1 flex-col gap-2 bg-canvas p-3" aria-busy="true">
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (failed) {
    return (
      <div className="flex flex-1 flex-col justify-center bg-canvas">
        <QueryRetryState message={t("trips.loadError")} onRetry={onRetry} />
      </div>
    );
  }

  return (
    <div className="scroll-slim flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-canvas p-3">
      {/* Testata: titolo viaggio, vista Timeline/Mappa e meta su una riga */}
      <header className="flex shrink-0 flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="min-w-0 truncate text-display font-medium text-primary">
            {tripName ?? t("trips.appName")}
          </h2>
          <SegmentedControl<TripsView>
            ariaLabel={t("trips.panelLabel")}
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: "timeline", label: t("trips.tabTimeline"), icon: List },
              { value: "map", label: t("trips.tabMap"), icon: MapIcon },
            ]}
          />
        </div>
        <p className="truncate text-data text-muted">{tripMeta}</p>
      </header>

      {days.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-panel border border-dashed border-subtle px-4 py-8 text-center">
          <CalendarDays className="h-5 w-5 text-muted" aria-hidden="true" />
          <p className="text-body font-medium text-primary">{t("trips.emptyTrip")}</p>
          <p className="text-meta text-secondary">{t("trips.emptyTripHint")}</p>
        </div>
      ) : (
        <>
          <DayTabs
            days={days}
            activeDayId={activeDayId}
            onSelect={setSelectedDayId}
          />

          {view === "map" ? (
            <TripMap
              days={days}
              stagesByDay={stagesByDay}
              selectedDay={activeDay}
              onSelectDay={setSelectedDayId}
            />
          ) : activeDay ? (
            <section
              key={activeDay.id}
              className={cn(
                "flex shrink-0 flex-col gap-3",
                (viewAnimated || dayAnimated) && "motion-rise-fast",
              )}
              aria-label={activeDay.title}
            >
              <div className="flex flex-col gap-0.5">
                {showDayTitle && (
                  <h3 className="break-words text-title font-medium text-primary">
                    {activeDay.title}
                  </h3>
                )}
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-data text-muted">
                  <span className="truncate">{dayMeta}</span>
                  {showAnchorApprox && (
                    <span
                      data-anchor-approx="true"
                      className="inline-flex items-center rounded-badge bg-warning-soft px-1.5 py-0.5 text-micro font-medium text-warning"
                    >
                      {t("trips.anchorApprox")}
                    </span>
                  )}
                </p>
              </div>

              {activeStages.length === 0 ? (
                <div className="rounded-panel border border-dashed border-subtle px-4 py-6 text-center">
                  <p className="text-meta font-medium text-primary">{t("trips.dayStagesEmpty")}</p>
                  <p className="mt-1 text-micro text-secondary">
                    {t("trips.dayStagesEmptyHint")}
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col" data-trip-timeline="true">
                  {activeStages.map((stage, index) => (
                    <StageCard
                      key={stage.id}
                      stage={stage}
                      documents={documentsByStage[stage.id] ?? []}
                      colliding={collisions.has(stage.id)}
                      isLast={index === activeStages.length - 1}
                      onOpenDocument={onOpenDocument}
                    />
                  ))}
                </ul>
              )}

              <p className="pb-2 pt-2 text-center text-meta text-muted">
                {t("trips.readOnlyHintPrefix")}{" "}
                <span className="font-medium text-secondary">
                  {t("trips.readOnlyHintAction")}
                </span>
                .
              </p>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
