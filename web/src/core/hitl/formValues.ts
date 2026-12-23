/**
 * I valori di un modulo OpenUI (ticket 228), come li consegna il renderer del widget.
 *
 * Il widget manda `formState` con la forma `{ [nomeDelForm]: { campo: { value, … } } }`
 * (lo store di OpenUI avvolge ogni campo in `{ value, componentType }`). Qui si scarta il
 * nome del form e l'involucro: torna `{ campo: valore }`, la stessa forma con cui il
 * modulo risponde all'agente in `result.values`.
 *
 * Il caso piatto (`{ campo: valore }`, o `formState` senza form) si accetta lo stesso: la
 * funzione non deve dipendere dalla versione della libreria più di quanto serva.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWrappedField(value: unknown): value is { value?: unknown } {
  if (!isRecord(value) || !("value" in value)) return false;
  return Object.keys(value).every((key) => key === "value" || key === "componentType");
}

function unwrapFields(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    out[key] = isWrappedField(value) ? (value.value ?? null) : value;
  }
  return out;
}

export function extractFormValues(
  formState: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  if (!isRecord(formState)) return {};
  const entries = Object.entries(formState);
  if (entries.length === 0) return {};
  if (entries.length === 1) {
    // `{ [formName]: { campo: { value } } }`: il form è uno solo e il suo nome non serve.
    const inner = entries[0]![1];
    if (isRecord(inner) && !isWrappedField(inner)) {
      const innerValues = Object.values(inner);
      const looksLikeFields =
        innerValues.length === 0 || innerValues.some((v) => isWrappedField(v));
      if (looksLikeFields) return unwrapFields(inner);
    }
  }
  return unwrapFields(formState);
}
