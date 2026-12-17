import { useEffect } from "react";
import { sendPresenceBeat } from "./api";
import { beatKey, type PresenceBeat } from "./beat";
import { PresenceHeartbeat } from "./heartbeat";

/**
 * Monta il cuore della presenza (ticket 190) per tutto il tempo in cui il guscio è in
 * pagina. Si chiama **una volta** (`AppWorkspace`), non in ogni componente che vuole
 * dichiarare qualcosa: è il guscio che sa dove sei.
 *
 * Quando cambia la vista (la chiave del battito cambia) il cuore si riavvia: il primo
 * battito parte subito, così il bersaglio che si è lasciato smette di zittire le notifiche
 * senza aspettare il tick dei 20 secondi. Un oggetto nuovo con gli stessi campi, invece,
 * non lo fa ripartire: è lo stesso posto.
 */
export function usePresenceHeartbeat(beat: PresenceBeat | null): void {
  const key = beatKey(beat);
  useEffect(() => {
    const heartbeat = new PresenceHeartbeat({
      readTarget: () => beat,
      send: (next) => {
        // `sendPresenceBeat` non lancia mai (best effort): `void` per non lasciare la
        // promessa appesa.
        void sendPresenceBeat(next);
      },
    });
    heartbeat.start();
    return () => heartbeat.stop();
    // `key` riassume i campi del battito: è l'unica dipendenza che conta. `beat` è
    // catturato e ha gli stessi campi della chiave (altrimenti la chiave sarebbe cambiata).
  }, [key]);
}
