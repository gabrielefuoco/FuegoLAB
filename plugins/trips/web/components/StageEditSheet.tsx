import { useEffect, useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  FieldInput,
  FieldTextarea,
  ResponsiveSheet,
  fieldControlClass,
} from "@/core/ui";
import type { TripDay, TripStage } from "../../types";
import { searchPlaces, type PlaceSuggestion } from "../tripsApi";
import { subStepsToText, textToSubSteps } from "../tripUtils";

export interface StageFormValues {
  activityTitle: string;
  timeSlot: string;
  icon: string;
  locationAddress: string;
  description: string;
  subSteps: string[];
  dayId: string;
  /** Coordinate scelte da un suggerimento (o quelle originali, se il luogo non è cambiato). */
  lat: number | null;
  lng: number | null;
  /**
   * `true` se il luogo è stato riscritto a mano: le coordinate vecchie non valgono più e
   * il server deve geocodificare il nuovo indirizzo.
   */
  placeChanged: boolean;
}

export interface StageEditSheetProps {
  open: boolean;
  /** `null` = nuova tappa. */
  stage: TripStage | null;
  /** Il giorno in cui nasce una tappa nuova. */
  dayId: string;
  /** Il viaggio: la ricerca posti è una sua rotta (`/api/trips/places/search`). */
  instanceId: string;
  days: readonly TripDay[];
  busy: boolean;
  onClose: () => void;
  onSubmit: (values: StageFormValues) => void;
  onDelete: () => void;
}

interface FormState {
  activityTitle: string;
  timeSlot: string;
  icon: string;
  locationAddress: string;
  description: string;
  subStepsText: string;
  dayId: string;
}

const EMPTY: FormState = {
  activityTitle: "",
  timeSlot: "",
  icon: "",
  locationAddress: "",
  description: "",
  subStepsText: "",
  dayId: "",
};

/** Quanto si aspetta prima di chiedere i suggerimenti: ~400 ms, il tempo di una parola. */
const PLACE_DEBOUNCE_MS = 400;
/** Sotto due caratteri la ricerca Places non ha senso (e il server risponde 400). */
const MIN_PLACE_QUERY = 2;

interface PlaceSearchState {
  status: "idle" | "searching" | "done" | "error";
  results: PlaceSuggestion[];
}

const PLACE_SEARCH_IDLE: PlaceSearchState = { status: "idle", results: [] };

/**
 * Il foglio della tappa (ticket 179): crea o modifica titolo, orario, icona, luogo,
 * descrizione (markdown), sotto-passi (uno per riga) e **giorno** — così una tappa si
 * sposta in un altro giorno senza uscire dalla scheda. Porta `StageCreateModal` +
 * `StageEditModal` di Viaggetto sul `ResponsiveSheet` del core.
 *
 * Il campo **Luogo** ha l'autocompletamento: mentre si scrive (debounce ~400 ms, minimo 2
 * caratteri) si chiedono i suggerimenti a `/api/trips/places/search`; sceglierne uno
 * riempie il campo con l'indirizzo e porta con sé le coordinate, così la tappa compare
 * sulla mappa. Se invece si scrive e basta, il server geocodifica al salvataggio (o salva
 * senza coordinate: la tappa non si perde).
 */
export function StageEditSheet({
  open,
  stage,
  dayId,
  instanceId,
  days,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: StageEditSheetProps) {
  const [values, setValues] = useState<FormState>(EMPTY);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [placeCoords, setPlaceCoords] = useState<{
    lat: number | null;
    lng: number | null;
    dirty: boolean;
  }>({ lat: null, lng: null, dirty: false });
  const [placeSearch, setPlaceSearch] = useState<PlaceSearchState>(PLACE_SEARCH_IDLE);
  const [placeListDismissed, setPlaceListDismissed] = useState(false);
  const placeInputId = useId();
  const placeListId = useId();

  useEffect(() => {
    if (!open) return;
    setValues(
      stage
        ? {
            activityTitle: stage.activityTitle,
            timeSlot: stage.timeSlot ?? "",
            icon: stage.icon ?? "",
            locationAddress: stage.locationAddress ?? "",
            description: stage.description ?? "",
            subStepsText: subStepsToText(stage.subSteps),
            dayId: stage.dayId,
          }
        : { ...EMPTY, dayId },
    );
    setPlaceCoords({ lat: stage?.lat ?? null, lng: stage?.lng ?? null, dirty: false });
    setPlaceSearch(PLACE_SEARCH_IDLE);
    setPlaceListDismissed(false);
    setConfirmingDelete(false);
  }, [open, stage, dayId]);

  // Suggerimenti: solo mentre il luogo è stato davvero riscritto a mano.
  useEffect(() => {
    if (!open || !placeCoords.dirty || !instanceId) {
      setPlaceSearch(PLACE_SEARCH_IDLE);
      return;
    }
    const query = values.locationAddress.trim();
    if (query.length < MIN_PLACE_QUERY) {
      setPlaceSearch(PLACE_SEARCH_IDLE);
      return;
    }
    let cancelled = false;
    setPlaceSearch({ status: "searching", results: [] });
    const timer = setTimeout(() => {
      void searchPlaces(instanceId, query).then(
        (results) => {
          if (!cancelled) setPlaceSearch({ status: "done", results });
        },
        () => {
          if (!cancelled) setPlaceSearch({ status: "error", results: [] });
        },
      );
    }, PLACE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, instanceId, placeCoords.dirty, values.locationAddress]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const onPlaceChange = (text: string) => {
    set("locationAddress", text);
    // Il testo cambia: le coordinate di prima non sono più le sue.
    setPlaceCoords({ lat: null, lng: null, dirty: true });
    setPlaceListDismissed(false);
  };

  const chooseSuggestion = (suggestion: PlaceSuggestion) => {
    setValues((prev) => ({
      ...prev,
      locationAddress: suggestion.address ?? suggestion.name ?? "",
    }));
    // Coordinate esplicite: il server non rifà la ricerca e la tappa nasce sulla mappa.
    setPlaceCoords({ lat: suggestion.lat, lng: suggestion.lng, dirty: false });
    setPlaceListDismissed(false);
  };

  const placeListOpen =
    !placeListDismissed &&
    placeSearch.status === "done" &&
    placeSearch.results.length > 0;

  const canSave =
    values.activityTitle.trim().length > 0 && values.dayId.length > 0 && !busy;

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      onEscapeKeyDown={(event) => {
        // Con la lista dei suggerimenti aperta Esc chiude solo la lista: il foglio (e i
        // campi digitati) restano (QA UI g2, 2026-12-18).
        if (placeListOpen) event.preventDefault();
      }}
      title={stage ? t("trips.editStageTitle") : t("trips.createStageTitle")}
      {...(stage ? { subtitle: stage.activityTitle } : {})}
      footer={
        <div className="flex items-center gap-2">
          {stage && (
            <Button
              variant="danger"
              size="sm"
              disabled={busy}
              onClick={() => {
                if (!confirmingDelete) {
                  setConfirmingDelete(true);
                  return;
                }
                onDelete();
              }}
            >
              {confirmingDelete ? t("trips.stageDeleteConfirm") : t("trips.stageDelete")}
            </Button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              form="trip-stage-form"
              size="sm"
              disabled={!canSave}
              loading={busy}
            >
              {stage ? t("trips.stageSave") : t("trips.stageCreate")}
            </Button>
          </div>
        </div>
      }
    >
      <form
        id="trip-stage-form"
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSave) return;
          onSubmit({
            activityTitle: values.activityTitle,
            timeSlot: values.timeSlot,
            icon: values.icon,
            locationAddress: values.locationAddress,
            description: values.description,
            subSteps: textToSubSteps(values.subStepsText),
            dayId: values.dayId,
            lat: placeCoords.lat,
            lng: placeCoords.lng,
            placeChanged: placeCoords.dirty,
          });
        }}
      >
        {confirmingDelete && (
          <p className="rounded-control bg-danger-soft px-2 py-1.5 text-micro text-danger">
            {t("trips.stageDeleteHint")}
          </p>
        )}
        {/* `w-full min-w-0` sui campi: senza, un `<input>` senza larghezza tiene la sua
            larghezza intrinseca (~262px a 16px) e a 390px la seconda colonna della griglia
            usciva dal foglio. */}
        <FieldInput
          label={t("trips.stageTitle")}
          placeholder={t("trips.stageTitlePlaceholder")}
          className="w-full min-w-0"
          value={values.activityTitle}
          onChange={(event) => set("activityTitle", event.target.value)}
          autoFocus
          required
        />
        <div className="grid grid-cols-2 gap-3">
          <FieldInput
            label={t("trips.stageTime")}
            placeholder={t("trips.stageTimePlaceholder")}
            wrapperClassName="min-w-0"
            className="w-full min-w-0"
            value={values.timeSlot}
            onChange={(event) => set("timeSlot", event.target.value)}
          />
          <FieldInput
            label={t("trips.stageIcon")}
            placeholder={t("trips.stageIconPlaceholder")}
            maxLength={5}
            wrapperClassName="min-w-0"
            className="w-full min-w-0"
            value={values.icon}
            onChange={(event) => set("icon", event.target.value)}
          />
        </div>
        <label className="block space-y-1 text-meta">
          <span className="block text-secondary">{t("trips.stageDay")}</span>
          <select
            className={fieldControlClass({ className: "w-full" })}
            value={values.dayId}
            onChange={(event) => set("dayId", event.target.value)}
          >
            {days.map((day, index) => (
              <option key={day.id} value={day.id}>
                {day.title.trim() || `Giorno ${index + 1}`}
              </option>
            ))}
          </select>
        </label>
        <div className="space-y-1">
          <label className="block text-meta" htmlFor={placeInputId}>
            <span className="block text-secondary">{t("trips.stagePlace")}</span>
          </label>
          <input
            id={placeInputId}
            className={fieldControlClass({ className: "w-full min-w-0" })}
            placeholder={t("trips.stagePlacePlaceholder")}
            value={values.locationAddress}
            onChange={(event) => onPlaceChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && placeListOpen) {
                event.preventDefault();
                setPlaceListDismissed(true);
              }
            }}
            role="combobox"
            {...(placeListOpen ? { "data-escape-claim": "true" } : {})}
            aria-expanded={placeListOpen}
            aria-controls={placeListId}
            aria-autocomplete="list"
            aria-label={t("trips.stagePlace")}
            autoComplete="off"
            spellCheck={false}
          />
          {placeSearch.status === "searching" ? (
            <p className="flex items-center gap-1.5 text-micro text-muted" role="status">
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
              {t("trips.placeSearching")}
            </p>
          ) : placeSearch.status === "error" ? (
            <p className="text-micro text-danger" role="status">
              {t("trips.placeSearchError")}
            </p>
          ) : placeSearch.status === "done" && placeSearch.results.length === 0 ? (
            <p className="text-micro text-muted" role="status">
              {t("trips.placeSearchEmpty")}
            </p>
          ) : values.locationAddress.trim().length < MIN_PLACE_QUERY ? (
            <p className="text-micro text-muted">{t("trips.stagePlaceHint")}</p>
          ) : null}
          {placeListOpen && (
            <ul
              id={placeListId}
              role="listbox"
              aria-label={t("trips.stagePlaceSuggestions")}
              className="max-h-56 w-full min-w-0 overflow-y-auto overflow-x-hidden rounded-control border border-subtle bg-canvas"
            >
              {placeSearch.results.map((suggestion) => (
                <li
                  key={suggestion.placeId}
                  role="option"
                  aria-selected={false}
                  tabIndex={0}
                  className="tap-target flex min-h-11 min-w-0 cursor-pointer flex-col justify-center gap-0.5 px-3 py-1.5 hover:bg-elevated focus:bg-elevated focus:outline-none"
                  onClick={() => chooseSuggestion(suggestion)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      chooseSuggestion(suggestion);
                    }
                  }}
                >
                  <span className="block w-full truncate text-meta text-primary">
                    {suggestion.name ?? suggestion.address ?? ""}
                  </span>
                  {suggestion.address &&
                  suggestion.address !== suggestion.name ? (
                    <span className="block w-full truncate text-micro text-muted">
                      {suggestion.address}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
        <FieldTextarea
          label={t("trips.stageDescription")}
          placeholder={t("trips.stageDescriptionPlaceholder")}
          rows={4}
          value={values.description}
          onChange={(event) => set("description", event.target.value)}
        />
        <FieldTextarea
          label={`${t("trips.stageSubSteps")} · ${t("trips.stageSubStepsHint")}`}
          placeholder={t("trips.stageSubStepsPlaceholder")}
          rows={3}
          value={values.subStepsText}
          onChange={(event) => set("subStepsText", event.target.value)}
        />
      </form>
    </ResponsiveSheet>
  );
}
