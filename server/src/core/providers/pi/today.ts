/**
 * La data di oggi nel prompt dell'agente (collaudo dal vivo, 2026-12-17).
 *
 * Senza questa riga il modello non sa che giorno è: il Curatore del Briefing ha scritto
 * il briefing del 17 nel file `briefings/2026-12-16.md` perché l'unica data che vedeva
 * era l'esempio del prompt. Vale per **tutti** gli agenti (è una riga di Core, non di un
 * plugin): il fuso è quello della persona — `Europe/Rome` — e il giorno ISO è quello che
 * serve a nomi di file e frontmatter.
 */
const DATE_ISO = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Rome",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DATE_HUMAN = new Intl.DateTimeFormat("it-IT", {
  timeZone: "Europe/Rome",
  dateStyle: "full",
});

/** `2026-12-17` in `Europe/Rome`. */
export function todayIsoInRome(now: Date = new Date()): string {
  return DATE_ISO.format(now);
}

/** `giovedì 17 dicembre 2026` in `Europe/Rome`. */
export function todayHumanInRome(now: Date = new Date()): string {
  return DATE_HUMAN.format(now);
}

/** La riga che si aggiunge al system prompt (dopo il prompt dell'agente, prima delle skill). */
export function todayPromptLine(now: Date = new Date()): string {
  return (
    `Oggi è ${todayHumanInRome(now)} — data ISO ${todayIsoInRome(now)} (fuso Europe/Rome). ` +
    `Usa questa data quando serve il giorno di oggi: nomi di file, frontmatter, finestre di tempo.`
  );
}

/**
 * Regole di risposta condivise da tutti gli agenti (Core, per chat e slave).
 * Stanno qui accanto alla data di oggi così ogni sessione le riceve una volta sola
 * senza duplicarle nei prompt dei singoli plugin.
 */
export const SHARED_BEHAVIOUR_RULES = `Regole di risposta:
- Numeri e fatti: verifica ogni conteggio sui dati letti (ripassa elenchi e tabelle prima di scrivere un totale) e non affermare com'è un file o una cartella che non hai letto.
- Card HITL: se una card mostra già passi o bozza, in chat scrivi 2–4 righe di sintesi e rimanda alla card, senza ripetere l'elenco.
- Esito HITL: dopo una proposta HITL puoi aspettare l'esito (\`hitl_wait\`, chiude il turno e ti risveglia alla decisione) oppure continuare altro lavoro e controllarlo dopo (\`hitl_status\`); se rifiutata proponi un'alternativa, se confermata prosegui.
- Dati essenziali: chiedi quelli mancanti prima di proporre (non dopo); se procedi con un default, dichiara le assunzioni.
- Chiusura: non chiudere con domande generiche («Se vuoi…», «Vuoi che…») se non proponi un passo concreto.
- Date: mai proporre date nel passato come esempio o opzione (usa la data di oggi qui sopra).
- Skill: quando leggi una skill, leggi il file intero una volta sola invece di leggerne più pezzi.`;

/**
 * Compone il system prompt effettivo passato a Pi: prompt dell'agente, data di oggi,
 * regole condivise ed eventuale blocco delle skill (uguale per chat e slave, con o
 * senza workspace).
 */
export function composeAgentSystemPrompt(
  agentSystemPrompt: string,
  skillPrompt?: string,
  now: Date = new Date(),
): string {
  const base = `${agentSystemPrompt}\n\n${todayPromptLine(now)}\n\n${SHARED_BEHAVIOUR_RULES}`;
  const trimmedSkills = skillPrompt?.trim();
  return trimmedSkills ? `${base}\n\n${trimmedSkills}` : base;
}
