import { and, asc, eq } from "drizzle-orm";
import type { ChatDb } from "../chat/messagesRepo";
import { db as defaultDb } from "../db/client";
import { instanceSecrets } from "../db/schema";
import { AppError } from "../http/errors";
import { findInstanceById } from "../instances/store";
import type { PluginSecretDeclaration } from "../registry/types";
import { decryptSecret, encryptSecret, parseSecretsKey, secretAad } from "./crypto";
import {
  SecretDecryptionError,
  SecretKeyNotDeclaredError,
  SecretNotConfiguredError,
  SecretNotSetError,
} from "./errors";

/**
 * Custodia dei **segreti delle istanze** (ticket 208).
 *
 * Un segreto è di un'**istanza**: la sessione di YouTube Music, una chiave API. Lo dichiara
 * il plugin (`defineBackendApp({ secrets: [...] })`), lo scrive **solo il titolare** dalle
 * rotte del Core, e lo legge **solo il server** — i plugin attraverso `getSecret`, mai il
 * client, mai il prompt, mai i log.
 *
 * Nel database il valore sta solo cifrato (`instance_secrets.value_ciphertext`, AES-256-GCM
 * con `SECRETS_KEY`): un dump del DB non lo rivela.
 */

/** Elenco per il pannello: dice *se* c'è, *quando* è stato scritto, **mai** il valore. */
export interface InstanceSecretEntry {
  key: string;
  label: string;
  set: boolean;
  /** ISO 8601 dell'ultima scrittura; `null` se il segreto non è impostato. */
  updatedAt: string | null;
}

/**
 * Lettore lato server passato alla factory di un plugin (`options.getSecret`): chiede il
 * segreto **di quella chiave dichiarata** per un'istanza. Restituisce una stringa o lancia
 * un errore leggibile (chiave non dichiarata, `SECRETS_KEY` assente, segreto non impostato).
 *
 * Il valore restituito non va mai mandato al client, scritto in un prompt o in un log.
 */
export type PluginSecretReader = (instanceId: string, key: string) => string;

/**
 * Scrittore lato server passato alla factory di un plugin (`options.setSecret`): salva un
 * segreto **di una chiave dichiarata** per un'istanza di quel plugin. Non restituisce né
 * logga il valore.
 */
export type PluginSecretWriter = (
  instanceId: string,
  key: string,
  value: string,
  updatedBy?: string,
) => void;

/**
 * Rimozione lato server passata alla factory di un plugin (`options.deleteSecret`): cancella
 * il segreto **di una chiave dichiarata** per un'istanza di quel plugin (idempotente).
 */
export type PluginSecretDeleter = (instanceId: string, key: string) => void;

export interface SecretsServiceOptions {
  db?: typeof defaultDb;
  /** `SECRETS_KEY` già validata (`parseSecretsKey`): assente = servizio non configurato. */
  secretsKey?: string;
  now?: () => Date;
}

/** `true` se `key` è fra quelle dichiarate dal plugin. */
function findDeclaration(
  declarations: readonly PluginSecretDeclaration[],
  key: string,
): PluginSecretDeclaration | undefined {
  return declarations.find((declaration) => declaration.key === key);
}

export class SecretsService {
  private readonly db: ChatDb;
  private readonly key: Buffer | null;
  private readonly now: () => Date;

  constructor(options: SecretsServiceOptions = {}) {
    this.db = options.db ?? defaultDb;
    this.now = options.now ?? (() => new Date());
    const parsed = parseSecretsKey(options.secretsKey);
    this.key = parsed.ok ? parsed.key : null;
  }

  /** `true` se `SECRETS_KEY` c'è ed è valida. */
  isConfigured(): boolean {
    return this.key !== null;
  }

  private requireKey(): Buffer {
    if (!this.key) throw new SecretNotConfiguredError();
    return this.key;
  }

  /**
   * Elenco dei segreti **dichiarati** dal plugin con `set: true|false` e la data
   * dell'ultima scrittura. Ordine: quello della dichiarazione.
   */
  list(
    instanceId: string,
    declarations: readonly PluginSecretDeclaration[],
  ): InstanceSecretEntry[] {
    const rows = this.db
      .select({ key: instanceSecrets.key, updatedAt: instanceSecrets.updatedAt })
      .from(instanceSecrets)
      .where(eq(instanceSecrets.instanceId, instanceId))
      .orderBy(asc(instanceSecrets.key))
      .all();
    const byKey = new Map(rows.map((row) => [row.key, row.updatedAt]));
    return declarations.map(({ key, label }) => {
      const updatedAt = byKey.get(key);
      return {
        key,
        label,
        set: updatedAt !== undefined,
        updatedAt: updatedAt ? updatedAt.toISOString() : null,
      };
    });
  }

  /** Scrive (o sovrascrive) il segreto di un'istanza. Restituisce la voce per il pannello. */
  write(input: {
    instanceId: string;
    pluginId: string;
    declarations: readonly PluginSecretDeclaration[];
    key: string;
    value: string;
    updatedBy: string;
  }): InstanceSecretEntry {
    const declaration = findDeclaration(input.declarations, input.key);
    if (!declaration) {
      throw new SecretKeyNotDeclaredError(input.pluginId, input.key);
    }
    const key = this.requireKey();
    const ciphertext = encryptSecret(
      key,
      input.value,
      secretAad(input.instanceId, declaration.key),
    );
    const at = this.now();
    this.db
      .insert(instanceSecrets)
      .values({
        instanceId: input.instanceId,
        key: declaration.key,
        valueCiphertext: ciphertext,
        updatedAt: at,
        updatedBy: input.updatedBy,
      })
      .onConflictDoUpdate({
        target: [instanceSecrets.instanceId, instanceSecrets.key],
        set: { valueCiphertext: ciphertext, updatedAt: at, updatedBy: input.updatedBy },
      })
      .run();
    return {
      key: declaration.key,
      label: declaration.label,
      set: true,
      updatedAt: at.toISOString(),
    };
  }

  /** Azzera il segreto (la riga sparisce). Idempotente: azzerare un segreto assente va bene. */
  remove(input: {
    instanceId: string;
    pluginId: string;
    declarations: readonly PluginSecretDeclaration[];
    key: string;
  }): InstanceSecretEntry {
    const declaration = findDeclaration(input.declarations, input.key);
    if (!declaration) {
      throw new SecretKeyNotDeclaredError(input.pluginId, input.key);
    }
    this.db
      .delete(instanceSecrets)
      .where(
        and(
          eq(instanceSecrets.instanceId, input.instanceId),
          eq(instanceSecrets.key, declaration.key),
        ),
      )
      .run();
    return { key: declaration.key, label: declaration.label, set: false, updatedAt: null };
  }

  /**
   * Legge il valore **in chiaro** (solo server): è il punto da cui passa il contesto del
   * plugin. Chiave non dichiarata → `SecretKeyNotDeclaredError`; `SECRETS_KEY` assente →
   * `SecretNotConfiguredError`; nessuna riga → `SecretNotSetError`.
   */
  read(input: {
    instanceId: string;
    pluginId: string;
    declarations: readonly PluginSecretDeclaration[];
    key: string;
  }): string {
    const declaration = findDeclaration(input.declarations, input.key);
    if (!declaration) {
      throw new SecretKeyNotDeclaredError(input.pluginId, input.key);
    }
    const key = this.requireKey();
    const row = this.db
      .select({ valueCiphertext: instanceSecrets.valueCiphertext })
      .from(instanceSecrets)
      .where(
        and(
          eq(instanceSecrets.instanceId, input.instanceId),
          eq(instanceSecrets.key, declaration.key),
        ),
      )
      .get();
    if (!row) throw new SecretNotSetError(input.instanceId, declaration.key);
    try {
      return decryptSecret(
        key,
        row.valueCiphertext,
        secretAad(input.instanceId, declaration.key),
      );
    } catch {
      throw new SecretDecryptionError(input.instanceId, declaration.key);
    }
  }

  /**
   * Verifica che l'istanza esista e appartenga a quel plugin: un id di un'istanza di un'altra
   * app è un `404`, come per le rotte (due plugin possono dichiarare la stessa chiave
   * `session` senza vedersi né sovrascriversi).
   */
  private assertPluginInstance(pluginId: string, instanceId: string): void {
    const instance = findInstanceById(this.db, instanceId);
    if (!instance || instance.appId !== pluginId) {
      throw new AppError(
        "NOT_FOUND",
        `Istanza "${instanceId}" non trovata per il plugin "${pluginId}".`,
        404,
      );
    }
  }

  /**
   * Il lettore che il Core passa alla factory di un plugin: sa **solo** delle chiavi che quel
   * plugin ha dichiarato e **solo delle istanze di quel plugin**.
   */
  readerForPlugin(
    pluginId: string,
    declarations: readonly PluginSecretDeclaration[],
  ): PluginSecretReader {
    return (instanceId: string, key: string): string => {
      this.assertPluginInstance(pluginId, instanceId);
      return this.read({ instanceId, pluginId, declarations, key });
    };
  }

  /**
   * Lo scrittore che il Core passa alla factory di un plugin (`setSecret` / `deleteSecret`):
   * stesse regole di scoping del reader (istanza del plugin, chiave dichiarata). Non
   * restituisce né logga mai il valore del segreto.
   */
  writerForPlugin(
    pluginId: string,
    declarations: readonly PluginSecretDeclaration[],
  ): { setSecret: PluginSecretWriter; deleteSecret: PluginSecretDeleter } {
    return {
      setSecret: (
        instanceId: string,
        key: string,
        value: string,
        updatedBy = pluginId,
      ): void => {
        this.assertPluginInstance(pluginId, instanceId);
        this.write({ instanceId, pluginId, declarations, key, value, updatedBy });
      },
      deleteSecret: (instanceId: string, key: string): void => {
        this.assertPluginInstance(pluginId, instanceId);
        this.remove({ instanceId, pluginId, declarations, key });
      },
    };
  }
}
