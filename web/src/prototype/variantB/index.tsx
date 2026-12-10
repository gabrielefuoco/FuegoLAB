// PROTOTIPO — usa e getta. Stub: lo riempie lo slave della direzione B.
export interface VariantProps {
  theme: "light" | "dark";
}

export function VariantLauncher({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Direzione B — Launcher (stub, in lavorazione)</div>;
}

export function VariantBooks({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Direzione B — Libri (stub, in lavorazione)</div>;
}
