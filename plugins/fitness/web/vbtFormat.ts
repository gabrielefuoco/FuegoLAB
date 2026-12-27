import type {
  VbtSetSummaryDto,
  VbtStatusReason,
  VbtStatusResponseDto,
} from "@fuegolab/shared/fitness";
import { t } from "@/core/i18n/strings.it";

/** Formatta un numero con virgola decimale italiana (`0,50`). */
export function formatItDecimal(value: number, decimals: number): string {
  return value.toFixed(decimals).replace(".", ",");
}

/** Formatta la perdita di velocità con segno tipografico meno (`−24,6 %`). */
export function formatItPct(value: number): string {
  const sign = value < 0 ? "−" : value > 0 ? "+" : "";
  return `${sign}${formatItDecimal(Math.abs(value), 1)} %`;
}

/** Zero-pad a due cifre per il contatore rep live (`06`). */
export function formatPad2(value: number): string {
  return String(Math.max(0, Math.round(value))).padStart(2, "0");
}

/** Arrotonda al mezzo punto più vicino (passi 0,5 per RPE). */
export function roundToHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

/** Messaggio breve leggibile per il motivo di non disponibilità di `Misura`. */
export function getVbtStatusReasonLabel(
  reason: VbtStatusReason | undefined,
  fallbackMessage?: string | null,
): string {
  switch (reason) {
    case "missing_profile":
      return t("fitnessVbt.reasonMissingProfile");
    case "missing_height":
      return t("fitnessVbt.reasonMissingHeight");
    case "bridge_offline":
      return t("fitnessVbt.reasonBridgeOffline");
    case "capture_active":
      return t("fitnessVbt.reasonCaptureActive");
    case "bad_workout_exercise":
      return t("fitnessVbt.reasonBadWorkoutExercise");
    default:
      return fallbackMessage?.trim() || t("fitnessVbt.reasonStatusError");
  }
}

export function resolveVbtUnavailableReason(params: {
  isLoading: boolean;
  isError: boolean;
  status: VbtStatusResponseDto | undefined;
}): string | null {
  if (params.isLoading) return t("fitnessVbt.reasonChecking");
  if (params.isError || !params.status) return t("fitnessVbt.reasonStatusError");
  if (params.status.available) return null;
  return getVbtStatusReasonLabel(params.status.reason, params.status.message);
}

export interface VbtLedgerSummary {
  metricsLine: string;
  systemLine: string | null;
}

/**
 * Formatta le due righe piatte sotto una serie salvata misurata con AirPods:
 * 1. `Misurata con AirPods · MCV … · VL … · ROM …` (senza cm se `romReliable` è false)
 * 2. `Sistema: N rep · RPE x` **solo** se l'utente ha corretto rep o RPE rispetto al sistema.
 */
export function formatVbtLedgerSummary(
  vbt: VbtSetSummaryDto,
  userReps: number,
  userRpe: number | null,
): VbtLedgerSummary {
  const parts: string[] = [t("fitnessVbt.ledgerMeasuredPrefix")];
  if (vbt.mcvAvgMs !== null && Number.isFinite(vbt.mcvAvgMs)) {
    parts.push(
      t("fitnessVbt.ledgerMcv", {
        value: formatItDecimal(vbt.mcvAvgMs, 2),
      }),
    );
  }
  if (vbt.vlPct !== null && Number.isFinite(vbt.vlPct)) {
    parts.push(
      t("fitnessVbt.ledgerVl", {
        value: formatItPct(vbt.vlPct),
      }),
    );
  }
  if (vbt.romReliable && vbt.romAvgCm !== null && Number.isFinite(vbt.romAvgCm)) {
    parts.push(
      t("fitnessVbt.ledgerRom", {
        value: formatItDecimal(vbt.romAvgCm, 1),
      }),
    );
  } else {
    parts.push(t("fitnessVbt.ledgerRomUnavailable"));
  }

  const systemRpe = vbt.rpePersonal ?? vbt.rpeBase;
  const repsChanged = userReps !== vbt.systemReps;
  const rpeChanged =
    systemRpe !== null &&
    (userRpe === null || Math.abs(userRpe - roundToHalf(systemRpe)) > 0.01);

  let systemLine: string | null = null;
  if (repsChanged || rpeChanged) {
    systemLine =
      systemRpe !== null
        ? t("fitnessVbt.ledgerSystemKeepRpe", {
            reps: vbt.systemReps,
            rpe: formatItDecimal(systemRpe, 1),
          })
        : t("fitnessVbt.ledgerSystemKeep", {
            reps: vbt.systemReps,
          });
  }

  return {
    metricsLine: parts.join(" · "),
    systemLine,
  };
}
