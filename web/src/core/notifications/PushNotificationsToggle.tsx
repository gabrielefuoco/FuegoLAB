import { useEffect, useId, useState } from "react";
import { t } from "@/core/i18n/strings.it";
import { useToast } from "@/core/ui";
import { Label } from "@/core/ui/shadcn/label";
import { Switch } from "@/core/ui/shadcn/switch";
import {
  getPushDeviceState,
  needsIosInstallHint,
  subscribeThisDevice,
  unsubscribeThisDevice,
  type PushToggleOutcome,
} from "./push";

/**
 * L'interruttore **«Notifiche push su questo dispositivo»** (ticket 193), in cima al
 * pannello Notifiche delle impostazioni.
 *
 * Accendendolo: il browser chiede il permesso, il dispositivo si abbona con la chiave
 * pubblica VAPID e l'abbonamento si registra al server. Spegnendolo: via dal server e dal
 * browser. Ogni caso «non si può» è uno **stato** con la sua riga di spiegazione, mai un
 * errore: permesso negato → resta l'inbox; browser senza push → resta l'inbox; server
 * senza chiavi VAPID → resta l'inbox. Su iOS il push arriva solo con la PWA installata:
 * lo diciamo qui, o si aspetta che «non funziona».
 */
type ViewState = PushToggleOutcome | "loading";

function iosStandalone(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
  } catch {
    // matchMedia assente: si guarda solo il flag di Safari.
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function PushNotificationsToggle() {
  const { showToast } = useToast();
  const formId = useId();
  const [state, setState] = useState<ViewState>("loading");
  const [busy, setBusy] = useState(false);
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (typeof navigator !== "undefined") {
      setIosHint(needsIosInstallHint(navigator.userAgent, iosStandalone()));
    }
    void getPushDeviceState().then((next) => {
      if (cancelled) return;
      setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = next ? await subscribeThisDevice() : await unsubscribeThisDevice();
      setState(outcome);
      if (outcome === "error") {
        showToast(
          t(next ? "notifications.pushEnableError" : "notifications.pushDisableError"),
          "error",
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const subscribed = state === "subscribed";
  const usable = state === "subscribed" || state === "unsubscribed" || state === "error";

  return (
    <div className="border-b border-subtle">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <Label
            htmlFor={`${formId}-push`}
            className="block cursor-pointer text-body font-medium text-primary"
          >
            {t("notifications.pushToggle")}
          </Label>
          <p className="text-meta text-secondary">{t("notifications.pushHint")}</p>
        </div>
        <Switch
          id={`${formId}-push`}
          checked={subscribed}
          disabled={busy || !usable}
          onCheckedChange={(checked) => void toggle(checked)}
          aria-label={t("notifications.pushToggle")}
        />
      </div>
      {state === "denied" ? (
        <p className="px-4 pb-3 text-meta text-secondary">{t("notifications.pushDenied")}</p>
      ) : null}
      {state === "disabled" ? (
        <p className="px-4 pb-3 text-meta text-secondary">{t("notifications.pushDisabled")}</p>
      ) : null}
      {state === "unsupported" ? (
        <p className="px-4 pb-3 text-meta text-secondary">
          {t("notifications.pushUnsupported")}
        </p>
      ) : null}
      {iosHint && state !== "unsupported" ? (
        <p className="px-4 pb-3 text-meta text-secondary">{t("notifications.pushIosHint")}</p>
      ) : null}
    </div>
  );
}
