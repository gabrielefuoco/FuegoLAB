/**
 * Il server risponde con `{ code, message, requestId }`: `payload.error.message` non
 * esiste. Qui si legge la forma vera, con una ricaduta utile invece di un "400" nudo.
 */
export async function readErrorMessage(
  res: Response,
  fallback: string,
): Promise<string> {
  const payload = (await res.json().catch(() => null)) as
    | { message?: unknown; error?: { message?: unknown } }
    | null;
  const message = payload?.message ?? payload?.error?.message;
  return typeof message === "string" && message.trim() ? message : fallback;
}
