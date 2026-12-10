// PROTOTIPO — usa e getta. Stub: lo riempie lo slave del mix A3-struttura + A2-colori.
export interface VariantProps {
  theme: "light" | "dark";
}

export function VariantLauncher({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Mix M — Launcher (in lavorazione)</div>;
}

export function VariantBooks({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Mix M — Libri (in lavorazione)</div>;
}
