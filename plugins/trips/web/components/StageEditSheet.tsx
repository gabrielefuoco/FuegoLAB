import { useEffect, useState } from "react";
import { t } from "@/core/i18n/strings.it";
import {
  Button,
  FieldInput,
  FieldTextarea,
  ResponsiveSheet,
  fieldControlClass,
} from "@/core/ui";
import type { TripDay, TripStage } from "../../types";
import { subStepsToText, textToSubSteps } from "../tripUtils";

export interface StageFormValues {
  activityTitle: string;
  timeSlot: string;
  icon: string;
  locationAddress: string;
  description: string;
  subSteps: string[];
  dayId: string;
}

export interface StageEditSheetProps {
  open: boolean;
  /** `null` = nuova tappa. */
  stage: TripStage | null;
  /** Il giorno in cui nasce una tappa nuova. */
  dayId: string;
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

/**
 * Il foglio della tappa (ticket 179): crea o modifica titolo, orario, icona, luogo,
 * descrizione (markdown), sotto-passi (uno per riga) e **giorno** — così una tappa si
 * sposta in un altro giorno senza uscire dalla scheda. Porta `StageCreateModal` +
 * `StageEditModal` di Viaggetto sul `ResponsiveSheet` del core.
 */
export function StageEditSheet({
  open,
  stage,
  dayId,
  days,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: StageEditSheetProps) {
  const [values, setValues] = useState<FormState>(EMPTY);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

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
    setConfirmingDelete(false);
  }, [open, stage, dayId]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const canSave =
    values.activityTitle.trim().length > 0 && values.dayId.length > 0 && !busy;

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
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
          });
        }}
      >
        {confirmingDelete && (
          <p className="rounded-control bg-danger-soft px-2 py-1.5 text-micro text-danger">
            {t("trips.stageDeleteHint")}
          </p>
        )}
        <FieldInput
          label={t("trips.stageTitle")}
          placeholder={t("trips.stageTitlePlaceholder")}
          value={values.activityTitle}
          onChange={(event) => set("activityTitle", event.target.value)}
          autoFocus
          required
        />
        <div className="grid grid-cols-2 gap-3">
          <FieldInput
            label={t("trips.stageTime")}
            placeholder={t("trips.stageTimePlaceholder")}
            value={values.timeSlot}
            onChange={(event) => set("timeSlot", event.target.value)}
          />
          <FieldInput
            label={t("trips.stageIcon")}
            placeholder={t("trips.stageIconPlaceholder")}
            maxLength={5}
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
        <FieldInput
          label={t("trips.stagePlace")}
          placeholder={t("trips.stagePlacePlaceholder")}
          value={values.locationAddress}
          onChange={(event) => set("locationAddress", event.target.value)}
        />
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
