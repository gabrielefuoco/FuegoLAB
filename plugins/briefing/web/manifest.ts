import { lazy } from "react";
import { Newspaper } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { useNotificationsQuery } from "@/core/notifications/queries";
import { definePlugin } from "@fuegolab/shared/plugin-validation";
import type { FrontendAppManifest } from "@/core/registry/types";
import { briefingCapabilities } from "../capabilities";

function isToday(iso: string): boolean {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return false;
  const now = new Date();
  return (
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate()
  );
}

/**
 * Riga di stato in Home (D11, T16): legge le notifiche già in cache.
 * Caricamento, errore o nessun briefing oggi → `null`.
 */
function useBriefingStatus(): string | null {
  const notificationsQuery = useNotificationsQuery();
  if (notificationsQuery.isLoading || notificationsQuery.isError) return null;
  const hasToday = (notificationsQuery.data?.notifications ?? []).some(
    (notification) =>
      notification.link.appId === "briefing" &&
      notification.type === "artifact" &&
      isToday(notification.createdAt),
  );
  return hasToday ? t("artifactsReader.briefingStatusNewToday") : null;
}

/**
 * Manifest web del plugin Briefing (ticket 184, pannello dal 187).
 *
 * Il pannello **Fonti** è quello condiviso del plugin: lo passa la `RootComponent`
 * (`BriefingApp`) alla cornice. I briefing non hanno una vista loro — sono artefatti e si
 * leggono nella superficie Artefatti del core. L'unico agente è il Curatore.
 */
export const briefingManifest: FrontendAppManifest = definePlugin({
  id: "briefing",
  name: t("briefing.appName"),
  tagline: t("briefing.appTagline"),
  basePath: "/briefing",
  icon: Newspaper,
  category: "quotidiano",
  status: useBriefingStatus,
  layout: "focus",
  hasPanel: true,
  frame: "core",
  defaultInstanceName: "Il mio briefing",
  agents: [
    {
      id: "curator",
      name: t("briefing.curatorName"),
      description: t("briefing.curatorDesc"),
      workspace: true,
      starters: [
        t("briefing.starter1"),
        t("briefing.starter2"),
        t("briefing.starter3"),
      ],
    },
  ],
  capabilities: briefingCapabilities,
  RootComponent: lazy(() => import("./BriefingApp")),
});
