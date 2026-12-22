import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./core/theme/tokens.css";
import { schedulePreloadMarkdown } from "./core/markdown/preload";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Dopo il primo paint: il chunk del markdown (ReactMarkdown + KaTeX + CSS) si scalda
// nell'idle, così la prima risposta di una sessione si disegna subito (ticket 225).
schedulePreloadMarkdown();
