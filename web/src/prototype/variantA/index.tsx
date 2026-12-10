// PROTOTIPO — usa e getta. Stub: lo riempie lo slave della direzione A.
export interface VariantProps {
  theme: "light" | "dark";
}

export function VariantLauncher({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Direzione A — Launcher (stub, in lavorazione)</div>;
}

export function VariantBooks({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Direzione A — Libri (stub, in lavorazione)</div>;
}
