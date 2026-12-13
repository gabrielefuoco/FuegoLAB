import { useCallback, useEffect, useRef, useState } from "react";

/**
 * La PWA che si accorge di essere vecchia (ticket 157).
 *
 * Il service worker è già configurato in `web/vite.config.ts` (`workbox`, generato da
 * `vite-plugin-pwa`) e in produzione viene servito dal server come `/sw.js`. Qui si registra
 * con l'API del browser, senza `virtual:pwa-register`: quel modulo importa `workbox-window`,
 * che nel progetto non c'è (e il ticket vieta dipendenze nuove). Le tre cose che servono
 * davvero sono tre ascoltatori di eventi.
 *
 * Perché `prompt` e non `autoUpdate` (che c'era prima): con `autoUpdate` il worker nuovo
 * prende il controllo e la pagina si ricarica **da sola** — se stavi guardando un turno che
 * scorre, la risposta sparisce a metà. Qui il worker nuovo resta `waiting` finché non premi
 * «Ricarica» (o finché non c'è più nessuno stream: vedi `UpdateBanner`).
 *
 * Il caso vero che il ticket descrive è **la cache**, non l'installazione: una PWA aperta da
 * giorni non richiede mai un aggiornamento da sola. Per questo, quando la pagina torna in
 * primo piano, si chiede `registration.update()`.
 */
export interface AppUpdateState {
  /** `true` quando c'è un service worker nuovo in attesa di prendere il controllo. */
  needRefresh: boolean;
  /** Applica l'aggiornamento: sveglia il worker nuovo e ricarica una volta sola. */
  applyUpdate: () => void;
  /** Rimanda: l'avviso sparisce e torna al prossimo aggiornamento pubblicato. */
  dismiss: () => void;
}

const SW_URL = "/sw.js";

export function useAppUpdate(): AppUpdateState {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  /** Un solo reload per aggiornamento: `controllerchange` può scattare più di una volta. */
  const reloadingRef = useRef(false);

  useEffect(() => {
    if (import.meta.env.DEV) return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;

    let disposed = false;

    const flagWaiting = (registration: ServiceWorkerRegistration) => {
      // `controller` assente = prima installazione, non un aggiornamento: non c'è niente
      // da segnalare, la pagina è già quella nuova.
      if (disposed || !navigator.serviceWorker.controller) return;
      if (!registration.waiting && !registration.installing) return;
      setNeedRefresh(true);
      setDismissed(false);
    };

    const watchInstalling = (registration: ServiceWorkerRegistration) => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed") flagWaiting(registration);
      });
    };

    navigator.serviceWorker
      .register(SW_URL, { scope: "/" })
      .then((registration) => {
        if (disposed) return;
        registrationRef.current = registration;
        // Un worker rimasto in `waiting` da una visita precedente: l'avviso c'è già.
        if (registration.waiting) flagWaiting(registration);
        registration.addEventListener("updatefound", () => watchInstalling(registration));
      })
      .catch(() => {
        // Niente service worker (Safari in navigazione privata, `/sw.js` assente): l'app
        // funziona lo stesso, semplicemente non si aggiorna da sola. Non è un errore da
        // mostrare all'utente.
      });

    const onControllerChange = () => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    // Una PWA aperta per giorni non si aggiorna da sola: quando torna in primo piano si
    // chiede esplicitamente se c'è qualcosa di nuovo.
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void registrationRef.current?.update().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    const waiting = registrationRef.current?.waiting;
    if (!waiting) {
      // Niente worker in attesa (o registrazione fallita): ricaricare è comunque la cosa
      // che l'utente ha chiesto.
      window.location.reload();
      return;
    }
    // `SKIP_WAITING` è il messaggio che il service worker generato da Workbox ascolta: il
    // worker nuovo prende il controllo, `controllerchange` ricarica la pagina.
    waiting.postMessage({ type: "SKIP_WAITING" });
  }, []);

  const dismiss = useCallback(() => setDismissed(true), []);

  return {
    needRefresh: needRefresh && !dismissed,
    applyUpdate,
    dismiss,
  };
}
