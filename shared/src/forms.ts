/**
 * I **moduli** del Core (mappa 12, ticket 228): l'agente chiede dei dati con un modulo
 * compilabile in chat e rilegge i valori come `{ id: valore }`.
 *
 * Un modulo è un'azione HITL (`core.form`) il cui payload porta il programma **OpenUI**
 * del modulo (`ui`): un `Form(...)` con i campi (Input, Select, Slider, Chips, RadioGroup,
 * CheckBoxGroup, TextArea…) e il suo bottone di invio. Il renderer del Core lo disegna
 * dentro la card; quando la persona conferma, i valori finiscono in `payload.values` e
 * l'handler li restituisce come `result.values`.
 *
 * La convenzione (id dei campi, esempi validati) sta nella skill `moduli` del Core: la
 * grammatica è quella dei widget OpenUI, qui c'è solo il contratto.
 */

/** Tipo dell'azione HITL di un modulo. */
export const FORM_ACTION_TYPE = "core.form";

/** Limiti: un titolo e un programma OpenUI, non un documento. */
export const FORM_TITLE_MAX_CHARS = 120;
export const FORM_SUBTITLE_MAX_CHARS = 240;
export const FORM_UI_MAX_CHARS = 8000;

export interface FormModulePayload {
  /** Titolo del modulo: etichetta della card e voce della ricevuta. */
  title: string;
  /** Riga di contesto sotto il titolo (facoltativa). */
  subtitle?: string | null;
  /** Programma OpenUI Lang: `root = Form(...)` con i campi e il bottone di invio. */
  ui: string;
  /**
   * Valori compilati: li scrive il renderer al momento della conferma, li legge l'handler
   * nel `commit`. Assente finché il modulo non viene confermato.
   */
  values?: Record<string, unknown> | null;
}

export interface FormModuleResult {
  /** I valori dei campi del modulo, per nome (`{ goalType: "recomp", heightCm: 178 }`). */
  values: Record<string, unknown>;
}
