import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Button, type ButtonProps } from "../Button";
import { cn } from "../cn";

/**
 * Dialogo modale e conferma distruttiva (`AlertDialog`) su `@radix-ui/react-dialog`.
 *
 * Perché sostituisce i modali scritti a mano: Radix gestisce Portal, scroll-lock del documento,
 * `inert` sul resto della pagina, trap del focus, chiusura con `Esc` e ritorno del focus al
 * trigger originale — senza duplicare logica tra `SettingsDialog` e `LauncherPage`.
 */

const DialogCloseContext = React.createContext<(() => void) | null>(null);

/**
 * In sviluppo il devtools di OpenUI monta i propri dialog e ferma `Escape` prima che arrivi al
 * listener in bubbling di Radix: ascoltare in capture su `window` garantisce che `Esc` chiuda
 * sempre il nostro dialogo (tranne quando è aperto un menu/select interno).
 */
function useCaptureEscape(onClose: (() => void) | null) {
  React.useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      // Chi ha aperto un widget interno (es. la lista di suggerimenti del campo Luogo)
      // dichiara di gestire Escape con `data-escape-claim`: il foglio non si chiude.
      const attivo = document.activeElement;
      if (attivo && typeof attivo.closest === "function" && attivo.closest("[data-escape-claim]")) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);
}

export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Root>) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(
    defaultOpen ?? false,
  );
  const controlled = open !== undefined;
  const currentOpen = controlled ? open : uncontrolledOpen;
  const openerRef = React.useRef<HTMLElement | null>(null);
  const wasOpenRef = React.useRef(false);

  // Cattura il trigger prima che FocusScope sposti il focus dentro il modale (useEffect).
  React.useLayoutEffect(() => {
    if (currentOpen && !wasOpenRef.current) {
      openerRef.current =
        typeof document !== "undefined"
          ? (document.activeElement as HTMLElement | null)
          : null;
    }
    wasOpenRef.current = currentOpen;
  }, [currentOpen]);

  // Ripristina il focus al trigger alla chiusura anche senza DialogTrigger (es. SettingsDialog).
  React.useEffect(() => {
    if (!currentOpen) return;
    return () => {
      const opener = openerRef.current;
      if (opener?.isConnected) {
        queueMicrotask(() => opener.focus({ preventScroll: true }));
      }
    };
  }, [currentOpen]);

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (!controlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );

  const close = React.useCallback(
    () => handleOpenChange(false),
    [handleOpenChange],
  );

  return (
    <DialogCloseContext.Provider value={close}>
      <DialogPrimitive.Root
        open={currentOpen}
        onOpenChange={handleOpenChange}
        {...props}
      />
    </DialogCloseContext.Provider>
  );
}

export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;

export type DialogSize = "sm" | "md" | "lg";

const DIALOG_SIZE_CLASSES: Record<DialogSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
};

export function DialogOverlay({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      className={cn(
        "motion-overlay-state fixed inset-0 z-[var(--z-overlay)] bg-backdrop",
        className,
      )}
      {...props}
    />
  );
}

export interface DialogContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  size?: DialogSize;
}

export function DialogContent({
  className,
  size = "lg",
  children,
  ...props
}: DialogContentProps) {
  const close = React.useContext(DialogCloseContext);
  useCaptureEscape(close);

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        aria-modal="true"
        className={cn(
          "motion-dialog-state scroll-slim fixed left-1/2 top-1/2 z-[var(--z-overlay)] flex max-h-[85dvh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-panel bg-surface p-5 text-primary shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)] outline-none",
          DIALOG_SIZE_CLASSES[size],
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

export function DialogHeader({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  return (
    <div
      className={cn("mb-4 flex items-start justify-between gap-3", className)}
      {...props}
    />
  );
}

export function DialogTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn("text-display font-medium text-primary", className)}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn("text-meta text-muted", className)}
      {...props}
    />
  );
}

export function DialogFooter({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  return (
    <div
      className={cn("mt-4 flex flex-wrap justify-end gap-2", className)}
      {...props}
    />
  );
}

// ── AlertDialog (riusa lo stesso primitive Dialog senza dipendenze extra) ─────

export const AlertDialog = Dialog;
export const AlertDialogTrigger = DialogPrimitive.Trigger;

export function AlertDialogContent({
  className,
  children,
  onPointerDownOutside,
  onInteractOutside,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>) {
  const close = React.useContext(DialogCloseContext);
  useCaptureEscape(close);

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        role="alertdialog"
        onPointerDownOutside={(event) => {
          // Una conferma distruttiva non si chiude per un clic accidentale fuori dal riquadro.
          event.preventDefault();
          onPointerDownOutside?.(event);
        }}
        onInteractOutside={(event) => {
          event.preventDefault();
          onInteractOutside?.(event);
        }}
        className={cn(
          "motion-dialog-state scroll-slim fixed left-1/2 top-1/2 z-[var(--z-overlay)] flex max-h-[85dvh] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-panel bg-surface p-5 text-primary shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)] outline-none",
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

export function AlertDialogHeader({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  return <div className={cn("space-y-1.5", className)} {...props} />;
}

export function AlertDialogTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn("text-title font-medium text-primary", className)}
      {...props}
    />
  );
}

export function AlertDialogDescription({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn("text-meta text-secondary", className)}
      {...props}
    />
  );
}

export function AlertDialogFooter({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  return (
    <div
      className={cn("mt-4 flex flex-wrap justify-end gap-2", className)}
      {...props}
    />
  );
}

export function AlertDialogCancel({
  variant = "ghost",
  size = "sm",
  ...props
}: ButtonProps) {
  return (
    <DialogPrimitive.Close asChild>
      <Button variant={variant} size={size} {...props} />
    </DialogPrimitive.Close>
  );
}

export function AlertDialogAction({
  variant = "danger",
  size = "sm",
  ...props
}: ButtonProps) {
  return <Button variant={variant} size={size} {...props} />;
}

// ── SheetContent (pannello laterale / bottom sheet sullo stesso Dialog Radix) ─

export function SheetContent({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>) {
  const close = React.useContext(DialogCloseContext);
  useCaptureEscape(close);

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        aria-modal="true"
        className={cn(
          "motion-sheet-state fixed z-[var(--z-overlay)] flex flex-col bg-surface text-primary shadow-[var(--panel-shadow)] ring-1 ring-[var(--panel-ring)] focus:outline-none",
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

export function SheetTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={className} {...props} />;
}

export function SheetDescription({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={className} {...props} />;
}
