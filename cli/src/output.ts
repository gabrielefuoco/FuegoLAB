export interface OutputWriters {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export const defaultWriters: OutputWriters = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

export function writeJson(data: unknown, writers = defaultWriters): void {
  writers.stdout(`${JSON.stringify(data)}\n`);
}

export function writeLine(text: string, writers = defaultWriters): void {
  writers.stdout(`${text}\n`);
}

export function writeError(text: string, writers = defaultWriters): void {
  writers.stderr(`${text}\n`);
}
