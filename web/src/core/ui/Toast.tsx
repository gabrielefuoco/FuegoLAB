import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";

export type ToastTone = "info" | "success" | "error";

export interface ToastProps {
  message: string;
  tone?: ToastTone;
  onDismiss?: () => void;
  className?: string;
}

const TONE_CLASSES: Record<ToastTone, string> = {
  info: "ring-[var(--border-subtle)] bg-surface text-primary",
  success: "ring-accent/30 bg-surface text-primary",
  error: "ring-danger/35 bg-danger-soft text-danger",
};

export function Toast({
  message,
  tone = "info",
  onDismiss,
  className,
}: ToastProps) {
  const Icon =
    tone === "success" ? CheckCircle2 : tone === "error" ? AlertCircle : Info;

  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-2.5 rounded-[var(--radius-panel)] px-4 py-2.5 text-xs font-medium shadow-lift ring-1",
        TONE_CLASSES[tone],
        className,
      )}
    >
      <Icon
        className={cn(
          "h-4 w-4 shrink-0",
          tone === "success" && "text-accent",
          tone === "error" && "text-danger",
          tone === "info" && "text-secondary",
        )}
      />
      <span className="min-w-0 flex-1">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("common.closeNotification")}
          className="shrink-0 text-muted hover:text-primary"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

interface ToastEntry {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastTone = "info", durationMs = 3500) => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
      window.setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-16 z-50 flex flex-col items-center gap-2 px-4 sm:bottom-5">
          {toasts.map((t) => (
            <div key={t.id} className="pointer-events-auto w-full max-w-sm">
              <Toast
                message={t.message}
                tone={t.tone}
                onDismiss={() => dismiss(t.id)}
              />
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast deve essere usato dentro ToastProvider");
  return ctx;
}
