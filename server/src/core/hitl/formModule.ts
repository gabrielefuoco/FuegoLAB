import {
  FORM_ACTION_TYPE,
  FORM_SUBTITLE_MAX_CHARS,
  FORM_TITLE_MAX_CHARS,
  FORM_UI_MAX_CHARS,
  type FormModulePayload,
  type FormModuleResult,
} from "@fuegolab/shared/forms";
import { Type } from "typebox";
import { defineHitlHandler } from "./handlerTypes";
import type { HitlHandler } from "./handlerTypes";

/**
 * Il modulo del Core (mappa 12, ticket 228): un'azione HITL che **non scrive niente** —
 * riporta all'agente i valori compilati nel programma OpenUI (`payload.ui`).
 *
 * - Il tool `propose_form` crea la proposta con `{ title, subtitle, ui }`.
 * - Il renderer del Core (`core.form`) disegna il modulo nella card; alla conferma i
 *   valori finiscono in `payload.values` (`{ campo: valore }`).
 * - Qui il `commit` li restituisce come `result.values`: l'agente li rilegge con
 *   `hitl_status` / `hitl_wait` o dalla nota di sistema del turno successivo.
 */

export const FormModulePayloadSchema = Type.Object({
  title: Type.String({ minLength: 1, maxLength: FORM_TITLE_MAX_CHARS }),
  subtitle: Type.Optional(
    Type.Union([
      Type.String({ maxLength: FORM_SUBTITLE_MAX_CHARS }),
      Type.Null(),
    ]),
  ),
  ui: Type.String({ minLength: 1, maxLength: FORM_UI_MAX_CHARS }),
  values: Type.Optional(
    Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
  ),
});

export const formModuleHandler: HitlHandler = defineHitlHandler({
  payloadSchema: FormModulePayloadSchema,
  commit(_tx, _plan, { editedPayload }) {
    const payload = editedPayload as FormModulePayload;
    const values =
      payload.values && typeof payload.values === "object" && !Array.isArray(payload.values)
        ? payload.values
        : {};
    const result: FormModuleResult = { values };
    return result;
  },
});

export { FORM_ACTION_TYPE };
