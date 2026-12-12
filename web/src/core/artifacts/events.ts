/**
 * Un artefatto fissato da qualsiasi punto della chat deve aggiornare il contatore
 * nell'header. Il pin avviene in `ChatWorkspace`, il contatore vive in `AppWorkspace`:
 * un evento sul window evita di far passare la callback attraverso quattro livelli
 * (e di toccare i plugin, che di artefatti non devono sapere nulla).
 */
const EVENT = "fuegolab:artifacts-changed";

export function notifyArtifactsChanged(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function onArtifactsChanged(handler: () => void): () => void {
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
