import { isValidElement, useRef } from "react";
import type { ComponentType, KeyboardEvent, ReactNode } from "react";
import { cn } from "./cn";
import { Tooltip } from "./Tooltip";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  /** Icona: componente (lucide) o nodo già istanziato (es. `panel.tabs`). */
  icon?: ComponentType<{ className?: string }> | ReactNode;
  /** Badge opzionale accanto al testo (es. contatori nelle tab del pannello). */
  badge?: ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  fullWidth?: boolean;
  /** Consente lo scorrimento orizzontale su una riga sola nei contenitori stretti. */
  scrollable?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  /** `tablist` (default) per viste alternative; `group` + `aria-pressed` per toggle. */
  semantics?: "tabs" | "toggle";
  /**
   * Il segmento attivo porta icona **e** etichetta; gli altri solo l'icona. Il nome resta
   * nel `<Tooltip>` e nell'`aria-label`, quindi la schermata non perde nulla: si risparmia la
   * larghezza che tre etichette affiancate si mangiavano per dire una cosa sola.
   */
  collapseInactive?: boolean;
  /**
   * Tutti i segmenti senza etichetta, attivo compreso (il nome resta in `<Tooltip>`/`aria-label`).
   * Serve quando la pillola galleggia sopra una colonna stretta: con le etichette occuperebbe
   * il 70% della larghezza della chat.
   */
  iconsOnly?: boolean;
}

function renderIcon(icon: ComponentType<{ className?: string }> | ReactNode): ReactNode {
  if (!icon) return null;
  if (isValidElement(icon)) return icon;
  if (typeof icon === "function" || (typeof icon === "object" && "$$typeof" in icon)) {
    const Icon = icon as ComponentType<{ className?: string }>;
    return <Icon className="h-3.5 w-3.5 shrink-0" />;
  }
  return icon;
}

/**
 * A2.2: segmented a pillola. Il segmento attivo è una superficie chiara con ombra sul binario
 * beige; il conteggio va tra parentesi: «Libreria (10)». L'accento pieno è riservato all'azione
 * primaria (e allo stato «sto lavorando»).
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  fullWidth = false,
  scrollable = false,
  disabled = false,
  ariaLabel,
  className,
  semantics = "tabs",
  collapseInactive = false,
  iconsOnly = false,
}: SegmentedControlProps<T>) {
  const isTabs = semantics === "tabs";
  const tabRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  /*
   * Con `collapseInactive` solo l'attivo porta il nome: la larghezza del controllo cambierebbe
   * con la voce accesa («Chat» 4 caratteri, «Libreria» 8) e, ancorato a destra, si vedrebbe
   * **scivolare** al cambio pagina. Il nome attivo riserva allora la larghezza della voce più
   * lunga (`ch` — il font è monospazio, quindi è un numero esatto): il totale non dipende da
   * dove sei, e il nome resta uno solo.
   *
   * Con `fullWidth` invece è il contenitore a fissare la larghezza (`w-full`, non scivola):
   * riservare `minWidth` in `ch` è superfluo e, nella colonna cronologia da 264 px (240 utili),
   * con i conteggi a due o tre cifre («Archiviate (12)», «Archiviate (106)») spingeva il
   * segmento di destra oltre il bordo della pillola. Qui le icone inattive stringono il padding
   * (`px-2`) e i segmenti usano `flex-auto` con `min-w-0`/`truncate` sul solo testo attivo:
   * fino a ~16 ch («Archiviate (999)») nessuna voce viene tagliata, e oltre non esce dal bordo.
   */
  const larghezzaNomeCh = Math.max(
    ...options.map((o) => (o.count === undefined ? o.label : `${o.label} (${o.count})`).length),
  );
  const riservaLarghezza = collapseInactive && !fullWidth;
  const hasActive = options.some((o) => o.value === value);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!isTabs || disabled || options.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % options.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = options.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextOpt = options[nextIndex];
    if (!nextOpt) return;
    tabRefs.current.get(nextOpt.value)?.focus();
    if (nextOpt.value !== value) onChange(nextOpt.value);
  };

  return (
    <div
      role={isTabs ? "tablist" : "group"}
      aria-label={ariaLabel}
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-control bg-elevated p-1",
        scrollable && "scroll-slim overflow-x-auto",
        fullWidth && "flex w-full",
        disabled && "opacity-50",
        className,
      )}
    >
      {options.map((opt, index) => {
        const active = opt.value === value;
        const tabStop = active || (!hasActive && index === 0);
        // Chiuso vale solo dove c'è un'icona: senza icona un segmento vuoto è un buco.
        const soloIcona = iconsOnly
          ? Boolean(opt.icon)
          : collapseInactive && !active && Boolean(opt.icon);
        const nome =
          opt.count === undefined ? opt.label : `${opt.label} (${opt.count})`;
        const paddingClass =
          soloIcona && fullWidth ? "px-2" : size === "sm" ? "px-3" : "px-4";
        const bottone = (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) tabRefs.current.set(opt.value, el);
              else tabRefs.current.delete(opt.value);
            }}
            type="button"
            role={isTabs ? "tab" : undefined}
            aria-selected={isTabs ? active : undefined}
            aria-pressed={isTabs ? undefined : active}
            tabIndex={isTabs && !disabled ? (tabStop ? 0 : -1) : undefined}
            aria-label={soloIcona ? nome : undefined}
            disabled={disabled}
            onKeyDown={(event) => onTabKeyDown(event, index)}
            onClick={() => {
              if (!disabled && opt.value !== value) onChange(opt.value);
            }}
            className={cn(
              "inline-flex shrink-0 items-center justify-center gap-1 rounded-control font-medium whitespace-nowrap transition-[color,background-color,box-shadow,transform] duration-[var(--motion-base)] ease-[var(--ease-out)] active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100",
              fullWidth && (collapseInactive ? "flex-auto" : "flex-1"),
              fullWidth && collapseInactive && !soloIcona && "min-w-0 overflow-hidden",
              /*
               * Altezza **esplicita**, non lasciata al contenuto: con `collapseInactive` il
               * segmento attivo porta il nome (25,4 px) e gli inattivi solo l'icona (22) — la
               * pillola sembrava storta. Col dito si sale a 44 (`pointer-coarse`), come ogni
               * altro comando: era l'unico controllo della cornice che restava sotto la soglia.
               */
              size === "sm" ? "h-7 text-meta" : "h-8 text-meta",
              paddingClass,
              "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
              /*
               * Il segmento acceso è una **superficie**: chiaro sul binario beige, con l'ombra
               * che lo alza di un gradino. L'accento pieno resta all'azione primaria — con sei
               * selettori accesi sullo stesso schermo il rosso smetteva di segnalare qualcosa.
               */
              active
                ? "bg-surface text-primary shadow-soft"
                : "text-secondary hover:text-primary",
            )}
          >
            {renderIcon(opt.icon)}
            {soloIcona ? null : (
              <>
                <span
                  className={
                    riservaLarghezza
                      ? "inline-flex items-baseline"
                      : fullWidth && collapseInactive
                        ? "min-w-0 truncate"
                        : undefined
                  }
                  style={riservaLarghezza ? { minWidth: `${larghezzaNomeCh}ch` } : undefined}
                >
                  {opt.label}
                  {opt.count !== undefined && (
                    <span className="tabular-nums opacity-85">&nbsp;({opt.count})</span>
                  )}
                </span>
                {opt.badge}
              </>
            )}
          </button>
        );

        return soloIcona ? (
          <Tooltip key={opt.value} label={nome} side="bottom">
            {bottone}
          </Tooltip>
        ) : (
          bottone
        );
      })}
    </div>
  );
}
