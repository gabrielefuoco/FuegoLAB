/**
 * Il marchio di FuegoLAB: l'icona dell'app (la stessa del manifest e della favicon), non una
 * lettera disegnata qui. Una «F» in un cerchio d'accento era un segno *simile* a un marchio,
 * ma non il marchio.
 */
export function BrandMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <img
      src="/icons/icon-192.png"
      alt=""
      width={48}
      height={48}
      draggable={false}
      className={className}
    />
  );
}
