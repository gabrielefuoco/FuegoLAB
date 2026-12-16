import type { ShellCommand } from "./commands";

/**
 * Il canale fra la palette e il guscio.
 *
 * Perché esiste: la palette è montata **una volta sola** in `App.tsx` (funziona dal
 * launcher e da dentro un'app), mentre `newChat` e l'apertura delle impostazioni vivono in
 * `AppWorkspace`. Un bus di modulo — lo stesso schema di `core/artifacts/chatDraft.ts` —
 * lascia che sia il guscio a eseguire il comando con il **suo** percorso, senza che la
 * palette lo duplichi e senza far passare callback attraverso le app dei plugin.
 *
 * Il bus non conserva niente: se nessuno ascolta (launcher, `/routines`) il comando si
 * perde, e `runShellCommand` lo dice a chi chiama.
 */
const listeners = new Set<(command: ShellCommand) => void>();

export function onShellCommand(
  listener: (command: ShellCommand) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `true` se un guscio ha preso in carico il comando. */
export function runShellCommand(command: ShellCommand): boolean {
  if (listeners.size === 0) return false;
  for (const listener of [...listeners]) listener(command);
  return true;
}
