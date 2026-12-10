/**
 * Copia negli appunti con fallback.
 *
 * `navigator.clipboard` esiste solo in contesto sicuro (https o localhost): in LAN su
 * http sparirebbe senza avvisare. Il fallback usa una textarea temporanea e
 * `execCommand("copy")`, che funziona ancora ovunque.
 */
export interface ClipboardEnv {
  clipboard?: { writeText?: (text: string) => Promise<void> };
  document?: {
    createElement: (tag: string) => {
      value: string;
      style: Record<string, string>;
      setAttribute: (name: string, value: string) => void;
      select: () => void;
      setSelectionRange?: (start: number, end: number) => void;
      focus?: () => void;
    };
    body: { appendChild: (node: unknown) => void; removeChild: (node: unknown) => void };
    execCommand?: (command: string) => boolean;
  };
}

export function legacyCopy(text: string, doc: ClipboardEnv["document"]): boolean {
  if (!doc || typeof doc.createElement !== "function") return false;

  const area = doc.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";

  doc.body.appendChild(area);
  try {
    area.select();
    area.setSelectionRange?.(0, text.length);
    return doc.execCommand?.("copy") === true;
  } catch {
    return false;
  } finally {
    doc.body.removeChild(area);
  }
}

/** Copia `text`: prima l'API moderna, poi il fallback. Non lancia mai. */
export async function copyText(
  text: string,
  env: ClipboardEnv = defaultEnv(),
): Promise<boolean> {
  if (!text) return false;

  const clipboard = env.clipboard;
  const writeText = clipboard?.writeText;
  if (typeof writeText === "function") {
    try {
      await writeText.call(clipboard, text);
      return true;
    } catch {
      // permesso negato o contesto non sicuro: si prova il fallback
    }
  }
  return legacyCopy(text, env.document);
}

function defaultEnv(): ClipboardEnv {
  const g = globalThis as unknown as {
    navigator?: { clipboard?: ClipboardEnv["clipboard"] };
    document?: ClipboardEnv["document"];
  };
  return { clipboard: g.navigator?.clipboard, document: g.document };
}
