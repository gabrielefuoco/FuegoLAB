/**
 * Exit code della CLI: `0…5`, il contratto stabile che rende uno script componibile
 * (ticket 151). `3`, `4` e `5` non sono errori di programmazione: sono esiti che una
 * pipeline deve poter distinguere (`l'agente aspetta una persona`, `attesa scaduta`,
 * `host non in esecuzione`).
 */
export type CliExitCode = 0 | 1 | 2 | 3 | 4 | 5;

export class CliError extends Error {
  readonly exitCode: CliExitCode;
  readonly showUsage?: boolean;

  constructor(
    message: string,
    exitCode: CliExitCode = 1,
    options?: { showUsage?: boolean },
  ) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.showUsage = options?.showUsage;
  }
}

export function usageError(message: string): CliError {
  return new CliError(message, 2, { showUsage: true });
}

export function appError(message: string): CliError {
  return new CliError(message, 1);
}
