import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { t } from "@/core/i18n/strings.it";
import { Button, SegmentedControl } from "@/core/ui";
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

  return (
    <div className="flex h-full min-h-[100svh] items-center justify-center overflow-y-auto bg-canvas px-5 py-8 text-primary">
      <div className="w-full max-w-sm space-y-6 rounded-sheet bg-surface px-6 py-7 shadow-lift">
        <div className="space-y-1">
          <p className="text-meta uppercase tracking-wider text-muted">
            {t("common.appName")}
          </p>
          <h1 className="text-display font-semibold text-primary">
            {mode === "login" ? t("auth.loginTitle") : t("auth.signupTitle")}
          </h1>
        </div>

        <SegmentedControl
          options={AUTH_MODES}
          value={mode}
          fullWidth
          onChange={(next) => {
            setMode(next);
            setError(null);
          }}
        />

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {mode === "signup" && (
            <div className="space-y-1">
              <label className="text-meta text-secondary" htmlFor="auth-name">
                {t("auth.nameLabel")}
              </label>
              <input
                id="auth-name"
                type="text"
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-control bg-elevated px-4 py-2.5 text-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="text-meta text-secondary" htmlFor="auth-email">
              {t("auth.emailLabel")}
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-control bg-elevated px-4 py-2.5 text-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          </div>

          <div className="space-y-1">
            <label className="text-meta text-secondary" htmlFor="auth-password">
              {t("auth.passwordLabel")}
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={8}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-control bg-elevated px-4 py-2.5 text-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          </div>

          {mode === "signup" && signupMode !== "open" && (
            <div className="space-y-1">
              <label className="text-meta text-secondary" htmlFor="auth-invite">
                {t("auth.inviteCodeLabel")}
              </label>
              <input
                id="auth-invite"
                type="text"
                autoComplete="off"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder={t("auth.inviteCodePlaceholder")}
                className="w-full rounded-control bg-elevated px-4 py-2.5 text-body text-primary placeholder:text-muted outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
            </div>
          )}

          {error && (
            <div className="rounded-control border border-danger bg-danger-soft px-3 py-2 text-meta text-danger">
              {error}
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            fullWidth
            loading={submitting}
            className="mt-2"
          >
            {submitting
              ? t("auth.submitting")
              : mode === "login"
                ? t("auth.loginButton")
                : t("auth.signupButton")}
          </Button>
        </form>
      </div>
    </div>
  );
}
