/** Una skill dell'agente, come la vede (e la modifica) l'utente dal pannello. */
export interface SkillDto {
  /** Nome dichiarato nel frontmatter (o della cartella, se manca). */
  name: string;
  /** Nome della cartella: è la chiave per modificarla. */
  dirName: string;
  description: string;
  /** Contenuto completo di SKILL.md, frontmatter incluso. */
  content: string;
  path: string;
  updatedAt: string;
  /** false se `disable-model-invocation: true`: solo `/skill:nome`. */
  modelInvocation: boolean;
}

export interface SkillListDto {
  skills: SkillDto[];
  /** Cartelle con problemi (es. senza SKILL.md). */
  warnings: string[];
}

/** Modello di partenza per una skill nuova: le due chiavi che contano davvero. */
export const SKILL_TEMPLATE = (name: string): string =>
  [
    "---",
    `name: ${name}`,
    "description: Cosa fa questa skill, e in quali richieste va usata.",
    "---",
    "",
    "# Istruzioni",
    "",
    "Scrivi qui la procedura, in modo diretto e azionabile.",
    "",
  ].join("\n");
