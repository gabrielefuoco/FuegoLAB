import type { ComponentType } from "react";
import { cn } from "./cn";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  /** Icona della libreria icone (lucide): stessa dimensione e peso in ogni uso. */
  icon?: ComponentType<{ className?: string }>;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  fullWidth?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  /** `tablist` (default) per viste alternative; `group` + `aria-pressed` per toggle. */
  semantics?: "tabs" | "toggle";
  /**
   * Il segmento attivo porta icona **e** etichetta; gli altri solo l'icona. Il nome resta
   * nel `title` e nell'`aria-label`, quindi la schermata non perde nulla: si risparmia la
   * larghezza che tre etichette affiancate si mangiavano per dire una cosa sola.
   */
  collapseInactive?: boolean;
  /**
   * Tutti i segmenti senza etichetta, attivo compreso (il nome resta in `title`/`aria-label`).
   * Serve quando la pillola galleggia sopra una colonna stretta: con le etichette occuperebbe
   * il 70% della larghezza della chat.
   */
  iconsOnly?: boolean;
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
  disabled = false,
  ariaLabel,
  className,
  semantics = "tabs",
  collapseInactive = false,
  iconsOnly = false,
}: SegmentedControlProps<T>) {
  const isTabs = semantics === "tabs";
  /*
   * Con `collapseInactive` solo l'attivo porta il nome: la larghezza del controllo cambierebbe
   * con la voce accesa («Chat» 4 caratteri, «Libreria (34)» 13) e, ancorato a destra, si
   * vedrebbe **scivolare** al cambio pagina. Il nome attivo riserva allora la larghezza della
   * voce più lunga (`ch` — il font è monospazio, quindi è un numero esatto): il totale non
   * dipende da dove sei, e il nome resta uno solo.
   */
  const larghezzaNomeCh = Math.max(
    ...options.map((o) => (o.count === undefined ? o.label : `${o.label} (${o.count})`).length),
  );
  return (
    <div
      role={isTabs ? "tablist" : "group"}
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-1 rounded-pill bg-elevated p-1",
        fullWidth && "flex w-full",
        disabled && "opacity-50",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        // Chiuso vale solo dove c'è un'icona: senza icona un segmento vuoto è un buco.
        const soloIcona = iconsOnly
          ? Boolean(opt.icon)
          : collapseInactive && !active && Boolean(opt.icon);
        const nome =
          opt.count === undefined ? opt.label : `${opt.label} (${opt.count})`;
        return (
          <button
            key={opt.value}
            type="button"
            role={isTabs ? "tab" : undefined}
            aria-selected={isTabs ? active : undefined}
            aria-pressed={isTabs ? undefined : active}
            aria-label={soloIcona ? nome : undefined}
            title={soloIcona ? nome : undefined}
            disabled={disabled}
            onClick={() => {
              if (!disabled && opt.value !== value) onChange(opt.value);
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1 rounded-pill font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed",
              fullWidth && "flex-1",
              /*
               * Altezza **esplicita**, non lasciata al contenuto: con `collapseInactive` il
               * segmento attivo porta il nome (25,4 px) e gli inattivi solo l'icona (22) — la
               * pillola sembrava storta. Col dito si sale a 44 (`pointer-coarse`), come ogni
               * altro comando: era l'unico controllo della cornice che restava sotto la soglia.
               */
              size === "sm" ? "h-7 px-3 text-meta" : "h-8 px-4 text-meta",
              "pointer-coarse:min-h-11",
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
            {opt.icon ? <opt.icon className="h-3.5 w-3.5 shrink-0" /> : null}
            {soloIcona ? null : (
              <>
                <span
                  className={collapseInactive ? "inline-flex items-baseline" : undefined}
                  style={collapseInactive ? { minWidth: `${larghezzaNomeCh}ch` } : undefined}
                >
                  {opt.label}
                  {opt.count !== undefined && (
                    <span className="tabular-nums opacity-85">&nbsp;({opt.count})</span>
                  )}
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
