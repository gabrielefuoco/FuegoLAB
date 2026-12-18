import { t } from "@/core/i18n/strings.it";
import { useActiveInstance } from "@/core/instances";

/**
 * Quale istanza di **File** si sta guardando (ticket 208).
 *
 * Il pannello dell'agente `file-editor` mostra il workspace dell'**istanza attiva**: la
 * regola (route `/files/i/<id>/…`, poi `localStorage`, poi la prima) è quella del guscio,
 * e sta nel core (`useActiveInstance`) perché serve a ogni pannello che non riceve l'id
 * come prop.
 */
export function useActiveFilesInstance() {
  return useActiveInstance("files", "/files", t("files.panelLabel"));
}
