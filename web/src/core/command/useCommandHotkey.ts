import { useEffect, useRef } from "react";

/**
 * `Ctrl+K` (Windows/Linux) e `⌘K` (macOS) aprono la palette da qualunque punto: la
 * scorciatoia è **una**, dichiarata qui e non duplicata nel guscio.
 *
 * L'ascoltatore sta in *capture* su `window`: in sviluppo il devtools di OpenUI monta i
 * propri dialog e ferma gli eventi in bubbling (è lo stesso motivo per cui `Esc` del Dialog
 * ascolta in capture). Il `preventDefault` serve a non far partire la ricerca del browser
 * (Chrome su `Ctrl+K` porta il cursore nella barra degli indirizzi).
 */
export function isCommandHotkey(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  if (event.key.toLowerCase() !== "k") return false;
  if (event.altKey || event.shiftKey) return false;
  return event.ctrlKey || event.metaKey;
}

export function useCommandHotkey(enabled: boolean, onToggle: () => void): void {
  // Il callback vive in un ref: l'ascoltatore si registra una volta, non a ogni render.
  const handler = useRef(onToggle);
  handler.current = onToggle;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isCommandHotkey(event)) return;
      event.preventDefault();
      handler.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled]);
}
