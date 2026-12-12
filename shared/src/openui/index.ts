/**
 * Superficie OpenUI lato server: artefatti **generati** (`bun run openui:gen`).
 *
 * - `WIDGET_PREAMBLE`: le due righe che entrano nel system prompt quando il plugin
 *   dichiara `ui`. Il resto (grammatica, firme, esempi) è una skill, letta su richiesta.
 * - `OPENUI_SKILL_FILES`: la skill in forma runtime, da scrivere in
 *   `<workspace>/skills/openui/` perché il Pi SDK la scopra.
 *
 * Il file JSON (schema) è il contratto del parser: si legge da disco quando serve
 * validare l'output del modello, senza importare React.
 */
export { WIDGET_PREAMBLE } from "./preamble";
export { OPENUI_SKILL_FILES, OPENUI_SKILL_PRESETS } from "./skillFiles";
