import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { t } from "@/core/i18n/strings.it";
import { cn } from "./cn";
import { IconButton } from "./IconButton";

export type ToastTone = "info" | "success" | "error";

export interface ToastProps {
  message: string;
  tone?: ToastTone;
  onDismiss?: () => void;
  className?: string;
}

const TONE_CLASSES: Record<ToastTone, string> = {
  info: "ring-subtle bg-surface text-primary",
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
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-center gap-3 rounded-panel px-4 py-3 text-meta font-medium shadow-lift ring-1",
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
        <IconButton
          size="sm"
          variant="ghost"
          onClick={onDismiss}
          aria-label={t("common.closeNotification")}
          className="shrink-0"
        >
          <X className="h-3.5 w-3.5" />
        </IconButton>
      )}
    </div>
  );
}

interface ToastEntry {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastTimer {
  remainingMs: number;
  startedAt: number | null;
  timeoutId: ReturnType<typeof setTimeout> | null;
  hovered: boolean;
  focused: boolean;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const timersRef = useRef(new Map<number, ToastTimer>());

  const clearTimer = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer?.timeoutId != null) {
      clearTimeout(timer.timeoutId);
      timer.timeoutId = null;
    }
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      clearTimer(id);
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer],
  );

  const startTimer = useCallback(
    (id: number) => {
      const timer = timersRef.current.get(id);
      if (!timer || timer.hovered || timer.focused || timer.timeoutId != null) {
        return;
      }
      if (timer.remainingMs <= 0) {
        dismiss(id);
        return;
      }
      timer.startedAt = Date.now();
      timer.timeoutId = setTimeout(() => dismiss(id), timer.remainingMs);
    },
    [dismiss],
  );

  const pauseTimer = useCallback(
    (id: number) => {
      const timer = timersRef.current.get(id);
      if (!timer) return;
      if (timer.timeoutId != null) {
        clearTimeout(timer.timeoutId);
        timer.timeoutId = null;
        if (timer.startedAt != null) {
          timer.remainingMs = Math.max(
            0,
            timer.remainingMs - (Date.now() - timer.startedAt),
          );
        }
        timer.startedAt = null;
      }
    },
    [],
  );

  const handleMouseEnter = useCallback(
    (id: number) => {
      const timer = timersRef.current.get(id);
      if (!timer) return;
      timer.hovered = true;
      pauseTimer(id);
    },
    [pauseTimer],
  );

  const handleMouseLeave = useCallback(
    (id: number) => {
      const timer = timersRef.current.get(id);
      if (!timer) return;
      timer.hovered = false;
      startTimer(id);
    },
    [startTimer],
  );

  const handleFocus = useCallback(
    (id: number) => {
      const timer = timersRef.current.get(id);
      if (!timer) return;
      timer.focused = true;
      pauseTimer(id);
    },
    [pauseTimer],
  );

  const handleBlur = useCallback(
    (id: number, event: FocusEvent<HTMLDivElement>) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
        return;
      }
      const timer = timersRef.current.get(id);
      if (!timer) return;
      timer.focused = false;
      startTimer(id);
    },
    [startTimer],
  );

  const showToast = useCallback(
    (message: string, tone: ToastTone = "info", durationMs = 3500) => {
      const id = Date.now() + Math.random();
      timersRef.current.set(id, {
        remainingMs: durationMs,
        startedAt: null,
        timeoutId: null,
        hovered: false,
        focused: false,
      });
      setToasts((prev) => {
        const kept = prev.slice(-2);
        const keptIds = new Set(kept.map((item) => item.id));
        for (const old of prev) {
          if (!keptIds.has(old.id)) {
            clearTimer(old.id);
            timersRef.current.delete(old.id);
          }
        }
        return [...kept, { id, message, tone }];
      });
      startTimer(id);
    },
    [clearTimer, startTimer],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        if (timer.timeoutId != null) clearTimeout(timer.timeoutId);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        /* `--toast-clearance`: quanto spazio lasciare in basso quando una superficie a schermo
           intero ha una sua barra (il pager delle notifiche). La imposta chi la disegna,
           sulla radice; senza, resta quella di sempre (sopra la barra del telefono). */
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4rem_+_var(--toast-clearance,0px))] z-[var(--z-toast)] flex flex-col items-center gap-2 px-4 sm:bottom-[calc(1.25rem_+_var(--toast-clearance,0px))]">
          {toasts.map((item) => (
            <div
              key={item.id}
              className="motion-toast-in pointer-events-auto w-full max-w-sm"
              onMouseEnter={() => handleMouseEnter(item.id)}
              onMouseLeave={() => handleMouseLeave(item.id)}
              onFocus={() => handleFocus(item.id)}
              onBlur={(e) => handleBlur(item.id, e)}
            >
              <Toast
                message={item.message}
                tone={item.tone}
                onDismiss={() => dismiss(item.id)}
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
