import { useEffect, useMemo, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, ErrorBanner, ResponsiveSheet } from "@/core/ui";
import {
  ITINERARY_CSV_HEADERS,
  previewItineraryCsv,
  type ImportPreview,
  type ItineraryImportRow,
} from "../csvImport";

export interface CsvImportSheetProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onImport: (rows: ItineraryImportRow[]) => void;
}

/**
 * Import dell'itinerario da CSV (ticket 179): si sceglie il file, si vede l'anteprima riga
 * per riga con gli errori, e solo se è tutta valida si conferma. Porta `CsvImportModal` di
 * Viaggetto sul foglio del core, con la lettura del file fatta in casa (`csvImport.ts`).
 */
export function CsvImportSheet({
  open,
  busy,
  onClose,
  onImport,
}: CsvImportSheetProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [readError, setReadError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFileName("");
    setPreview(null);
    setReadError(null);
  }, [open]);

  const parsedRows = useMemo(
    () =>
      (preview?.rows ?? [])
        .map((row) => row.parsed)
        .filter((row): row is ItineraryImportRow => row !== undefined),
    [preview],
  );
  const hasRowErrors = (preview?.rows ?? []).some((row) => row.errors.length > 0);
  const globalError = readError ?? preview?.error ?? null;
  const canImport =
    Boolean(preview) && !globalError && !hasRowErrors && parsedRows.length > 0 && !busy;

  const readFile = async (file: File) => {
    setFileName(file.name);
    setPreview(null);
    setReadError(null);
    try {
      const text = await file.text();
      setPreview(previewItineraryCsv(text));
    } catch {
      setReadError(t("trips.csvReadError"));
    }
  };

  return (
    <ResponsiveSheet
      open={open}
      onClose={onClose}
      title={t("trips.csvImportTitle")}
      footer={
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            size="sm"
            className="ml-auto"
            disabled={!canImport}
            loading={busy}
            onClick={() => onImport(parsedRows)}
          >
            {busy
              ? t("trips.csvImporting")
              : t("trips.csvConfirm", { count: parsedRows.length })}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {/* L'elenco delle colonne sta nel corpo e va a capo: come sottotitolo del foglio
            veniva troncato (`truncate`) e a 390px si leggeva «Giorno, Ora Inizio, Tit…». */}
        <p className="text-meta text-secondary">
          {t("trips.csvImportHint", {
            columns: ITINERARY_CSV_HEADERS.join(", "),
          })}
        </p>
        {globalError && <ErrorBanner message={globalError} size="sm" />}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Upload className="h-3.5 w-3.5" />}
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {t("trips.csvChooseFile")}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void readFile(file);
            }}
          />
          {fileName && (
            <span className="min-w-0 truncate text-micro text-secondary">
              {t("trips.csvFileName", { name: fileName })}
            </span>
          )}
        </div>

        {preview && preview.rows.length > 0 && (
          <>
            <p className="text-meta text-secondary">
              {t("trips.csvPreviewCount", {
                valid: parsedRows.length,
                total: preview.rows.length,
              })}
            </p>
            {hasRowErrors && (
              <p className="rounded-control bg-danger-soft px-2 py-1.5 text-micro text-danger">
                {t("trips.csvPreviewErrors")}
              </p>
            )}
            <div className="scroll-slim max-h-72 overflow-auto rounded-control border border-subtle">
              <table className="w-full border-collapse text-left text-micro">
                <thead className="sticky top-0 bg-elevated text-muted">
                  <tr>
                    <th className="px-2 py-1.5 font-medium">{t("trips.csvColumnRow")}</th>
                    <th className="px-2 py-1.5 font-medium">{t("trips.csvColumnDay")}</th>
                    <th className="px-2 py-1.5 font-medium">{t("trips.csvColumnTime")}</th>
                    <th className="px-2 py-1.5 font-medium">{t("trips.csvColumnTitle")}</th>
                    <th className="px-2 py-1.5 font-medium">{t("trips.csvColumnErrors")}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr
                      key={row.rowNumber}
                      className={
                        row.errors.length > 0
                          ? "bg-danger-soft text-danger"
                          : "border-t border-subtle text-secondary"
                      }
                    >
                      <td className="px-2 py-1.5">{row.rowNumber}</td>
                      <td className="px-2 py-1.5">{row.dayRaw}</td>
                      <td className="px-2 py-1.5">{row.timeSlot}</td>
                      <td className="px-2 py-1.5">{row.title}</td>
                      <td className="px-2 py-1.5">{row.errors.join("; ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </ResponsiveSheet>
  );
}
