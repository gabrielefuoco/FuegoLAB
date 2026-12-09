export class CliError extends Error {
  readonly exitCode: 1 | 2;
  readonly showUsage?: boolean;

  constructor(
    message: string,
    exitCode: 1 | 2 = 1,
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
