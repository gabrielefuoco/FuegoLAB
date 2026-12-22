import { createPreloader } from "@/core/lib/preload";

/**
 * Precarica il chunk del markdown (ReactMarkdown + KaTeX + il loro CSS).
 *
 * Alla prima risposta di una sessione il confine `React.lazy` di `AssistantBody` pagava
 * il download del chunk (~195 kB JS + ~37 kB CSS) davanti allo skeleton. Qui il modulo si
 * importa **una volta sola** e si scalda dopo il primo paint, così quando arriva il primo
 * messaggio il renderer è già in memoria e il CSS è già applicato.
 *
 * `import()` e non un `<link rel="modulepreload">`: il CSS di KaTeX e del markdown viaggia
 * col modulo, e solo importandolo si porta dietro anche quello (rischio del ticket 225).
 */
export const preloadMarkdown = createPreloader(() => import("./Markdown"));

/**
 * Scalda il chunk del markdown nell'idle, **dopo** il primo paint; senza
 * `requestIdleCallback` (browser vecchi, happy-dom nei test) ripiega su un `setTimeout`.
 * Senza `window` (SSR, test puri) non fa niente: nessun accesso a `document`.
 */
export function schedulePreloadMarkdown(): void {
  if (typeof window === "undefined") return;
  const run = () => {
    void preloadMarkdown().catch(() => {
      // Il preload è un'ottimizzazione: se il chunk non arriva, lo caricherà il `lazy`.
    });
  };
  const w = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === "function") {
    w.requestIdleCallback(run, { timeout: 2500 });
    return;
  }
  setTimeout(run, 1000);
}
