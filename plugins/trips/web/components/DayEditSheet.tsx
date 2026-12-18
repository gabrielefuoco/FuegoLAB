import { useEffect, useState } from "react";
import { t } from "@/core/i18n/strings.it";
import { Button, FieldInput, FieldTextarea, ResponsiveSheet } from "@/core/ui";
import type { TripDay } from "../../types";

/** I campi del giorno come li scrive l'utente (stringa vuota = campo da svuotare). */
export interface DayFormValues {
  title: string;
  subtitle: string;
  dayName: string;
  dateStr: string;
  zones: string;
  anchorAddress: string;
}

export interface DayEditSheetProps {
  open: boolean;
  /** `null` = nuovo giorno. */
  day: TripDay | null;
  /** Il titolo proposto per un giorno nuovo («Giorno 3»). */
  suggestedTitle: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (values: DayFormValues) => void;
  onDelete: () => void;
}

const EMPTY: DayFormValues = {
  title: "",
  subtitle: "",
  dayName: "",
  dateStr: "",
  zones: "",
  anchorAddress: "",
};

/**
 * Il foglio del giorno (ticket 179): crea un giorno nuovo o modifica quello esistente —
 * titolo, sottotitolo, giorno della settimana, data, zone, indirizzo dell'ancora. Porta
 * `DayEditModal` di Viaggetto sul `ResponsiveSheet` del core (bottom sheet su telefono,
 * pannello destro su desktop) e sul design system (campi, banner d'errore, bottoni).
 */
export function DayEditSheet({
  open,
  day,
  suggestedTitle,
  busy,
  onClose,
  onSubmit,
  onDelete,
}: DayEditSheetProps) {
  const [values, setValues] = useState<DayFormValues>(EMPTY);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setValues(
      day
        ? {
            title: day.title,
            subtitle: day.subtitle ?? "",
            dayName: day.dayName ?? "",
            dateStr: day.dateStr ?? "",
            zones: day.zones ?? "",
            anchorAddress: day.anchorAddress ?? "",
          }
        : { ...EMPTY, title: suggestedTitle },
    );
    setConfirmingDelete(false);
  }, [open, day, suggestedTitle]);

  const set = <K extends keyof DayFormValues>(key: K, value: DayFormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const canSave = values.title.trim().length > 0 && !busy;

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={day ? t("trips.editDayTitle") : t("trips.createDayTitle")}
      {...(day?.subtitle ? { subtitle: day.subtitle } : {})}
      footer={
        <div className="flex items-center gap-2">
          {day && (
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
              {confirmingDelete ? t("trips.dayDeleteConfirm") : t("trips.dayDelete")}
            </Button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              form="trip-day-form"
              size="sm"
              disabled={!canSave}
              loading={busy}
            >
              {day ? t("trips.daySave") : t("trips.dayCreate")}
            </Button>
          </div>
        </div>
      }
    >
      <form
        id="trip-day-form"
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSave) return;
          onSubmit(values);
        }}
      >
        {confirmingDelete && (
          <p className="rounded-control bg-danger-soft px-2 py-1.5 text-micro text-danger">
            {t("trips.dayDeleteHint")}
          </p>
        )}
        {/* I campi vogliono `w-full min-w-0`: un `<input>` senza larghezza usa quella
            intrinseca (~262px a 16px) e a 390px la colonna «Data» usciva dal foglio. */}
        <FieldInput
          label={t("trips.dayTitle")}
          placeholder={t("trips.dayTitlePlaceholder")}
          className="w-full min-w-0"
          value={values.title}
          onChange={(event) => set("title", event.target.value)}
          autoFocus
          required
        />
        <FieldInput
          label={t("trips.daySubtitle")}
          placeholder={t("trips.daySubtitlePlaceholder")}
          className="w-full min-w-0"
          value={values.subtitle}
          onChange={(event) => set("subtitle", event.target.value)}
        />
        <div className="grid grid-cols-2 gap-3">
          <FieldInput
            label={t("trips.dayName")}
            placeholder={t("trips.dayNamePlaceholder")}
            wrapperClassName="min-w-0"
            className="w-full min-w-0"
            value={values.dayName}
            onChange={(event) => set("dayName", event.target.value)}
          />
          <FieldInput
            label={t("trips.dayDate")}
            placeholder={t("trips.dayDatePlaceholder")}
            wrapperClassName="min-w-0"
            className="w-full min-w-0"
            value={values.dateStr}
            onChange={(event) => set("dateStr", event.target.value)}
          />
        </div>
        <FieldTextarea
          label={t("trips.dayZones")}
          placeholder={t("trips.dayZonesPlaceholder")}
          rows={2}
          value={values.zones}
          onChange={(event) => set("zones", event.target.value)}
        />
        <FieldInput
          label={t("trips.dayAnchor")}
          placeholder={t("trips.dayAnchorPlaceholder")}
          className="w-full min-w-0"
          value={values.anchorAddress}
          onChange={(event) => set("anchorAddress", event.target.value)}
        />
      </form>
    </ResponsiveSheet>
  );
}
