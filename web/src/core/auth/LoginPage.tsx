import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Button, SegmentedControl } from "@/core/ui";
import { useAuth } from "./AuthContext";

const AUTH_MODES = [
  { value: "login" as const, label: "Accedi" },
  { value: "signup" as const, label: "Registrati" },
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
    <div className="flex h-[100dvh] items-center justify-center overflow-y-auto bg-canvas px-5 py-8 text-primary">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1">
          <p className="text-xs uppercase tracking-wider text-muted">
            Personal OS
          </p>
          <h1 className="text-xl font-semibold text-primary">
            {mode === "login" ? "Accedi" : "Crea account"}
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
              <label className="text-xs text-secondary" htmlFor="auth-name">
                Nome
              </label>
              <input
                id="auth-name"
                type="text"
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-strong bg-surface px-3 py-2.5 text-sm text-primary focus:border-accent focus:outline-none"
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs text-secondary" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-strong bg-surface px-3 py-2.5 text-sm text-primary focus:border-accent focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs text-secondary" htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={8}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-strong bg-surface px-3 py-2.5 text-sm text-primary focus:border-accent focus:outline-none"
            />
          </div>

          {mode === "signup" && (
            <div className="space-y-1">
              <label className="text-xs text-secondary" htmlFor="auth-invite">
                Codice invito
              </label>
              <input
                id="auth-invite"
                type="text"
                autoComplete="off"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="Richiesto sul server personale"
                className="w-full rounded-lg border border-strong bg-surface px-3 py-2.5 text-sm text-primary placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-danger bg-danger-soft px-3 py-2 text-xs text-danger">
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
              ? "Attendere..."
              : mode === "login"
                ? "Entra"
                : "Crea account"}
          </Button>
        </form>
      </div>
    </div>
  );
}
