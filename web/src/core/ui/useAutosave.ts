import { useCallback, useEffect, useRef, useState } from "react";

/**
 * `useAutosave` (D15 / T09): salva un valore **dopo un debounce**, con lo stato del
 * salvataggio pronto per l'indicatore (`Salvataggio… → ✓ Salvato` / errore con Riprova).
 *
 * Contratto:
 *
 * - `value`: il valore da salvare. Si confronta per identità (`Object.is`): primitive o
 *   oggetti memoizzati; un oggetto nuovo a ogni render riavvierebbe il debounce.
 * - `onSave(value)`: sincrono o asincrono. La `Promise` respinta porta in `error`.
 * - `delay` (default 400 ms): attesa dopo l'ultimo cambio prima di partire.
 * - `enabled` (default `true`): a `false` non si programma nessun salvataggio (il valore
 *   resta «sporco» e parte quando torna `true`).
 * - **Il primo valore non salva**: è lo stato di partenza (quello già sul server), il
 *   baseline. Salva solo ciò che differisce dal baseline.
 * - `state`: `"idle"` → (timer) → `"saving"` **immediato** alla partenza → `"saved"` /
 *   `"error"`. Un salvataggio sorpassato da uno più recente non tocca lo stato.
 * - `retry()`: riparte subito col valore corrente (senza aspettare il debounce).
 * - `reset()`: cancella il timer, prende il valore corrente come nuovo baseline (non
 *   salva) e torna `"idle"`; eventuali salvataggi in volo non toccano più lo stato.
 * - Smontaggio: il timer si cancella e la risposta di un salvataggio in volo si ignora.
 */
export type AutosaveState = "idle" | "saving" | "saved" | "error";

export interface UseAutosaveOptions<T> {
  value: T;
  onSave: (value: T) => void | Promise<void>;
  delay?: number;
  enabled?: boolean;
}

export interface UseAutosaveResult {
  state: AutosaveState;
  retry: () => void;
  reset: () => void;
}

const UNINITIALIZED: unique symbol = Symbol("useAutosave:uninitialized");

export function useAutosave<T>({
  value,
  onSave,
  delay = 400,
  enabled = true,
}: UseAutosaveOptions<T>): UseAutosaveResult {
  const [state, setState] = useState<AutosaveState>("idle");

  const onSaveRef = useRef(onSave);
  const valueRef = useRef(value);
  const baselineRef = useRef<T | typeof UNINITIALIZED>(UNINITIALIZED);
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Ordine dei salvataggi: solo l'ultimo può scrivere stato e baseline. */
  const saveSeqRef = useRef(0);

  useEffect(() => {
    onSaveRef.current = onSave;
    valueRef.current = value;
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const runSave = useCallback((savingValue: T) => {
    const seq = ++saveSeqRef.current;
    setState("saving");
    let result: void | Promise<void>;
    try {
      result = onSaveRef.current(savingValue);
    } catch {
      if (mountedRef.current && seq === saveSeqRef.current) setState("error");
      return;
    }
    Promise.resolve(result).then(
      () => {
        if (!mountedRef.current || seq !== saveSeqRef.current) return;
        baselineRef.current = savingValue;
        setState("saved");
      },
      () => {
        if (!mountedRef.current || seq !== saveSeqRef.current) return;
        setState("error");
      },
    );
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  useEffect(() => {
    if (baselineRef.current === UNINITIALIZED) {
      // Il primo valore è lo stato di partenza: non si salva.
      baselineRef.current = value;
      return;
    }
    if (!enabled) return;
    if (Object.is(value, baselineRef.current)) return;

    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      runSave(value);
    }, delay);
    return clearTimer;
  }, [value, enabled, delay, clearTimer, runSave]);

  const retry = useCallback(() => {
    clearTimer();
    const current = valueRef.current;
    if (baselineRef.current !== UNINITIALIZED && Object.is(current, baselineRef.current)) {
      return;
    }
    runSave(current);
  }, [clearTimer, runSave]);

  const reset = useCallback(() => {
    clearTimer();
    // Un salvataggio in volo non deve più toccare né stato né baseline.
    saveSeqRef.current += 1;
    baselineRef.current = valueRef.current;
    setState("idle");
  }, [clearTimer]);

  return { state, retry, reset };
}
