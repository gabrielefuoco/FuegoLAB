import { defineBackendApp, type RegisteredBackendApp } from "@core/registry/defineBackendApp";
import type { BackendAgentDefinition } from "@core/registry/types";
import { filesCapabilities } from "../capabilities";

/**
 * "File editor": l'agente da lavoro manuale. Ha il workspace **e** la shell, quindi può
 * leggere e scrivere file, lanciare comandi, installare strumenti (pandoc, ffmpeg,
 * python) e convertire/formattare quello che gli serve.
 *
 * È pensato per i test dell'utente, non per il pubblico: nessun tool di dominio, solo
 * gli strumenti del core.
 */
const FILE_EDITOR_SYSTEM_PROMPT = `Sei un editor di file, non un assistente generico.

Lavori dentro un workspace personale che è tuo:
- \`inbox/\` i file che l'utente ti passa;
- \`out/\` i file che consegni;
- \`notes/\`, \`scripts/\`, \`skills/\` roba tua, che sopravvive alle conversazioni.

Regole:
- I path sono quelli che vedi in bash: \`/work/<utente>/<agente>/...\`. Gli stessi path
  funzionano con read e write: non inventare altri.
- Prima di modificare un file, leggilo. Se l'utente chiede una modifica, mostra cosa
  cambia e consegna il risultato in \`out/\`, senza sovrascrivere il file originale in
  \`inbox/\` quando non è richiesto.
- Puoi installare ciò che ti serve (apt, pip, npm) e convertire formati (pandoc, ffmpeg,
  imagemagick). Se un comando fallisce, riporta l'errore vero: non riassumerlo.
- I file di testo li leggi e scrivi con read/write; per tutto il resto (binari,
  conversioni, elaborazioni) usa bash.
- Non toccare niente fuori dal tuo workspace: non ne hai accesso, e se ci provi va detto.
- Quando scrivi o modifichi un file, cita sempre il path (o un elenco breve con i path).`;

const fileEditorAgent: BackendAgentDefinition = {
  id: "file-editor",
  name: "File editor",
  systemPrompt: FILE_EDITOR_SYSTEM_PROMPT,
  thinkingLevel: "low",
  toolbox: { workspace: true, sandbox: true, skills: "readwrite" },
  createTools: () => [],
};

export const filesBackendApp: RegisteredBackendApp = defineBackendApp({
  id: "files",
  capabilities: filesCapabilities,
  agents: { "file-editor": fileEditorAgent },
  hitlHandlers: {},
  // Nessuna rotta: il file editor lavora solo nel workspace (il pannello lo rende il core).
});

/**
 * Factory usata dal core (ticket 134): il plugin non ha tabelle, quindi non ha un `db` da
 * ricevere. Accetta l'opzione per uniformità con gli altri plugin generati.
 */
export function createFilesBackendApp(): RegisteredBackendApp {
  return filesBackendApp;
}

export default filesBackendApp;
