import type { PendingAction } from "@fuegolab/shared/hitl";
import { HitlReceiptRow } from "@/core/hitl/HitlReceiptRow";
import type { HitlCardBodyProps, HitlRendererEntry } from "@/core/hitl/types";
import { t } from "@/core/i18n/strings.it";
import type {
  TripsItineraryPayload,
  TripsItineraryResult,
  TripsOperation,
} from "../../types";

/**
 * La card HITL del Pianificatore (`trips.itinerary`, ticket 178): **una** card per tutto
 * il piano — `summary` in chiaro + l'elenco dei passi come li ha scritti l'agente
 * (`operation.label`), con un tetto per non farne un muro. Conferma/annulla li gestisce
 * `HitlCard`; qui c'è solo la resa. Dopo il commit la ricevuta dice cosa è stato fatto.
 */
export const TRIPS_ITINERARY_ACTION = "trips.itinerary";

/** Oltre questo numero di passi si mostra la coda come «…e altri N». */
const MAX_STEPS_SHOWN = 24;

function operationLabel(operation: TripsOperation): string {
  const label = typeof operation.label === "string" ? operation.label.trim() : "";
  return label || operation.op;
}

function isDestructive(operation: TripsOperation): boolean {
  return operation.op === "delete_trip_day" || operation.op === "delete_trip_stage";
}

function TripsProposalBody({
  draft,
}: HitlCardBodyProps<TripsItineraryPayload>) {
  const operations = Array.isArray(draft?.operations) ? draft.operations : [];
  const shown = operations.slice(0, MAX_STEPS_SHOWN);
  const hidden = operations.length - shown.length;
  const summary = typeof draft?.summary === "string" ? draft.summary.trim() : "";

  return (
    <div className="space-y-3">
      {summary ? (
        <p className="text-meta font-medium text-primary">{summary}</p>
      ) : null}
      {operations.length > 0 ? (
        <ul className="divide-y divide-subtle border-y border-subtle">
          {shown.map((operation, index) => (
            <li
              key={`${operation.op}-${index}`}
              className="flex items-baseline gap-2 py-1.5 text-meta"
            >
              <span
                aria-hidden
                className={
                  isDestructive(operation)
                    ? "shrink-0 text-danger"
                    : "shrink-0 text-accent"
                }
              >
                •
              </span>
              <span className="min-w-0 flex-1 text-primary">
                {operationLabel(operation)}
              </span>
            </li>
          ))}
          {hidden > 0 ? (
            <li className="py-1.5 text-micro text-muted">
              {t("trips.hitlMoreSteps", { count: hidden })}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

function TripsProposalReceipt({
  action,
}: {
  action: PendingAction<TripsItineraryPayload>;
}) {
  const payload = action.payload ?? ({} as TripsItineraryPayload);
  const result = (action.result ?? null) as TripsItineraryResult | null;
  const steps = Array.isArray(payload.operations) ? payload.operations.length : 0;
  const title =
    result?.summary?.trim() ||
    payload.summary?.trim() ||
    t("trips.hitlReceiptFallback");
  return (
    <HitlReceiptRow
      status={action.status}
      title={title}
      summary={
        steps === 1
          ? t("trips.hitlStepsCountOne")
          : t("trips.hitlStepsCount", { count: steps })
      }
      tone="accent"
    />
  );
}

/**
 * L'etichetta della card è **breve e fissa**, come negli altri plugin (un `Chip` non va a
 * capo: `whitespace-nowrap`). Il sommario del piano, che può essere lungo, sta già nel
 * corpo della card dove va a capo; ripeterlo qui lo faceva uscire dal bordo a 390px.
 */
const itineraryRenderer: HitlRendererEntry<TripsItineraryPayload> = {
  getHeader: () => ({
    label: t("trips.hitlTitle"),
    tone: "accent",
  }),
  CardBody: TripsProposalBody,
  ReceiptRow: TripsProposalReceipt,
};

export const tripsHitlRenderers: Record<string, HitlRendererEntry<any>> = {
  [TRIPS_ITINERARY_ACTION]: itineraryRenderer,
};
