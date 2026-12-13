import fs from "node:fs";
const p = "web/src/core/chat/__tests__/bun-test.d.ts";
let s = fs.readFileSync(p, "utf8");
if (!s.includes("toContain")) {
  s = s.replace(
    `    toHaveLength(length: number): void;`,
    `    toHaveLength(length: number): void;\n    toContain(expected: unknown): void;\n    toStartWith(expected: unknown): void;\n    toBeDefined(): void;`,
  );
  fs.writeFileSync(p, s);
  console.log("shim esteso");
}
