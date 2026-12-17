/**
 * Il **report** di uno slave: un file (`slaves/<runId>.md`), con un tetto.
 *
 * Il contenuto non si interpreta: il formato (per esempio un blocco YAML finale) è
 * convenzione del brief, non del Core. Qui si applica solo il limite di dimensione: oltre
 * il cap il file viene **troncato con una nota esplicita** — mai un errore, mai un file
 * mutilato in silenzio.
 */
export function capReport(
  content: string,
  maxBytes: number,
): { content: string; truncated: boolean; originalBytes: number } {
  const originalBytes = Buffer.byteLength(content, "utf8");
  if (originalBytes <= maxBytes) {
    return { content, truncated: false, originalBytes };
  }

  // La nota sta **dentro** il cap: `maxBytes` è il tetto dell'output, non del solo corpo.
  const notice = `\n\n[report troncato: ${originalBytes} byte, limite ${maxBytes} byte]`;
  const budget = Math.max(0, maxBytes - Buffer.byteLength(notice, "utf8"));
  const sliced = Buffer.from(content, "utf8").subarray(0, budget);
  // Un taglio a metà carattere UTF-8 lascerebbe un U+FFFD in coda: si toglie.
  const head = sliced.toString("utf8").replace(/\uFFFD+$/u, "");
  return { content: `${head}${notice}`, truncated: true, originalBytes };
}
