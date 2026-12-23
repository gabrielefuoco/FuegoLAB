import { useEffect, useId, useState } from "react";
import type { NotificationPreferenceDto, NotificationType } from "@fuegolab/shared/notifications";
import { t, type StringKey } from "@/core/i18n/strings.it";
import { useToast } from "@/core/ui";
import { Label } from "@/core/ui/shadcn/label";
import { Skeleton } from "@/core/ui/shadcn/skeleton";
import { Switch } from "@/core/ui/shadcn/switch";
import {
  fetchNotificationPreferences,
  setNotificationPreference,
} from "./api";
import { PushNotificationsToggle } from "./PushNotificationsToggle";

/**
 * Il pannello **Notifiche** delle impostazioni (ticket 192): i quattro interruttori per
 * tipo, su `GET/PUT /api/notifications/preferences`.
 *
 * Non usa React Query di proposito: le impostazioni si montano anche nei test senza
 * `QueryClient`, e questo pannello è piccolo (quattro booleani). Lo stato è locale,
 * ottimista sul toggle e ripristinato se il salvataggio fallisce.
 */
const TYPES: readonly {
  type: NotificationType;
  label: StringKey;
  hint: StringKey;
}[] = [
  { type: "mention", label: "notifications.prefMention", hint: "notifications.prefMentionHint" },
  { type: "artifact", label: "notifications.prefArtifact", hint: "notifications.prefArtifactHint" },
  { type: "hitl", label: "notifications.prefHitl", hint: "notifications.prefHitlHint" },
  { type: "member", label: "notifications.prefMember", hint: "notifications.prefMemberHint" },
  { type: "agent", label: "notifications.prefAgent", hint: "notifications.prefAgentHint" },
];

type Prefs = Record<NotificationType, boolean>;

const FALLBACK: Prefs = {
  mention: true,
  artifact: true,
  hitl: true,
  member: true,
  agent: true,
};

function toRecord(list: readonly NotificationPreferenceDto[]): Prefs {
  const result = { ...FALLBACK };
  for (const preference of list) result[preference.type] = preference.enabled;
  return result;
}

export function NotificationPreferencesPanel() {
  const { showToast } = useToast();
  const formId = useId();
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState<Partial<Record<NotificationType, boolean>>>({});

  useEffect(() => {
    let cancelled = false;
    void fetchNotificationPreferences()
      .then((body) => {
        if (cancelled) return;
        setPrefs(toRecord(body.preferences));
        setLoadError(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        setPrefs({ ...FALLBACK });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = async (type: NotificationType, next: boolean) => {
    setPrefs((previous) => ({ ...(previous ?? FALLBACK), [type]: next }));
    setSaving((previous) => ({ ...previous, [type]: true }));
    try {
      const body = await setNotificationPreference(type, next);
      setPrefs(toRecord(body.preferences));
    } catch {
      setPrefs((previous) => ({ ...(previous ?? FALLBACK), [type]: !next }));
      showToast(t("notifications.preferencesSaveError"), "error");
    } finally {
      setSaving((previous) => ({ ...previous, [type]: false }));
    }
  };

  if (prefs === null) {
    return (
      <div aria-busy="true" className="space-y-2 px-4 py-3">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-4 w-48" />
      </div>
    );
  }

  return (
    <div>
      {/* Web Push (ticket 193): il push vale per questo dispositivo, non per il tipo. */}
      <PushNotificationsToggle />
      {TYPES.map((entry) => (
        <div
          key={entry.type}
          className="flex items-center justify-between gap-3 border-b border-subtle px-4 py-3 last:border-b-0"
        >
          <div className="min-w-0">
            <Label
              htmlFor={`${formId}-${entry.type}`}
              className="block cursor-pointer text-body font-medium text-primary"
            >
              {t(entry.label)}
            </Label>
            <p className="text-meta text-secondary">{t(entry.hint)}</p>
          </div>
          <Switch
            id={`${formId}-${entry.type}`}
            checked={prefs[entry.type]}
            disabled={Boolean(saving[entry.type])}
            onCheckedChange={(checked) => void toggle(entry.type, checked)}
            aria-label={t(entry.label)}
          />
        </div>
      ))}
      {loadError ? (
        <p className="px-4 pb-3 text-meta text-secondary">
          {t("notifications.preferencesLoadError")}
        </p>
      ) : null}
    </div>
  );
}
