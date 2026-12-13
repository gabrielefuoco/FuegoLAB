/**
 * «C'è un turno in corso?» — il cancello che fa aspettare l'avviso di aggiornamento
 * (ticket 157).
 *
 * La PWA si aggiorna da sola dietro le quinte, ma ricaricare la pagina mentre l'agente sta
 * rispondendo butterebbe via il turno (lo stream SSE muore col documento). Quindi l'avviso
 * «nuova versione disponibile» **si vede**, ma il ricaricamento non parte da solo: aspetta
 * che nessuno stia streammando.
 *
 * Lo stato è un contatore globale, non un context React: `useChatStream` è usato in più
 * punti (chat dell'app, chat della launcher) e ogni istanza deve poter dire "sono io quello
 * che sta streammando" senza che l'altra se ne accorga. Un contatore è la forma più piccola
 * che non mente, ed è testabile senza montare React.
 */

let activeStreams = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * Registra uno stream attivo e torna la funzione che lo chiude. Idempotente: chiamare due
 * volte la funzione di uscita non fa andare il contatore sotto zero.
 */
export function enterStream(): () => void {
  activeStreams += 1;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeStreams = Math.max(0, activeStreams - 1);
    emit();
  };
}

export function getActiveStreamCount(): number {
  return activeStreams;
}

/** `useSyncExternalStore`-compatibile. */
export function subscribeToStreams(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Solo per i test: riporta il contatore a zero fra un caso e l'altro. */
export function resetStreamGateForTests(): void {
  activeStreams = 0;
  emit();
}

/**
 * La regola dell'avviso, in una riga: si vede se c'è una versione nuova **e** nessuno sta
 * streammando. È qui invece che dentro il componente perché è la parte che va verificata
 * («l'avviso aspetta un turno in corso»), e un test su una funzione pura non ha bisogno di
 * React né di un DOM.
 */
export function shouldShowUpdateBanner(
  needRefresh: boolean,
  activeStreamCount: number,
): boolean {
  return needRefresh && activeStreamCount === 0;
}
