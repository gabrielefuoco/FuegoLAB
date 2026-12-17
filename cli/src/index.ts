#!/usr/bin/env bun
import { runAgentCommand } from "./commands/agent";
import { runAuthCommand } from "./commands/auth";
import { runBooksCommand } from "./commands/books";
import { runDietCommand } from "./commands/diet";
import { runGymCommand } from "./commands/gym";
import { runInstancesCommand } from "./commands/instances";
import { CliError, usageError } from "./errors";
import { GROUP_HELP, MAIN_HELP } from "./help";
import type { FetchLike } from "./http";
import { defaultWriters, writeError, writeLine, type OutputWriters } from "./output";

export interface RunCliOptions {
  writers?: OutputWriters;
  fetchImpl?: FetchLike;
}

export async function runCli(
  argv: string[],
  options: RunCliOptions = {},
): Promise<number> {
  const writers = options.writers ?? defaultWriters;
  const [group, ...rest] = argv;

  try {
    if (!group) {
      throw usageError("Comando mancante.");
    }
    if (group === "--help" || group === "-h" || group === "help") {
      if (rest[0] && GROUP_HELP[rest[0]]) {
        writeLine(GROUP_HELP[rest[0]]!, writers);
      } else {
        writeLine(MAIN_HELP, writers);
      }
      return 0;
    }

    switch (group) {
      case "auth":
        await runAuthCommand(rest, writers);
        return 0;
      case "agent":
        await runAgentCommand(rest, writers, options.fetchImpl);
        return 0;
      case "gym":
        await runGymCommand(rest, writers, options.fetchImpl);
        return 0;
      case "diet":
        await runDietCommand(rest, writers, options.fetchImpl);
        return 0;
      case "books":
        await runBooksCommand(rest, writers, options.fetchImpl);
        return 0;
      case "instances":
        await runInstancesCommand(rest, writers, options.fetchImpl);
        return 0;
      default:
        throw usageError(`Comando o gruppo sconosciuto: '${group}'.`);
    }
  } catch (err) {
    if (err instanceof CliError) {
      writeError(`Errore: ${err.message}`, writers);
      if (err.showUsage) {
        const helpText = group && GROUP_HELP[group] ? GROUP_HELP[group]! : MAIN_HELP;
        writeError("", writers);
        writeError(helpText, writers);
      }
      return err.exitCode;
    }
    const msg = err instanceof Error ? err.message : String(err);
    writeError(`Errore imprevisto: ${msg}`, writers);
    return 1;
  }
}

if (import.meta.main) {
  const exitCode = await runCli(Bun.argv.slice(2));
  process.exit(exitCode);
}
