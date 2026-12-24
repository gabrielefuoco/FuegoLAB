/**
 * La firma di `fetch` che i client dei luoghi accettano (seam dei test): identica a quella
 * globale, così in produzione si passa `fetch` senza adattatori.
 */
export type FetchLike = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;
