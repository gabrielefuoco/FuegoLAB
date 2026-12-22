import { useCallback, useEffect, useRef, useState } from "react";
import { SW_REGISTER_OPTIONS, SW_URL } from "./swRegistration";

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
 * Il caso vero che il ticket descrive è **la cache**, non l'installazione (ticket 224): senza
 * `updateViaCache: "none"` il browser rilegge `/sw.js` dalla cache HTTP e il worker nuovo non
 * arriva mai; e un PWA aperta da giorni non chiede un aggiornamento da sola. Per questo il
 * worker si registra con `updateViaCache: "none"`, si chiede `registration.update()` quando
 * la pagina torna in primo piano (`visibilitychange`, `pageshow`, `focus`) e, mentre è
 * visibile, con un timer leggero. Il banner non si perde se il worker è ancora in
 * `installing` quando `register()` risolve: si guarda anche `registration.installing`.
 */
export interface AppUpdateState {
  /** `true` quando c'è un service worker nuovo in attesa di prendere il controllo. */
  needRefresh: boolean;
  /** Applica l'aggiornamento: sveglia il worker nuovo e ricarica una volta sola. */
  applyUpdate: () => void;
  /** Rimanda: l'avviso sparisce e torna al prossimo aggiornamento pubblicato. */
  dismiss: () => void;
}

/** Ogni quanto, con la pagina in primo piano, si chiede al browser se il worker è cambiato. */
const UPDATE_POLL_MS = 5 * 60_000;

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
    /** I worker già agganciati: `installing` e `updatefound` possono nominare lo stesso. */
    const watchedWorkers = new WeakSet<ServiceWorker>();
    let detachUpdateFound: (() => void) | null = null;

    const flagWaiting = () => {
      // `controller` assente = prima installazione, non un aggiornamento: non c'è niente
      // da segnalare, la pagina è già quella nuova.
      if (disposed || !navigator.serviceWorker.controller) return;
      setNeedRefresh(true);
      setDismissed(false);
    };

    /**
     * Aggancia un worker: se è già `installed` (in attesa) lo segnala subito, altrimenti
     * aspetta il `statechange` che lo porta lì. Serve sia per `updatefound` sia per il
     * worker che `register()` trova già in `installing` (l'evento può essere arrivato prima
     * che la promise risolvesse: senza questo controllo il banner si perde per la sessione).
     */
    const watchWorker = (worker: ServiceWorker | null) => {
      if (!worker || watchedWorkers.has(worker)) return;
      watchedWorkers.add(worker);
      if (worker.state === "installed") {
        flagWaiting();
        return;
      }
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed") flagWaiting();
      });
    };

    navigator.serviceWorker
      .register(SW_URL, SW_REGISTER_OPTIONS)
      .then((registration) => {
        if (disposed) return;
        registrationRef.current = registration;
        // Un worker rimasto in `waiting` da una visita precedente: l'avviso c'è già.
        watchWorker(registration.waiting);
        // Uno ancora in `installing` (nato mentre `register()` risolveva): si aspetta lui.
        watchWorker(registration.installing);
        const onUpdateFound = () => watchWorker(registration.installing);
        registration.addEventListener("updatefound", onUpdateFound);
        detachUpdateFound = () => registration.removeEventListener("updatefound", onUpdateFound);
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

    // Una PWA aperta per giorni non si aggiorna da sola: quando torna in primo piano (o
    // riprende il focus) si chiede esplicitamente se c'è qualcosa di nuovo.
    const requestUpdate = () => {
      void registrationRef.current?.update().catch(() => {});
    };

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (pollTimer !== null) return;
      pollTimer = setInterval(requestUpdate, UPDATE_POLL_MS);
    };
    const stopPolling = () => {
      if (pollTimer === null) return;
      clearInterval(pollTimer);
      pollTimer = null;
    };

    /** La pagina è di nuovo davanti all'utente: si guarda subito e si riparte col timer. */
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      requestUpdate();
      startPolling();
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") wake();
      // In background il timer non serve: il ritorno in primo piano chiede già l'update.
      else stopPolling();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
    if (document.visibilityState === "visible") startPolling();

    return () => {
      disposed = true;
      detachUpdateFound?.();
      stopPolling();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", wake);
      window.removeEventListener("pageshow", wake);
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
