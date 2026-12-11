import {
  DEFAULT_FUEGO_URL,
  deleteCredentials,
  getCredentialsPath,
  normalizeBaseUrl,
  saveCredentials,
  validateTokenFormat,
} from "../config";
import { appError, usageError } from "../errors";
import { GROUP_HELP } from "../help";
import { writeJson, writeLine, type OutputWriters } from "../output";
import { assertNoExtraPositionals, parseCommandArgs } from "../parse";

export async function runAuthCommand(
  subArgs: string[],
  writers: OutputWriters,
): Promise<void> {
  const [subcommand, ...rest] = subArgs;

  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    if (!subcommand) {
      throw usageError("Sottocomando auth mancante.");
    }
    writeLine(GROUP_HELP.auth!, writers);
    return;
  }

  if (subcommand === "login") {
    const parsed = parseCommandArgs(rest, {
      token: { type: "string" },
    });
    if (parsed.values.help) {
      writeLine(GROUP_HELP.auth!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);

    const rawToken = parsed.values.token;
    if (!rawToken) {
      throw usageError("Opzione obbligatoria mancante: --token fuego_...");
    }
    const token = validateTokenFormat(rawToken);
    const url = normalizeBaseUrl(
      parsed.values.url ?? process.env.FUEGO_URL ?? process.env.POS_URL ?? DEFAULT_FUEGO_URL,
    );

    const savedPath = saveCredentials({ url, token });
    if (parsed.values.json) {
      writeJson({ ok: true, url, path: savedPath }, writers);
    } else {
      writeLine(`Credenziali salvate in ${savedPath} (${url}).`, writers);
    }
    return;
  }

  if (subcommand === "status") {
    const parsed = parseCommandArgs(rest, {});
    if (parsed.values.help) {
      writeLine(GROUP_HELP.auth!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);
    throw appError(
      "not implemented: il server non espone un endpoint whoami/introspezione per Bearer token (GET /api/tokens richiede sessione cookie).",
    );
  }

  if (subcommand === "logout") {
    const parsed = parseCommandArgs(rest, {});
    if (parsed.values.help) {
      writeLine(GROUP_HELP.auth!, writers);
      return;
    }
    assertNoExtraPositionals(parsed.positionals);
    const filePath = getCredentialsPath();
    const removed = deleteCredentials(filePath);
    if (parsed.values.json) {
      writeJson({ ok: true, removed, path: filePath }, writers);
    } else {
      writeLine(
        removed
          ? `Credenziali rimosse (${filePath}).`
          : `Nessuna credenziale presente (${filePath}).`,
        writers,
      );
    }
    return;
  }

  throw usageError(`Sottocomando auth sconosciuto: '${subcommand}'.`);
}
