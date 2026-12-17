import type { ArtifactDto } from "@fuegolab/shared/artifacts";
import { t } from "@/core/i18n/strings.it";

/**
 * Gli artefatti **per data** (ticket 183): la superficie li elenca raggruppati per giorno,
 * il più recente in cima — «Oggi», «Ieri», poi la data. Regola pura, senza React: si sbaglia
 * senza vederlo (mese sbagliato, ordine storto, gruppi vuoti).
 */

export interface ArtifactDateGroup {
  /** Chiave stabile del giorno, `YYYY-MM-DD` nel fuso locale. */
  key: string;
  /** L'etichetta da mostrare: «Oggi», «Ieri», o `16 dicembre 2026`. */
  label: string;
  artifacts: ArtifactDto[];
}

const MESI = [
  "gennaio",
  "febbraio",
  "marzo",
  "aprile",
  "maggio",
  "giugno",
  "luglio",
  "agosto",
  "settembre",
  "ottobre",
  "novembre",
  "dicembre",
] as const;

function inizioGiorno(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function chiaveGiorno(date: Date): string {
  const mese = String(date.getMonth() + 1).padStart(2, "0");
  const giorno = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${mese}-${giorno}`;
}

/** `16 dicembre 2026`: l'etichetta di un giorno che non è né oggi né ieri. */
export function formatArtifactDay(date: Date): string {
  return `${date.getDate()} ${MESI[date.getMonth()]} ${date.getFullYear()}`;
}

/**
 * Raggruppa gli artefatti per giorno di `updatedAt` (il più recente prima). I gruppi
 * vuoti non nascono; dentro un gruppo l'ordine è quello di arrivo (il server li manda già
 * dal più recente), con un sort stabile per sicurezza.
 */
export function groupArtifactsByDate(
  artifacts: readonly ArtifactDto[],
  now: Date = new Date(),
): ArtifactDateGroup[] {
  const oggi = inizioGiorno(now);
  const ieri = oggi - 86_400_000;
  const gruppi = new Map<string, { day: Date; artifacts: ArtifactDto[] }>();

  const ordinati = [...artifacts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const artifact of ordinati) {
    const parsed = new Date(artifact.updatedAt);
    const day = Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
    const key = chiaveGiorno(day);
    const gruppo = gruppi.get(key);
    if (gruppo) gruppo.artifacts.push(artifact);
    else gruppi.set(key, { day, artifacts: [artifact] });
  }

  return [...gruppi.entries()]
    .sort((a, b) => b[1].day.getTime() - a[1].day.getTime())
    .map(([key, { day, artifacts: list }]) => {
      const inizio = inizioGiorno(day);
      const label =
        inizio === oggi
          ? t("artifactsSurface.groupToday")
          : inizio === ieri
            ? t("artifactsSurface.groupYesterday")
            : formatArtifactDay(day);
      return { key, label, artifacts: list };
    });
}
