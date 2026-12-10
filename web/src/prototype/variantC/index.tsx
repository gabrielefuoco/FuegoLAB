// PROTOTIPO — usa e getta. Stub: lo riempie lo slave della direzione C.
export interface VariantProps {
  theme: "light" | "dark";
}

export function VariantLauncher({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Direzione C — Launcher (stub, in lavorazione)</div>;
}

export function VariantBooks({ theme }: VariantProps) {
  return <div className="p-6 text-[var(--text-secondary)]">Direzione C — Libri (stub, in lavorazione)</div>;
}
