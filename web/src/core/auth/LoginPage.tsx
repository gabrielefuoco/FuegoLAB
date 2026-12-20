import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { t } from "@/core/i18n/strings.it";
import { BrandMark } from "@/core/layout";
import { Button, ErrorBanner, FieldInput, SegmentedControl } from "@/core/ui";
import { useAuth } from "./AuthContext";

const AUTH_MODES = [
  { value: "login" as const, label: t("auth.loginTab") },
  { value: "signup" as const, label: t("auth.signupTab") },
];

export function LoginPage() {
  const { user, isLoading, login, signup } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // La modalità di registrazione la decide il server: se è `open` il campo invito non si
  // mostra (prima c era sempre, e chi si registrava si chiedeva cosa metterci).
  const [signupMode, setSignupMode] = useState<"invite" | "open" | "closed" | null>(null);

  useEffect(() => {
    document.title = `${mode === "login" ? t("auth.loginTitle") : t("auth.signupTitle")} · ${t("common.appName")}`;
  }, [mode]);

  useEffect(() => {
    let annullato = false;
    fetch("/api/config", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg: { signupMode?: "invite" | "open" | "closed" } | null) => {
        if (!annullato && cfg?.signupMode) setSignupMode(cfg.signupMode);
      })
      .catch(() => undefined);
    return () => {
      annullato = true;
    };
  }, []);

  if (!isLoading && user) {
    return <Navigate to={from} replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res =
        mode === "login"
          ? await login(email.trim(), password)
          : await signup({
              name: name.trim(),
              email: email.trim(),
              password,
              inviteCode: inviteCode.trim() || undefined,
            });

      if (res.error) {
        setError(res.error);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const submitLabel =
    mode === "login" ? t("auth.loginButton") : t("auth.signupButton");

  return (
    <div className="flex h-full min-h-[100svh] items-center justify-center overflow-y-auto bg-canvas px-4 py-8 text-primary sm:px-6">
      <div className="w-full max-w-sm space-y-6 rounded-panel bg-surface px-6 py-7 shadow-lift ring-1 ring-subtle">
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <BrandMark className="h-8 w-8 shrink-0" />
            <span className="text-title font-medium text-primary">
              {t("common.appName")}
            </span>
          </div>
          <div>
            <h1 className="text-display font-medium text-primary">
              {mode === "login" ? t("auth.loginTitle") : t("auth.signupTitle")}
            </h1>
            <p className="mt-1 text-meta text-secondary">
              {mode === "login"
                ? t("auth.loginSubtitle")
                : t("auth.signupSubtitle")}
            </p>
          </div>
        </div>

        <SegmentedControl
          ariaLabel={t("auth.modeAria")}
          options={AUTH_MODES}
          value={mode}
          fullWidth
          onChange={(next) => {
            setMode(next);
            setError(null);
          }}
        />

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {mode === "signup" && (
            <FieldInput
              id="auth-name"
              label={t("auth.nameLabel")}
              type="text"
              required
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="py-2.5 text-field"
            />
          )}

          <FieldInput
            id="auth-email"
            label={t("auth.emailLabel")}
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="py-2.5 text-field"
          />

          <FieldInput
            id="auth-password"
            label={t("auth.passwordLabel")}
            type="password"
            required
            minLength={8}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="py-2.5 text-field"
          />

          {mode === "signup" && signupMode !== "open" && (
            <FieldInput
              id="auth-invite"
              label={t("auth.inviteCodeLabel")}
              type="text"
              autoComplete="off"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder={t("auth.inviteCodePlaceholder")}
              className="py-2.5 text-field"
            />
          )}

          {error && <ErrorBanner message={error} />}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            fullWidth
            loading={submitting}
            className="mt-2"
          >
            {submitLabel}
          </Button>
        </form>
      </div>
    </div>
  );
}
