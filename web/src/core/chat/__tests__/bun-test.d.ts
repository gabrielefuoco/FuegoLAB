declare module "bun:test" {
  export function describe(name: string, fn: () => void): void;
  export function test(
    name: string,
    fn: () => void | Promise<void>,
    options?: number | { timeout?: number },
  ): void;
  export function afterEach(fn: () => void | Promise<void>): void;
  export function beforeEach(fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
  export interface ExpectMatcher {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toHaveLength(length: number): void;
    toContain(expected: unknown): void;
    toStartWith(expected: unknown): void;
    toBeDefined(): void;
    toBeNull(): void;
  }
  export function expect(actual: unknown): ExpectMatcher & { not: ExpectMatcher };
  /** Timer finti (usati da `core/ui/__tests__/useAutosave.test.tsx`). */
  export const jest: {
    useFakeTimers(): void;
    useRealTimers(): void;
    advanceTimersByTime(ms: number): void;
  };
}
