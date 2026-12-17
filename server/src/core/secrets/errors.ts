import { AppError } from "../http/errors";

/**
 * Errori dei **segreti delle istanze** (ticket 208). Sono `AppError`: le rotte li lasciano
 * risalire all'`errorHandler` centrale e diventano JSON con codice e status.
 *
 * Nessun messaggio contiene mai il valore del segreto né il testo cifrato: solo chiave,
 * plugin o id dell'istanza.
 */

/** Il plugin chiede (o il titolare scrive) una chiave che il plugin non ha dichiarato. */
export class SecretKeyNotDeclaredError extends AppError {
  constructor(pluginId: string, key: string) {
    super(
      "VALIDATION",
      `Il plugin "${pluginId}" non dichiara il segreto "${key}" nel suo contratto di backend`,
      400,
    );
    this.name = "SecretKeyNotDeclaredError";
  }
}

/** Manca `SECRETS_KEY` (o non è una chiave di 32 byte): i segreti non si leggono né si scrivono. */
export class SecretNotConfiguredError extends AppError {
  constructor() {
    super(
      "INTERNAL",
      "Segreti non configurati: manca SECRETS_KEY nel .env " +
        "(32 byte in hex o base64, es. `openssl rand -hex 32`). " +
        "Senza chiave i segreti delle istanze non si leggono né si scrivono.",
      500,
    );
    this.name = "SecretNotConfiguredError";
  }
}

/** L'istanza non ha ancora un valore per quella chiave. */
export class SecretNotSetError extends AppError {
  constructor(instanceId: string, key: string) {
    super(
      "NOT_FOUND",
      `Segreto "${key}" non impostato per l'istanza "${instanceId}": lo scrive il titolare`,
      404,
    );
    this.name = "SecretNotSetError";
  }
}

/**
 * Il testo cifrato non si decifra: di solito `SECRETS_KEY` è cambiata (o la riga è stata
 * copiata da un'altra istanza). Il rimedio è riscrivere il segreto dal pannello.
 */
export class SecretDecryptionError extends AppError {
  constructor(instanceId: string, key: string) {
    super(
      "INTERNAL",
      `Impossibile decifrare il segreto "${key}" dell'istanza "${instanceId}": ` +
        "la SECRETS_KEY del server è cambiata? Il titolare deve riscriverlo dal pannello",
      500,
    );
    this.name = "SecretDecryptionError";
  }
}
