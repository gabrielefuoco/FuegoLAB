/**
 * Alias storico del modulo, tenuto per **una** ragione: il seam del provider si è spostato
 * (`ticket 155`) e i chiamanti non devono cambiare tutti in un commit.
 *
 * - implementazione Pi: `server/src/core/providers/pi/adapter.ts`
 * - contratto neutro: `server/src/core/providers/types.ts` + `@fuegolab/shared/provider`
 *
 * Questo file **non importa Pi** (era il punto del ticket): se ti serve `PiSessionHost` sei
 * nel composition root, altrimenti parla di `ProviderHost`.
 *
 * @deprecated importa da `core/providers/pi/adapter` (adapter) o `core/providers/types` (Core).
 */
export * from "../providers/types";
export * from "../providers/pi/adapter";
