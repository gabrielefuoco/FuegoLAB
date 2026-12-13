import { useAuthOptional } from "@/core/auth/AuthContext";
import { ANON_USER } from "./keys";

/**
 * L'utente corrente, come stringa: è il primo ingrediente di ogni chiave di query.
 *
 * Perché un segnaposto invece di un errore: gli hook che costruiscono le chiavi vengono
 * chiamati anche fuori da una sessione (login, sheet montata durante il logout). Con
 * `anon` la query non parte comunque (le rotte rispondono 401) e nessun dato viene
 * attribuito all'utente sbagliato: quando la sessione arriva, la chiave cambia e la query
 * si rifà con l'id vero.
 */
export function useCurrentUserId(): string {
  const auth = useAuthOptional();
  return auth?.user?.id ?? ANON_USER;
}
