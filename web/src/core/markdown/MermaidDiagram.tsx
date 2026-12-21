import { useEffect, useRef, useState } from "react";
import { cn } from "@/core/ui/cn";

interface MermaidApi {
  initialize(config: Record<string, unknown>): void;
  render(id: string, code: string): Promise<{ svg: string }>;
}

declare global {
  interface Window {
    mermaid?: MermaidApi;
  }
}

/**
 * La libreria mermaid è **self-hosted** in `web/public/vendor/mermaid.min.js` (~3,5 MB):
 * non entra nel bundle JS dell'app e si scarica solo quando un documento contiene un
 * blocco ```mermaid. Lo script si inietta una volta per sessione.
 */
export const MERMAID_SCRIPT_SRC = "/vendor/mermaid.min.js";

let mermaidPromise: Promise<MermaidApi> | null = null;

/** Solo per i test: azzera la promessa di caricamento dello script. */
export function clearMermaidLoaderCache(): void {
  mermaidPromise = null;
}

export function loadMermaid(src = MERMAID_SCRIPT_SRC): Promise<MermaidApi> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("mermaid richiede un browser"));
  }
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (mermaidPromise) return mermaidPromise;

  mermaidPromise = new Promise<MermaidApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      if (window.mermaid) {
        resolve(window.mermaid);
      } else {
        mermaidPromise = null;
        reject(new Error("mermaid non disponibile"));
      }
    };
    script.onerror = () => {
      mermaidPromise = null;
      reject(new Error("mermaid non caricato"));
    };
    document.head.appendChild(script);
  });
  return mermaidPromise;
}

let renderSeq = 0;
const MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: "strict",
  theme: "base",
  fontFamily: "inherit",
  themeVariables: {
    primaryColor: "#f7f0e5",
    primaryTextColor: "#2b2521",
    primaryBorderColor: "#d9cab6",
    secondaryColor: "#f4e6e9",
    tertiaryColor: "#ffffff",
    lineColor: "#7d2b3b",
    fontSize: "15px",
  },
} as const;

export interface MermaidDiagramProps {
  code: string;
  className?: string;
}

type DiagramState =
  | { status: "loading" }
  | { status: "ready"; code: string; svg: string }
  | { status: "error"; code: string };

function documentIsDark(): boolean {
  if (typeof document === "undefined") return false;
  const root = document.documentElement;
  // L'aspetto v2 scrive `color-scheme` inline sul documento (D9); il CSS di primo paint
  // lo porta comunque, quindi qui non serve nessun attributo `data-theme` (sparito con D3).
  const inline = root.style.getPropertyValue("color-scheme").trim();
  if (inline) return inline.includes("dark");
  const computed = getComputedStyle(root).colorScheme ?? "";
  if (computed) return computed.includes("dark");
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

/**
 * Un diagramma mermaid reso nel browser. Allo stato iniziale (e in SSR) mostra il
 * sorgente; dopo il caricamento lazy sostituisce il sorgente con l'SVG. Se qualcosa
 * fallisce, il sorgente resta leggibile: nessuno schermo vuoto.
 */
export function MermaidDiagram({ code, className }: MermaidDiagramProps) {
  const clean = code.replace(/\n$/, "");
  const [state, setState] = useState<DiagramState>({ status: "loading" });
  const codeRef = useRef(clean);
  codeRef.current = clean;

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });

    (async () => {
      const mermaid = await loadMermaid();
      if (cancelled) return;
      const dark = documentIsDark();
      mermaid.initialize({ ...MERMAID_CONFIG, theme: dark ? "dark" : "base" });

      const id = `md-mermaid-${Date.now().toString(36)}-${renderSeq++}`;
      try {
        const { svg } = await mermaid.render(id, clean);
        if (cancelled || codeRef.current !== clean) return;
        setState({ status: "ready", code: clean, svg });
      } catch {
        if (cancelled || codeRef.current !== clean) return;
        setState({ status: "error", code: clean });
      } finally {
        if (typeof document !== "undefined") {
          document.getElementById(`d${id}`)?.remove();
          document.getElementById(id)?.remove();
        }
      }
    })().catch(() => {
      if (cancelled || codeRef.current !== clean) return;
      setState({ status: "error", code: clean });
    });

    return () => {
      cancelled = true;
    };
  }, [clean]);

  if (state.status === "ready" && state.code === clean) {
    return (
      <div
        className={cn("md-mermaid", className)}
        data-mermaid-state="ready"
        // Mermaid con `securityLevel: "strict"` sanifica le etichette; l'SVG è generato
        // dalla libreria locale, non è HTML di input.
        dangerouslySetInnerHTML={{ __html: state.svg }}
      />
    );
  }

  const failed = state.status === "error" && state.code === clean;
  return (
    <div
      className={cn(
        "md-mermaid",
        failed && "md-mermaid-error",
        className,
      )}
      data-mermaid-state={failed ? "error" : "loading"}
    >
      <pre className="md-mermaid-source">
        <code>{clean}</code>
      </pre>
    </div>
  );
}
