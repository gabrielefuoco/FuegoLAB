import { useState, type FormEvent } from "react";
import { Link2 } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { Button, ErrorBanner, FieldInput } from "@/core/ui";
import { postFilmOnboarding, type FilmProfileDto } from "./api";

export interface OnboardingFormProps {
  instanceId: string;
  onConnected: (result: {
    profiles: FilmProfileDto[];
    activeProfileId: string | null;
  }) => Promise<void>;
}

/** Form «Collega YACA» (email + password Stremio) riservato al titolare dell'istanza. */
export function OnboardingForm({ instanceId, onConnected }: OnboardingFormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError(t("film.connectValidationError"));
      return;
    }

    setSubmitting(true);
    setError(null);
    const currentPassword = password;
    setPassword("");

    try {
      const response = await postFilmOnboarding(instanceId, {
        email: trimmedEmail,
        password: currentPassword,
      });

      await onConnected({
        profiles: response.profiles,
        activeProfileId: response.activeProfileId,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("film.apiConnectError"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4"
      noValidate
    >
      <div className="space-y-1">
        <div className="flex items-center gap-1.5 text-meta font-medium text-primary">
          <Link2 className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
          <span>{t("film.connectTitle")}</span>
        </div>
        <p className="text-micro text-secondary">
          {t("film.connectSubtitle")}
        </p>
      </div>

      <div className="space-y-3">
        <FieldInput
          type="email"
          name="email"
          autoComplete="username"
          label={t("film.emailLabel")}
          placeholder={t("film.emailPlaceholder")}
          value={email}
          disabled={submitting}
          onChange={(e) => setEmail(e.target.value)}
        />
        <FieldInput
          type="password"
          name="password"
          autoComplete="current-password"
          label={t("film.passwordLabel")}
          placeholder={t("film.passwordPlaceholder")}
          value={password}
          disabled={submitting}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <Button
        type="submit"
        variant="primary"
        size="sm"
        loading={submitting}
      >
        {submitting ? t("film.connectLoading") : t("film.connectSubmit")}
      </Button>
    </form>
  );
}
