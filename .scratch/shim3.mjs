import fs from "node:fs";
const p = "web/src/core/chat/__tests__/bun-test.d.ts";
let s = fs.readFileSync(p, "utf8");
if (!s.includes("afterEach")) {
  s = s.replace(
    `  export function it(`,
    `  export function afterEach(fn: () => void | Promise<void>): void;\n  export function beforeEach(fn: () => void | Promise<void>): void;\n  export function it(`,
  );
  fs.writeFileSync(p, s);
  console.log("shim: hooks");
}
