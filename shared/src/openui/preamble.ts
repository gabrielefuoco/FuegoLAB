/* GENERATO — rigenera con: bun run openui:gen */
/**
 * Ciò che resta nel system prompt quando OpenUI è una skill: due righe, non 36.000
 * caratteri. Il resto lo legge il modello quando gli serve.
 */
export const WIDGET_PREAMBLE = "When numbers, a comparison or structured input would explain better than prose, answer with an OpenUI widget: read the `widget` skill first, then reply with a ```openui-lang block. Never invent data: if a number is not available, say it in text instead of drawing a chart.";
