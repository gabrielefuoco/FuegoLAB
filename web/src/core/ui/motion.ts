import { useRef } from "react";

/**
 * Ritorna `false` al primo render (niente flash-in al primo paint) e diventa `true`
 * appena `value` cambia rispetto al valore iniziale, restando `true` ai cambi successivi.
 */
export function useChangedAfterMount(value: unknown): boolean {
  const initialRef = useRef(value);
  const changedRef = useRef(false);
  if (value !== initialRef.current) {
    changedRef.current = true;
  }
  return changedRef.current;
}
