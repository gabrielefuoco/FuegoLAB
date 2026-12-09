export type ClassValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ClassValue[]
  | Record<string, boolean | null | undefined>;

function appendClass(acc: string[], input: ClassValue): void {
  if (!input || input === true) return;
  if (typeof input === "string" || typeof input === "number") {
    const str = String(input).trim();
    if (str) acc.push(str);
    return;
  }
  if (Array.isArray(input)) {
    for (const item of input) appendClass(acc, item);
    return;
  }
  for (const [key, enabled] of Object.entries(input)) {
    if (enabled) acc.push(key);
  }
}

export function cn(...inputs: ClassValue[]): string {
  const parts: string[] = [];
  for (const input of inputs) appendClass(parts, input);
  return parts.join(" ");
}
