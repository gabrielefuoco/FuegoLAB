// PROTOTIPO — usa e getta. Le tre shell di layout: come la chat prende il centro
// e la parte laterale arretra. Ogni shell è indipendente e mostra gli stessi dati
// (web/src/prototype/fixtures.ts) nella stessa veste (A1 o A2).
import type { ComponentType } from "react";

export interface ShellProps {
  theme: "light" | "dark";
  style: "A1" | "A2";
}

export const ShellFocus: ComponentType<ShellProps> = () => (
  <div className="p-6 text-[var(--text-secondary)]">Shell «focus» in lavorazione</div>
);

export const ShellRail: ComponentType<ShellProps> = () => (
  <div className="p-6 text-[var(--text-secondary)]">Shell «rail» in lavorazione</div>
);

export const ShellTabs: ComponentType<ShellProps> = () => (
  <div className="p-6 text-[var(--text-secondary)]">Shell «schede» in lavorazione</div>
);
