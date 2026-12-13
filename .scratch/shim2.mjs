import fs from "node:fs";
const p = "web/src/core/chat/__tests__/bun-test.d.ts";
let s = fs.readFileSync(p, "utf8");
if (!s.includes("not:")) {
  s = s.replace(
    `  export function expect(actual: unknown): ExpectMatcher;`,
    `  export function expect(actual: unknown): ExpectMatcher & { not: ExpectMatcher };`,
  );
  fs.writeFileSync(p, s);
  console.log("not aggiunto");
}
