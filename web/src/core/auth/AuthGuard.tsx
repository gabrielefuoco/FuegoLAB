import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { t } from "@/core/i18n/strings.it";
import { useAuth } from "./AuthContext";

export function FullscreenLoader() {
  return (
    <div className="flex h-full min-h-[100svh] items-center justify-center bg-canvas text-meta text-muted">
      {t("auth.loadingSession")}
    </div>
  );
}

export function AuthGuard({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <FullscreenLoader />;
  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname + location.search }}
      />
    );
  }

  return <>{children}</>;
}
