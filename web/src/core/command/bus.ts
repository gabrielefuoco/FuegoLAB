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

/**
 * Apertura della palette da un **pulsante** (touch, dove `Ctrl+K` non esiste): la palette
 * è montata in `App.tsx` e questo bus le dice di aprirsi, esattamente come per i comandi.
 */
const paletteOpeners = new Set<() => void>();

export function onOpenCommandPalette(listener: () => void): () => void {
  paletteOpeners.add(listener);
  return () => {
    paletteOpeners.delete(listener);
  };
}

/** Apre la palette; `false` se non è montata (nessuno ascolta). */
export function openCommandPalette(): boolean {
  for (const listener of [...paletteOpeners]) listener();
  return paletteOpeners.size > 0;
}
