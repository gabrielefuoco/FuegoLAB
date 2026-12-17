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
