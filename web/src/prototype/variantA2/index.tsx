// PROTOTIPO — usa e getta. Stub: lo riempie lo slave della direzione A2 (base A).
export interface VariantProps {
  theme: "light" | "dark";
}

export function VariantLauncher({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Direzione A2 — Launcher (in lavorazione)</div>;
}

export function VariantBooks({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Direzione A2 — Libri (in lavorazione)</div>;
}
