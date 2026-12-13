import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "../../env";
import { createCore } from "../../core";
import {
  KNOWN_PROVIDER_IDS,
  UnknownProviderError,
  resolveProvider,
  resolveProviderDescriptor,
} from "../registry";

/**
 * Il registro dei provider (ticket 155): l'id è **dato**, e un valore sconosciuto ferma
 * l'avvio invece di far fallire il primo turno dell'utente a metà.
 */
describe("providers/registry: l'id del provider è un dato", () => {
  test("il default è `pi`: nessuna configurazione, nessuna sorpresa", () => {
    expect(resolveProvider(undefined).descriptor.id).toBe("pi");
    expect(resolveProvider("").descriptor.id).toBe("pi");
    expect(resolveProvider("   ").descriptor.id).toBe("pi");
    expect(resolveProviderDescriptor("pi").capabilities.compaction).toBe("native");
  });

  test("un valore sconosciuto fallisce con un messaggio esplicito, non a metà turno", () => {
    expect(() => resolveProvider("claude")).toThrow(UnknownProviderError);
    try {
      resolveProvider("claude");
    } catch (err) {
      expect(err).toBeInstanceOf(UnknownProviderError);
      const error = err as UnknownProviderError;
      expect(error.code).toBe("UNKNOWN_PROVIDER");
      expect(error.message).toContain('"claude"');
      expect(error.message).toContain(KNOWN_PROVIDER_IDS.join(", "));
      expect(error.message).toContain("AGENT_PROVIDER");
    }
  });

  test("`createCore` non parte con un provider sconosciuto (fallisce prima del DB)", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-provider-"));
    try {
      const parsed = parseEnv({
        PORT: "3001",
        DATA_DIR: dataDir,
        DB_PATH: path.join(dataDir, "app.db"),
        PUBLIC_DIR: path.join(dataDir, "public"),
        BETTER_AUTH_URL: "http://localhost:3001",
        BETTER_AUTH_SECRET: "x".repeat(48),
        SIGNUP_MODE: "open",
        LLM_PROVIDER: "opencode-go",
        LLM_MODEL: "deepseek-v4.1-flash",
        OPENCODE_API_KEY: "sk-fake",
        AGENT_PROVIDER: "un-runtime-che-non-esiste",
      });
      if (!parsed.ok) throw new Error(parsed.errors.join("; "));

      let thrown: unknown;
      try {
        createCore({ env: parsed.value, installAsDefault: false, sandboxConfig: null });
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(UnknownProviderError);
      // Nessun effetto collaterale: il DB non è stato nemmeno aperto.
      expect(fs.existsSync(path.join(dataDir, "app.db"))).toBe(false);
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("`createCore` espone il provider risolto: il Core lo legge, non lo indovina", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pos-provider-"));
    const parsed = parseEnv({
      PORT: "3001",
      DATA_DIR: dataDir,
      DB_PATH: path.join(dataDir, "app.db"),
      PUBLIC_DIR: path.join(dataDir, "public"),
      BETTER_AUTH_URL: "http://localhost:3001",
      BETTER_AUTH_SECRET: "x".repeat(48),
      SIGNUP_MODE: "open",
      LLM_PROVIDER: "opencode-go",
      LLM_MODEL: "deepseek-v4.1-flash",
      OPENCODE_API_KEY: "sk-fake",
    });
    if (!parsed.ok) throw new Error(parsed.errors.join("; "));

    const core = createCore({
      env: parsed.value,
      installAsDefault: false,
      sandboxConfig: null,
    });
    try {
      expect(core.provider.id).toBe("pi");
      expect(core.provider.capabilities.steer).toBe("native");
      expect(core.sessionHost.isBusy("u", "c")).toBe(false);
    } finally {
      void core.shutdown();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
