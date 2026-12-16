import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useToast } from "@/core/ui";

function isUnauthorizedError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 401
  );
}

/**
 * Gestore unico per gli errori API nelle viste dei plugin:
 * su `401` reindirizza al login, altrimenti mostra un toast di errore.
 */
export function useApiErrorToast(): (err: unknown, fallback: string) => void {
  const navigate = useNavigate();
  const { showToast } = useToast();

  return useCallback(
    (err: unknown, fallback: string) => {
      if (isUnauthorizedError(err)) {
        navigate("/login", { replace: true });
        return;
      }
      const message =
        err instanceof Error && err.message.trim() ? err.message : fallback;
      showToast(message, "error");
    },
    [navigate, showToast],
  );
}
