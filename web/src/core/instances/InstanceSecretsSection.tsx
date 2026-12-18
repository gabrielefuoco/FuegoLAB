import { useId, useState } from "react";
import { KeyRound } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, Chip, ConfirmDeleteButton } from "@/core/ui";
import { Input } from "@/core/ui/shadcn/input";
import { Label } from "@/core/ui/shadcn/label";
import {
  useInstanceSecretMutations,
  useInstanceSecretsQuery,
} from "./queries";

/**
 * I **segreti** dell'istanza (ticket 208), dentro le impostazioni dell'istanza e **solo per
 * il titolare** (le rotte rispondono 403 agli altri: qui la sezione non si disegna nemmeno).
 *
 * Cosa si vede: le chiavi **dichiarate dal plugin** (`defineBackendApp({ secrets })`), per
 * ognuna l'etichetta e lo stato — «Configurato» / «Non configurato» — e la data dell'ultima
 * scrittura. Il **valore non torna mai indietro**: si scrive in un campo `type=password`
 * (senza `placeholder` come etichetta: c'è un `<label>` associato), si salva con `PUT` e il
 * campo si svuota; il server risponde solo con `set` e data. «Elimina» azzera il segreto,
 * con la conferma a due tempi di `ConfirmDeleteButton`.
 *
 * Se il server non è configurato (`SECRETS_KEY` assente) o rifiuta, si mostra **il suo
 * messaggio**: è quello che dice cosa fare.
 */
export interface InstanceSecretsSectionProps {
  instanceId: string;
}

const TITOLO_SEZIONE =
  "flex items-center gap-1.5 px-1 pb-1 text-micro font-medium uppercase tracking-wider text-muted";

function messaggioErrore(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

/** «17 dic 2026»: la data dell'ultima scrittura, leggibile e senza ore. */
export function secretDateLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("it-IT", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function InstanceSecretsSection({ instanceId }: InstanceSecretsSectionProps) {
  const secretsQuery = useInstanceSecretsQuery(instanceId);
  const { save, remove } = useInstanceSecretMutations(instanceId);

  const [values, setValues] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<
    { key: string; kind: "saved" | "deleted" } | null
  >(null);
  const baseId = useId();

  const secrets = secretsQuery.data ?? [];

  const handleSave = (key: string) => {
    const value = values[key] ?? "";
    if (value.trim().length === 0 || save.isPending) return;
    setFeedback(null);
    save.mutate(
      { key, value },
      {
        onSuccess: () => {
          // Il valore non si tiene: il campo si svuota e il server non lo rimanda.
          setValues((prev) => ({ ...prev, [key]: "" }));
          setFeedback({ key, kind: "saved" });
        },
      },
    );
  };

  const handleDelete = (key: string) => {
    if (confirming !== key) {
      setConfirming(key);
      return;
    }
    setConfirming(null);
    setFeedback(null);
    remove.mutate(key, {
      onSuccess: () => setFeedback({ key, kind: "deleted" }),
    });
  };

  return (
    <section className="space-y-1" aria-label={t("instanceSettings.secretsTitle")}>
      <h3 className={TITOLO_SEZIONE}>
        <KeyRound className="h-3.5 w-3.5" /> {t("instanceSettings.secretsTitle")}
      </h3>

      {secretsQuery.isLoading && secretsQuery.data === undefined ? (
        <p role="status" className="px-1 text-meta text-muted">
          {t("instanceSettings.secretsLoading")}
        </p>
      ) : secretsQuery.isError && secretsQuery.data === undefined ? (
        <div className="flex items-center gap-2 px-1">
          <p role="alert" className="text-meta text-danger">
            {messaggioErrore(
              secretsQuery.error,
              t("instanceSettings.secretsLoadError"),
            )}
          </p>
          <Button size="sm" variant="ghost" onClick={() => void secretsQuery.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : secrets.length === 0 ? (
        <p className="px-1 text-micro text-muted">
          {t("instanceSettings.secretsEmpty")}
        </p>
      ) : (
        <ul className="overflow-hidden rounded-card bg-canvas">
          {secrets.map((secret) => {
            const inputId = `${baseId}-${secret.key}`;
            const value = values[secret.key] ?? "";
            const saving = save.isPending && save.variables?.key === secret.key;
            const deleting = remove.isPending && remove.variables === secret.key;
            const saveError =
              save.isError && save.variables?.key === secret.key
                ? messaggioErrore(
                    save.error,
                    t("instanceSettings.secretSaveFailed"),
                  )
                : null;
            const deleteError =
              remove.isError && remove.variables === secret.key
                ? messaggioErrore(
                    remove.error,
                    t("instanceSettings.secretDeleteFailed"),
                  )
                : null;

            return (
              <li
                key={secret.key}
                className="space-y-2 border-b border-subtle px-4 py-3 last:border-b-0"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-body font-medium text-primary">
                    {secret.label}
                  </span>
                  <Chip
                    size="sm"
                    tone={secret.set ? "accent" : "neutral"}
                    className="shrink-0"
                  >
                    {secret.set
                      ? t("instanceSettings.secretConfigured")
                      : t("instanceSettings.secretNotConfigured")}
                  </Chip>
                  {secret.set ? (
                    <ConfirmDeleteButton
                      confirming={confirming === secret.key}
                      onTrigger={() => handleDelete(secret.key)}
                      label={t("instanceSettings.deleteSecretAria", {
                        label: secret.label,
                      })}
                      confirmLabel={t("instanceSettings.deleteSecretConfirmAria", {
                        label: secret.label,
                      })}
                      confirmShortLabel={t("instanceSettings.deleteSecretConfirm")}
                      disabled={deleting}
                    />
                  ) : null}
                </div>

                {secret.set && secret.updatedAt ? (
                  <p className="text-micro text-muted">
                    {t("instanceSettings.secretUpdatedAt", {
                      date: secretDateLabel(secret.updatedAt),
                    })}
                  </p>
                ) : null}

                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleSave(secret.key);
                  }}
                >
                  <div className="min-w-0 basis-full space-y-1 sm:basis-0 sm:flex-1">
                    <Label htmlFor={inputId}>
                      {t("instanceSettings.secretValueLabel", {
                        label: secret.label,
                      })}
                    </Label>
                    <Input
                      id={inputId}
                      type="password"
                      autoComplete="new-password"
                      surface="elevated"
                      disabled={saving}
                      value={value}
                      onChange={(event) =>
                        setValues((prev) => ({
                          ...prev,
                          [secret.key]: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    loading={saving}
                    disabled={value.trim().length === 0 || save.isPending}
                  >
                    {t("instanceSettings.saveSecret")}
                  </Button>
                </form>

                {saveError ? (
                  <p role="alert" className="text-meta text-danger">
                    {saveError}
                  </p>
                ) : null}
                {deleteError ? (
                  <p role="alert" className="text-meta text-danger">
                    {deleteError}
                  </p>
                ) : null}
                {feedback?.key === secret.key ? (
                  <p role="status" className="text-meta text-muted">
                    {feedback.kind === "saved"
                      ? t("instanceSettings.secretSaved")
                      : t("instanceSettings.secretDeleted")}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <p className="px-1 text-micro text-muted">{t("instanceSettings.secretsHint")}</p>
    </section>
  );
}
