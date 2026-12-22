/**
 * Come si registra il service worker del guscio (ticket 224). Un posto solo perché i due
 * punti che lo registrano — `useAppUpdate` e `ensureRegistration` del push — restino
 * allineati: se cambiano le opzioni, cambiano per entrambi.
 */
export const SW_URL = "/sw.js";

/**
 * `updateViaCache: "none"`: `/sw.js` non si legge dalla cache HTTP. Su WebKit la
 * registrazione userebbe la cache anche con `Cache-Control: no-cache` sul server, e dopo un
 * deploy il worker nuovo non arriverebbe mai.
 */
export const SW_REGISTER_OPTIONS: RegistrationOptions = {
  scope: "/",
  updateViaCache: "none",
};
