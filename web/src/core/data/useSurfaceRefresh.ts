import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { surfaceRoots, type Surface } from "./keys";
import { useCurrentUserId } from "./useCurrentUserId";

/**
 * *Una superficie si rilegge quando diventa visibile* — questo è l'hook che lo fa.
 *
 * `surface` dice **quale** superficie (chat, libreria, artifacts), `attivo` dice se è quella
 * che la persona sta guardando adesso. Al passaggio `false → true` si rifà la query di
 * **quella** superficie e di nessun'altra: rifarle tutte è lo stesso lavoro di un reload,
 * ed è il motivo per cui la cornice vecchia faceva fatica.
 *
 * Perché non si appoggia a React Query da solo: `refetchOnWindowFocus` copre il ritorno
 * sulla **finestra**, non il cambio di superficie **dentro** l'app. Le due cose sono
 * complementari e servono entrambe (torna dalla galleria foto → focus; passi da Chat a
 * Libreria → superficie).
 *
 * Vive senza la cornice nuova: non sa niente di come la superficie viene nascosta
 * (`hidden`/`inert`), riceve solo un booleano. Chi riscrive la cornice la collega; le
 * superfici di oggi possono usarla così com'è.
 */
export function useSurfaceRefresh(surface: Surface, attivo: boolean): void {
  const queryClient = useQueryClient();
  const userId = useCurrentUserId();
  const eraAttiva = useRef(false);

  useEffect(() => {
    if (!attivo) {
      eraAttiva.current = false;
      return;
    }
    // Solo il fronte di salita: restare attiva non deve rifare la query a ogni render.
    if (eraAttiva.current) return;
    eraAttiva.current = true;
    for (const queryKey of surfaceRoots(userId, surface)) {
      // `type: "active"`: si rifà solo ciò che una superficie sta guardando adesso.
      void queryClient.refetchQueries({ queryKey, type: "active" });
    }
  }, [attivo, queryClient, surface, userId]);
}
